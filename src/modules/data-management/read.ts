import type { Login } from "@/lib/auth";
import { csvText } from "@/lib/csv";
import db from "@/lib/db";
import { date, inputText, invalid, missing, pageOf, text } from "@/lib/trade";
import { audit, digest, publicRow, systemUser } from "./access";
import { deletionBlock, references } from "./references";
import { resourceFor, resources, type Resource, type Row } from "./resources";

export function catalog(login: Login) {
  systemUser(login);
  const warehouses = db.prepare("SELECT id,name,status FROM warehouses ORDER BY isDefault DESC,name,id").all();
  return { resources, warehouses };
}

function projection(resource: Resource) {
  return `SELECT ${resource.fields.join(",")} FROM ${resource.key}`;
}

export function record(resource: Resource, id: string) {
  return db.prepare<[string], Row>(projection(resource) + " WHERE id=?").get(id);
}

export function revision(row: Row) {
  return digest(JSON.stringify(row));
}

function scope(resource: Resource, params: URLSearchParams) {
  const { key, fields, dateField } = resource;
  const conditions: string[] = [];
  const values: string[] = [];
  if (params.get("includeDeleted") !== "1") {
    if (fields.includes("deleted")) conditions.push("deleted=0");
    if (key === "users") conditions.push("status<>'deleted'");
  }
  const search = inputText(params.get("search"), "搜索内容", 250);
  if (search) {
    conditions.push("(" + resource.searchFields.map(name => `instr(lower(${name}),lower(?))>0`).join(" OR ") + ")");
    values.push(...resource.searchFields.map(() => search));
  }
  for (const field of ["status", "warehouseId", "deleted", "isActive", "isInbounded", "stockStatus"]) {
    const value = text(params.get(field));
    if (value && fields.includes(field)) {
      conditions.push(`${field}=?`);
      values.push(value);
    }
  }
  const from = text(params.get("dateFrom"));
  const to = text(params.get("dateTo"));
  if (from && to && from > to) invalid("开始日期须早于或等于结束日期");
  const day = dateField.endsWith("At")
    ? `CASE WHEN substr(${dateField},-1)='Z' OR substr(${dateField},-6,1) IN ('+','-') THEN date(${dateField},'+8 hours') ELSE substr(${dateField},1,10) END`
    : dateField;
  if (from) { conditions.push(`${day}>=?`); values.push(date(from, "开始日期")); }
  if (to) { conditions.push(`${day}<=?`); values.push(date(to, "结束日期")); }
  const where = conditions.length ? " WHERE " + conditions.join(" AND ") : "";
  const order = key === "rental_settlement_entries" ? "reversesEntryId IS NOT NULL, createdAt, id" : `${dateField} DESC,id`;
  return { values, where, sql: `${projection(resource)}${where} ORDER BY ${order}` };
}

export function readResource(login: Login, key: string, params: URLSearchParams) {
  return db.transaction(() => {
    systemUser(login);
    const resource = resourceFor(key);
    const id = text(params.get("id"));
    if (id) {
      const row = record(resource, id);
      if (!row || (params.get("includeDeleted") !== "1" && (row.deleted || row.status === "deleted"))) missing("记录不存在或已删除");
      const links = references(resource, row);
      return { item: publicRow(row), revision: revision(row), references: links, deletionBlock: deletionBlock(resource, row, links) };
    }
    const { where, values, sql } = scope(resource, params);
    const count = Number(db.prepare(`SELECT COUNT(*) FROM ${resource.key}${where}`).pluck().get(...values));
    const pages = pageOf(count, params);
    const items = db.prepare<(string | number)[], Row>(sql + " LIMIT ? OFFSET ?")
      .all(...values, pages.pageSize, (pages.page - 1) * pages.pageSize).map(publicRow);
    const status = ["status", "stockStatus", "isInbounded", "isActive"].find(field => resource.fields.includes(field));
    const states = status ? db.prepare(`SELECT DISTINCT ${status} FROM ${resource.key} WHERE ${status} IS NOT NULL ORDER BY 1`)
      .pluck().all().map(String) : [];
    return { ...pages, items, states, status };
  }).immediate();
}

export function exportResource(login: Login, params: URLSearchParams) {
  return db.transaction(() => {
    const user = systemUser(login);
    const key = text(params.get("resource")) || "all";
    const format = text(params.get("format")) || "json";
    if (format !== "csv" && format !== "json") invalid("请选择 JSON 或 CSV");
    if (key === "all" && format === "csv") invalid("全量数据请使用 JSON 格式");
    const selected = key === "all" ? resources : [resourceFor(key)];
    const filters = key === "all" ? new URLSearchParams({ includeDeleted: "1" }) : params;
    const tables: Record<string, Row[]> = {};
    let total = 0;
    for (const resource of selected) {
      const { sql, values } = scope(resource, filters);
      const rows = db.prepare<string[], Row>(sql).all(...values).map(publicRow);
      tables[resource.key] = rows;
      total += rows.length;
    }
    const columns = selected[0].fields;
    const body = format === "csv" ? csvText(columns, tables[key].map(row => columns.map(col => row[col])))
      : JSON.stringify({ schemaVersion: db.prepare("SELECT MAX(version) FROM schema_migrations").pluck().get(),
        exportedAt: new Date().toISOString(), dataSummary: { resources: selected.length, records: total, sha256: digest(JSON.stringify(tables)) },
        resources: tables });
    const fileName = `sugrid-${key}-${Date.now()}.${format}`;
    const sha = digest(body);
    audit({ actorId: user.id, action: "export", resource: key, count: total, fileName, fileSha256: sha, summary: { format } });
    return { body, fileName, sha, mime: format === "csv" ? "text/csv" : "application/json" };
  }).immediate();
}

export function serialHistory(login: Login, params: URLSearchParams) {
  systemUser(login);
  const sn = inputText(params.get("sn"), "序列号", 160);
  if (!sn) invalid("请填写完整的序列号 SN");
  const inventory = db.prepare(`SELECT i.id,i.itemNumber,i.status,i.deleted,i.brand,i.model,o.purchaseNo,w.name warehouse
    FROM inventory i LEFT JOIN warehouses w ON w.id=i.warehouseId LEFT JOIN purchase_orders o ON o.id=i.purchaseOrderId
    WHERE trim(i.sn)=? COLLATE NOCASE ORDER BY i.deleted,i.createdAt DESC`).all(sn) as Row[];
  const purchases = db.prepare(`SELECT p.id,p.purchaseNo,p.isInbounded,p.supplierName,p.purchaseDate,i.itemNumber,
    (p.deleted OR i.deleted) deleted FROM purchase_items i JOIN purchase_orders p ON p.id=i.purchaseOrderId
    WHERE trim(i.sn)=? COLLATE NOCASE ORDER BY p.purchaseDate DESC,p.id`).all(sn) as Row[];
  const canUse = !inventory.some(row => !row.deleted) && !purchases.some(row => !row.deleted && !row.isInbounded);
  return { sn, inventory, purchases, canUse };
}
