import db from "@/lib/db";
import { describe, displayTime, invalid, missing, pageOf, text } from "@/lib/trade";
import { revisionOf } from "@/modules/inventory/action-support";
import { searchStock } from "@/modules/inventory/candidates";
import { timelineMovements, timelineOrder, movementLabel } from "@/modules/inventory/events";
import { saleSource, soldMachines } from "./sources";
import { progressLabels, serviceActions, serviceProgress, serviceTypes, type ServiceType } from "./workflow";

type RecordRow = {
  id: string; afterSaleNo: string; inventoryId: string; sn: string; status: string; resolutionType: ServiceType;
  salesRecordId: string | null; saleOrderNo: string | null; recordNo: string | null; saleChannel: string | null;
  customerName: string; customerPhone: string; issueType: string; issueDescription: string | null; returnTrackingNo: string | null;
  reservedReplacementId: string | null; reservedReplacementSn: string | null; replacementInventoryId: string | null;
  replacementSn: string | null; shippedReplacementTrackingNo: string | null; stockId: string | null; stockStatus: string | null;
  createdAt: string; receivedAt: string | null; processingAt: string | null; resolvedAt: string | null; updatedAt: string;
  createdByName: string; receivedByName: string; processingByName: string; receivedCondition: string | null; receivedNote: string | null;
  processingNote: string | null; resolutionNote: string | null; refundAmount: number; warehouseId: string; warehouseName: string;
  model: string; itemNumber: string | null; originalStatus: string; actualSn: string; lastEvent: string | null;
};

const fields = `SELECT a.id,a.afterSaleNo,a.inventoryId,a.sn,a.status,a.resolutionType,a.salesRecordId,a.saleOrderNo,
    a.customerName,a.customerPhone,a.issueType,a.issueDescription,a.returnTrackingNo,a.reservedReplacementId,a.reservedReplacementSn,
    a.replacementInventoryId,replacement.sn AS replacementSn,a.shippedReplacementTrackingNo,b.id AS stockId,b.stockStatus,
    a.createdAt,a.receivedAt,a.processingAt,a.resolvedAt,a.updatedAt,a.processingNote,a.resolutionNote,a.refundAmount,
    COALESCE(a.receivedCondition,b.condition) AS receivedCondition,COALESCE(a.receivedNote,b.note) AS receivedNote,
    i.brand,i.model,i.year,i.cpu,i.ram,i.storage,i.gpu,i.screen,i.color,i.touchScreen,i.itemNumber,i.warehouseId,
    i.status AS originalStatus,i.sn AS actualSn,COALESCE(w.name,w.warehouseName,'') AS warehouseName,s.recordNo,s.saleChannel,
    COALESCE(NULLIF(u.realName,''),u.username,'') AS createdByName,COALESCE(NULLIF(r.realName,''),r.username,'') AS receivedByName,
    COALESCE(NULLIF(p.realName,''),p.username,'') AS processingByName,
    (SELECT m.id FROM inventory_movements m WHERE m.referenceType='after_sale' AND m.referenceId=a.id ORDER BY m.rowid DESC LIMIT 1) AS lastEvent`;
const joins = `FROM after_sale_records a
  LEFT JOIN after_sale_stock b ON b.afterSaleId=a.id AND b.inventoryId=a.inventoryId
  LEFT JOIN inventory i ON i.id=a.inventoryId AND i.deleted=0
  LEFT JOIN inventory replacement ON replacement.id=a.replacementInventoryId
  LEFT JOIN warehouses w ON w.id=i.warehouseId LEFT JOIN sales_records s ON s.id=a.salesRecordId
  LEFT JOIN users u ON u.id=a.createdBy LEFT JOIN users r ON r.id=a.receivedBy LEFT JOIN users p ON p.id=a.processingBy
  WHERE a.deleted=0`;
const rows = `${fields} ${joins}`;

function present(row: RecordRow) {
  const receivedAt = displayTime(row.receivedAt);
  const overdue = ["received", "processing"].includes(row.status) && !!receivedAt &&
    Date.parse(receivedAt.replace(" ", "T") + "+08:00") <= Date.now() - 86_400_000;
  const progress = serviceProgress(row);
  const actions = row.originalStatus === "after_sale" && row.actualSn === row.sn ? serviceActions(row) : [];
  return { ...row, ...describe(row), progress, actions, revision: revisionOf(row), overdue,
    createdAt: displayTime(row.createdAt), receivedAt, processingAt: displayTime(row.processingAt),
    resolvedAt: displayTime(row.resolvedAt), updatedAt: displayTime(row.updatedAt) };
}

export function ticket(id: string) {
  const row = db.prepare<[string], RecordRow>(`${rows} AND a.id=?`).get(id);
  if (!row) missing("售后单不存在或已删除");
  return present(row);
}

function detail(id: string) {
  const item = ticket(id);
  const source = item.originalStatus ? saleSource(item.inventoryId, item.salesRecordId || "") : null;
  const events = db.prepare<[string], { id: string; movementType: string; sn: string; note: string; time: string; actor: string }>(`
    SELECT m.id,m.movementType,m.sn,m.note,m.eventTime AS time,COALESCE(NULLIF(u.realName,''),u.username,'') AS actor
    FROM ${timelineMovements} m LEFT JOIN users u ON u.id=m.actorId
    WHERE m.referenceType='after_sale' AND m.referenceId=? ORDER BY ${timelineOrder}`).all(id);
  const receipt = db.prepare<[string, string, string | null, string | null], string>(`SELECT receiptNo FROM return_receipts
    WHERE inventoryId=? AND (CASE WHEN json_valid(snapshot) THEN snapshot->>'afterSaleId' END=?
      OR (salesRecordId IS ? AND receivedAt=?)) ORDER BY rowid DESC LIMIT 1`).pluck().get(item.inventoryId, item.id, item.salesRecordId,
      item.resolutionType === "customer_return" ? db.prepare<[string], string>("SELECT resolvedAt FROM after_sale_records WHERE id=?").pluck().get(id) ?? null : null);
  return { ...item, source, receiptNo: receipt ?? "", events: events.map(event => ({ ...event, action: movementLabel(event.movementType) })) };
}

function list(params: URLSearchParams) {
  const scope = text(params.get("scope")) || "all";
  const type = text(params.get("resolutionType")) || "all";
  const progress = text(params.get("progress")) || "all";
  const location = text(params.get("location")) || "all";
  if (!["todo", "history", "all"].includes(scope) || !["stored", "all"].includes(location)
    || type !== "all" && !Object.hasOwn(serviceTypes, type) || progress !== "all" && !Object.hasOwn(progressLabels, progress)) {
    invalid("售后筛选条件无效");
  }
  const args = { term: text(params.get("search")).toLowerCase(), type, location, scope };
  const filter = `${joins}
    AND (@scope='all' OR (@scope='todo')=(a.status IN ('created','received','processing') OR
        (a.resolutionType='exchange' AND a.status='resolved' AND b.stockStatus IS 'stored')))
    AND (@type='all' OR a.resolutionType=@type) AND (@location='all' OR b.stockStatus=@location)
    AND (@term='' OR instr(lower(concat_ws(' ',a.afterSaleNo,a.returnTrackingNo,a.shippedReplacementTrackingNo,a.reservedReplacementSn,
      replacement.sn,a.sn,i.itemNumber,i.brand,i.model,i.year,a.customerName,a.customerPhone,a.issueType,a.saleOrderNo,s.recordNo,
      s.saleOrderNo,s.saleChannel,w.name)),@term)>0)`;
  const order = "ORDER BY datetime(a.createdAt) DESC,a.rowid DESC";
  // Resolve only the small state tuple when filtering by progress. Full device
  // snapshots and the event revision are needed for the visible page only.
  if (progress !== "all") {
    type State = Pick<RecordRow, "id" | "status" | "resolutionType" | "reservedReplacementId" | "stockStatus">;
    const matches = db.prepare<typeof args, State>(`SELECT a.id,a.status,a.resolutionType,a.reservedReplacementId,b.stockStatus
      ${filter} ${order}`).all(args).filter(row => serviceProgress(row) === progress);
    const page = pageOf(matches.length, params);
    const start = (page.page - 1) * page.pageSize;
    const ids = matches.slice(start, start + page.pageSize).map(row => row.id);
    const items = db.prepare<[string], RecordRow>(`${rows} AND a.id IN (SELECT value FROM json_each(?)) ${order}`).all(JSON.stringify(ids));
    return { items: items.map(present), ...page };
  }
  const total = db.prepare<typeof args, number>(`SELECT COUNT(*) ${filter}`).pluck().get(args)!;
  const page = pageOf(total, params);
  const pageArgs = { ...args, limit: page.pageSize, offset: (page.page - 1) * page.pageSize };
  const items = db.prepare<typeof pageArgs, RecordRow>(`${fields} ${filter} ${order} LIMIT @limit OFFSET @offset`).all(pageArgs);
  return { items: items.map(present), ...page };
}

export function readService(params: URLSearchParams) {
  return db.transaction(() => {
    if (params.get("resource") === "sold") return soldMachines(params);
    if (params.get("resource") === "replacements") return searchStock(params, "exchange");
    const id = text(params.get("id") || params.get("recordId"));
    return id ? detail(id) : list(params);
  })();
}

export type Ticket = ReturnType<typeof ticket>;
export type TicketDetail = ReturnType<typeof detail>;
export type ServiceList = ReturnType<typeof list>;
