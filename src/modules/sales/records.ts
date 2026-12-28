import db from "@/lib/db";
import { date, describe, displayTime, invalid, missing, object, pageOf, parse, sum, text, type Data } from "@/lib/trade";
import type { SalesMachine, SalesOrder, SalesRecords, SalesSummary, SaleWarehouse } from "./types";

type RecordRow = Omit<SalesOrder, keyof SalesSummary | "items"> & { items: string; createdAt: string; totalQuantity: number };
type LineRow = Data & { salesRecordId: string; inventoryId: string; snapshot: string };

export function warehouses(activeOnly = false) {
  return db.prepare<[], SaleWarehouse>(`SELECT id,code,status,COALESCE(NULLIF(name,''),warehouseName,code,'') AS name
    FROM warehouses ${activeOnly ? "WHERE status='active'" : ""} ORDER BY isDefault DESC,name COLLATE NOCASE,id`).all();
}

function present(row: Data) {
  return Object.fromEntries(Object.entries(row).filter(([, value]) => value != null && value !== ""));
}

function isExchange(row: Data) {
  return row.itemType === "exchange" || !!row.afterSaleId;
}

// Delivery identity belongs to a single sale. Some historical migrations
// populated a generic 'sale' item for a replacement documented in the JSON.
function deliveries(raw: string, rows: LineRow[]) {
  const json = parse(raw);
  const sales = new Map<string, Data>();
  const replacements = new Map<string, Data>();
  const exchanges = new Map<string, Data[]>();
  if (Array.isArray(json)) {
    for (const line of json) {
      if (!object(line)) continue;
      const id = text(line.inventoryId || line.id);
      if (!id) continue;
      if (isExchange(line)) {
        const key = JSON.stringify([id, text(line.afterSaleId)]);
        if (!replacements.has(key)) {
          replacements.set(key, line);
          exchanges.set(id, [...exchanges.get(id) ?? [], line]);
        }
      } else if (!sales.has(id)) sales.set(id, line);
    }
  }
  for (const row of rows) {
    const id = row.inventoryId;
    const snapshot = parse(row.snapshot);
    const original = object(snapshot) ? snapshot : {};
    const line: Data = { ...present(original), ...present(row) };
    const previous = exchanges.get(id);
    if (isExchange(line) || isExchange(original) || (!sales.has(id) && previous?.length === 1)) {
      const ticket = text(line.afterSaleId) || (previous?.length === 1 ? text(previous[0].afterSaleId) : "");
      const key = JSON.stringify([id, ticket]);
      replacements.set(key, { ...replacements.get(key), ...line, itemType: "exchange", afterSaleId: ticket });
    } else sales.set(id, { ...sales.get(id), ...line });
  }
  return [...sales.values(), ...replacements.values()];
}

function hardware(value: unknown): SalesMachine["assetChange"] {
  if (!object(value) || !object(value.before) || !object(value.after)) return;
  return {
    before: { ram: text(value.before.ram), storage: text(value.before.storage) },
    after: { ram: text(value.after.ram), storage: text(value.after.storage) },
  };
}

function amount(value: unknown) {
  return Number.isFinite(Number(value)) ? Number(value) : 0;
}

function machine(record: RecordRow, line: Data, index: number, locations: Map<string, string>): SalesMachine {
  const { id: recordId, recordNo, saleOrderNo, saleDate, saleChannel, trackingNo, status, transactionType, buyoutBuyerName, buyoutSource } = record;
  const exchange = isExchange(line);
  const warehouseId = text(line.warehouseId);
  const sellingPrice = amount(line.sellingPrice);
  const purchasePrice = amount(line.purchasePrice);
  const id = text(line.id) || `${recordId}:${index}`;
  const delivered = exchange ? text(line.createdAt) || record.createdAt : record.createdAt;
  return {
    id, recordId, recordNo, saleOrderNo, saleDate, saleChannel, trackingNo, status, transactionType, buyoutBuyerName, buyoutSource,
    inventoryId: text(line.inventoryId || line.id), sn: text(line.sn), itemNumber: text(line.itemNumber), ...describe(line),
    warehouseId, warehouseName: text(line.warehouseName) || locations.get(warehouseId) || "未记录",
    itemType: exchange ? "exchange" : "sale", afterSaleId: text(line.afterSaleId), originalInventoryId: text(line.originalInventoryId),
    outboundAt: displayTime(delivered, id.startsWith("historical_")) || saleDate, remark: text(line.remark),
    actorName: exchange ? text(line.exchangeActorName) || record.actorName : record.actorName,
    sellingPrice, purchasePrice, profit: line.profit == null ? sum(sellingPrice, -purchasePrice) : amount(line.profit),
    assetChange: hardware(line.assetChange),
  };
}

function totals(lines: SalesMachine[]) {
  const result = { amount: 0, cost: 0, profit: 0, quantity: 0, exchangeQuantity: 0 };
  for (const line of lines) {
    if (line.itemType === "exchange") {
      result.exchangeQuantity++;
      continue;
    }
    result.quantity++;
    result.amount = sum(result.amount, line.sellingPrice);
    result.cost = sum(result.cost, line.purchasePrice);
    result.profit = sum(result.profit, line.profit);
  }
  return result;
}

const headers = `SELECT s.id,s.recordNo,s.saleOrderNo,s.saleDate,s.saleChannel,s.items,s.totalQuantity,s.createdAt,
  COALESCE(s.trackingNo,'') AS trackingNo,COALESCE(NULLIF(s.status,''),'completed') AS status,
  COALESCE(s.transactionType,'regular') AS transactionType,COALESCE(s.buyoutBuyerName,'') AS buyoutBuyerName,
  COALESCE(s.buyoutSource,'') AS buyoutSource,COALESCE(s.remark,'') AS remark,
  COALESCE(s.cancelReason,'') AS cancelReason,COALESCE(s.cancelledAt,'') AS cancelledAt,
  COALESCE(NULLIF(u.realName,''),u.username,'未记录') AS actorName
  FROM sales_records s LEFT JOIN users u ON u.id=s.createdBy WHERE s.deleted=0`;

function loadOrders(rows: RecordRow[], sites = warehouses(), terms: string[] = [], warehouseId = ""): SalesOrder[] {
  if (!rows.length) return [];
  const lines = db.prepare<[string], LineRow>(`SELECT i.*,COALESCE(NULLIF(u.realName,''),u.username) AS exchangeActorName
    FROM sales_record_items i LEFT JOIN after_sale_records a ON a.id=i.afterSaleId LEFT JOIN users u ON u.id=a.createdBy
    WHERE i.salesRecordId IN (SELECT value FROM json_each(?)) ORDER BY i.createdAt,i.rowid`)
    .all(JSON.stringify(rows.map(row => row.id)));
  const grouped = new Map<string, LineRow[]>();
  for (const line of lines) {
    const group = grouped.get(line.salesRecordId);
    if (group) group.push(line);
    else grouped.set(line.salesRecordId, [line]);
  }
  const locations = new Map(sites.map(row => [row.id, row.name]));
  const result: SalesOrder[] = [];
  for (const row of rows) {
    const items = deliveries(row.items, grouped.get(row.id) ?? []).map((source, i) => machine(row, source, i, locations)).filter(line => {
      if (warehouseId && line.warehouseId !== warehouseId) return false;
      if (!terms.length) return true;
      const searchable = [line.recordNo, line.saleOrderNo, line.saleChannel, line.trackingNo, line.sn, line.itemNumber,
        line.product, line.config, line.buyoutBuyerName, line.buyoutSource, line.remark, row.remark].join(" ").toLowerCase();
      return terms.every(term => searchable.includes(term));
    });
    if (!items.length && (terms.length || warehouseId)) continue;
    const { id, recordNo, saleOrderNo, saleDate, saleChannel, trackingNo, status, transactionType, buyoutBuyerName,
      buyoutSource, actorName, remark, cancelReason, cancelledAt } = row;
    result.push({ id, recordNo, saleOrderNo, saleDate, saleChannel, trackingNo, status, transactionType, buyoutBuyerName,
      buyoutSource, actorName, remark, cancelReason, cancelledAt: displayTime(cancelledAt), items, ...totals(items) });
  }
  return result;
}

export function recentSales() {
  const rows = db.prepare<[], RecordRow>(`${headers} ORDER BY s.createdAt DESC,s.rowid DESC LIMIT 20`).all();
  return loadOrders(rows);
}

export function saleById(id: string) {
  const row = db.prepare<[string], RecordRow>(`${headers} AND s.id=?`).get(id);
  if (!row) missing("销售记录不存在或已删除");
  const order = loadOrders([row])[0];
  const raw = parse(row.items);
  const channelId = Array.isArray(raw) && object(raw[0]) ? text(raw[0].saleChannelId) : "";
  return { order, channelId, expected: row.totalQuantity };
}

function summary(lines: SalesMachine[]): SalesSummary {
  const effective = lines.filter(line => line.status === "completed");
  const orders = new Set(effective.filter(line => line.itemType === "sale").map(line => line.recordId));
  return { ...totals(effective), orders: orders.size };
}

function group(lines: SalesMachine[], key: "saleDate" | "saleChannel") {
  const groups = new Map<string, SalesMachine[]>();
  for (const line of lines) {
    const values = groups.get(line[key]);
    if (values) values.push(line);
    else groups.set(line[key], [line]);
  }
  const result = Array.from(groups, ([name, items]) => ({ name, ...summary(items) }));
  return key === "saleChannel" ? result.sort((a, b) => b.amount - a.amount) : result;
}

export function records(params: URLSearchParams): SalesRecords | string {
  const from = text(params.get("dateFrom"));
  const to = text(params.get("dateTo"));
  const status = text(params.get("status"));
  const view = params.get("view") || "machines";
  if (from) date(from);
  if (to) date(to);
  if (from && to && from > to) invalid("开始日期不能晚于结束日期");
  if (status && !["completed", "cancelled", "all"].includes(status)) invalid("请选择有效销售状态");
  if (!["machines", "orders"].includes(view)) invalid("请选择按单或按设备查看");
  const args = { from, to, status: status === "all" ? "" : status, channel: text(params.get("channel")) };
  const terms = text(params.get("search") || params.get("sn")).toLowerCase().split(/\s+/).filter(Boolean);
  return db.transaction(() => {
    const rows = db.prepare<typeof args, RecordRow>(`${headers}
      AND (@from='' OR s.saleDate>=@from) AND (@to='' OR s.saleDate<=@to)
      AND (@channel='' OR s.saleChannel=@channel) AND (@status='' OR COALESCE(NULLIF(s.status,''),'completed')=@status)
      ORDER BY s.saleDate DESC,s.createdAt DESC,s.rowid DESC`).all(args);
    const sites = warehouses();
    const orders = loadOrders(rows, sites, terms, text(params.get("warehouseId")));
    const machines = orders.flatMap(order => order.items);
    const list = view === "machines" ? machines : orders;
    if (params.get("format") === "csv") return csv(list, view);
    const pages = pageOf(list.length, params);
    const channels = db.prepare<[], string>("SELECT DISTINCT saleChannel FROM sales_records WHERE deleted=0 ORDER BY saleChannel").pluck().all();
    return {
      ...pages, items: list.slice((pages.page - 1) * pages.pageSize, pages.page * pages.pageSize),
      summary: summary(machines), byDate: group(machines, "saleDate"), byChannel: group(machines, "saleChannel"),
      warehouses: sites, channels,
    };
  })();
}

function csv(items: (SalesMachine | SalesOrder)[], view: string) {
  const header = ["销售日期", "销售单号", "业务订单号", "渠道", "快递单号", "状态", "经办人", "业务类型",
    ...view === "orders" ? ["原始台数", "换货交付台数"] : ["出库时间", "SN", "编号", "机型", "配置", "出库仓", "交付类型"],
    "售价快照", "成本快照", "毛利快照", "有效台数", "计入销售额", "计入成本", "计入毛利", "备注"];
  const rows = items.map(row => {
    const active = row.status === "completed";
    const included = active && ("items" in row || row.itemType === "sale");
    const figures = "items" in row ? [row.amount, row.cost, row.profit] : [row.sellingPrice, row.purchasePrice, row.profit];
    return [row.saleDate, row.recordNo, row.saleOrderNo, row.saleChannel, row.trackingNo, active ? "有效" : "已撤销", row.actorName,
      row.transactionType === "rental_buyout" ? "租赁买断" : "普通销售",
      ..."items" in row ? [row.quantity, row.exchangeQuantity] : [row.outboundAt, row.sn, row.itemNumber, row.product, row.config,
        row.warehouseName, row.itemType === "exchange" ? "换货交付" : "销售出库"],
      ...figures, included ? ("items" in row ? row.quantity : 1) : 0, ...included ? figures : [0, 0, 0], row.remark];
  });
  function cell(value: string | number) {
    if (typeof value === "number") return String(value);
    const safe = /^\s*[=+@-]/.test(value) ? `'${value}` : value;
    return `"${safe.replaceAll('"', '""')}"`;
  }
  return "\ufeff" + [header, ...rows].map(row => row.map(cell).join(",")).join("\r\n");
}
