import { createHash } from "node:crypto";
import { AuthError, type SessionUser } from "@/lib/auth";
import { csvText } from "@/lib/csv";
import db from "@/lib/db";
import { conflict, describe, invalid, object, text, type Data } from "@/lib/trade";
import { beijingDate } from "@/modules/dashboard/period";
import { columnDefinitions, type ColumnKey } from "./columns";
import { reportRows, type InventoryItem } from "./read";
import { drillScope } from "./report-scope";

function exportQuery(body: Data) {
  if (body.mode === "filtered") {
    if (typeof body.query !== "string" || body.query.length > 50000) invalid("请核对导出筛选范围");
    const params = new URLSearchParams(body.query);
    if (params.has("ids") || params.has("inventoryId")) invalid("指定设备请使用导出所选");
    return params;
  }
  if (body.mode !== "selected") invalid("请选择导出范围");
  if (!Array.isArray(body.ids) || !body.ids.length || body.ids.length > 5000
    || body.ids.some(id => !text(id) || text(id).length > 120)) invalid("所选设备每次可导出 1 至 5000 台");
  const params = new URLSearchParams({ status: "all" });
  for (const id of new Set(body.ids.map(text))) params.append("ids", id);
  return params;
}

const permission = new Map([["sales", "可销售"], ["rentals", "可出租"], ["transfers", "可调拨"], ["supplierReturns", "可退供"], ["paused", "全部暂停"]]);
function values(item: InventoryItem): Record<ColumnKey, string | number | undefined> {
  const access = item.reservation ? (item.reservationType === "transfer" ? "调拨占用 " : "换货预留 ") + item.reservation
    : item.business.map(key => permission.get(key)).filter(Boolean).join("、") || "暂不可办";
  const { supplier, purchaseNo } = item.inbound;
  const date = item.inboundDays === null ? "待核实" : item.inbound.date;
  const first = item.inboundDays === null ? "首次入库待核实" : `首次入库距今 ${item.inboundDays} 天`;
  const days = item.days === null ? "在仓天数待核实" : `连续在仓 ${item.days} 天`;
  const inStock = item.destination === "在库";
  const destination = [item.destination, inStock && item.warehouse, item.overdue && "逾期未还"].filter(Boolean).join(" · ");
  const status = [item.destination, item.customStatusName, access].filter(Boolean).join(" · ");
  return {
    machine: describe(item).product, productType: item.type, brand: item.brand, model: item.model, year: item.year,
    serial: [item.sn,item.code].filter(Boolean).join(" · "), sn: item.sn, itemNumber: item.code,
    configuration: [item.spec, item.touchScreen === "1" && "触屏"].filter(Boolean).join(" · "),
    cpu: item.cpu, ram: item.ram, storage: item.storage, gpu: item.gpu, screen: item.screen,
    touchScreen: item.touchScreen === "1" ? "是" : item.touchScreen === "0" ? "否" : "",
    warehouse: item.warehouse, status, statusOnly: [item.customStatusName || item.destination, access].join(" · "), destination,
    purchasePrice: item.cost, inbound: [date, first, inStock && days].filter(Boolean).join(" · "),
    inboundDate: date, inboundDays: inStock ? days : first,
    remarks: [item.remarks, item.skuNote && `SKU 备注 ${item.skuNote}`].filter(Boolean).join("；"),
    machineRemark: item.remarks, skuRemark: item.skuNote, source: [supplier, purchaseNo].filter(Boolean).join(" · "), supplier, purchaseNo,
  };
}

function columnsOf(fields: unknown): ColumnKey[] {
  if (!Array.isArray(fields) || !fields.length || fields.length > Object.keys(columnDefinitions).length
    || fields.some(key => typeof key !== "string" || !Object.hasOwn(columnDefinitions, key)) || new Set(fields).size !== fields.length) {
    invalid("请勾选有效且不重复的导出字段");
  }
  return fields;
}

export function exportInventory(user: SessionUser, input: unknown) {
  if (user.role === "viewer") throw new AuthError("FORBIDDEN", "只读账号无权导出库存");
  if (!object(input) || (input.action !== "preview" && input.action !== "download")) invalid("请选择预检或下载");
  const columns = columnsOf(input.columns);
  const params = exportQuery(input);
  const scope = drillScope(params);
  const today = beijingDate(new Date());
  return db.transaction(() => {
    let total = 0;
    // Bind the optional preview receipt to the actual authorized rows and
    // their exported values, even when two different sets have the same size.
    const signature = createHash("sha256").update(JSON.stringify(columns));
    const rows: (number | string | undefined)[][] = [];
    for (const { item } of reportRows(user, params, today)) {
      if (!scope.includes(item)) continue;
      const record = values(item);
      const row = columns.map(key => record[key]);
      total++;
      signature.update(JSON.stringify([item.id, row]));
      if (input.action === "download") rows.push(row);
    }
    const revision = signature.digest("hex");
    if (input.action === "preview") return { total, revision };
    if (input.expectedRevision !== undefined && input.expectedRevision !== revision) conflict("导出范围或内容已变化，请重新核对");
    return csvText(columns.map(key => columnDefinitions[key].label), rows);
  })();
}
