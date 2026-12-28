import { warehouseScope, type SessionUser } from "@/lib/auth";
import db from "@/lib/db";
import { invalid, notFound, revisionOf, text } from "@/modules/inventory/action-support";
import { blockedReason, inspect, type Inspection } from "@/modules/inventory/inspection";
import type { TransferAction, TransferCandidates, TransferList, TransferMachine, TransferOrder, TransferStatus, TransferUnit } from "./types";

const actions: Record<TransferStatus, TransferAction[]> = {
  pending: ["approve", "reject", "cancel"], approved: ["start_transit", "cancel"], in_transit: ["complete"],
  rejected: [], cancelled: [], completed: [],
};

export function targetWarehouses(exclude = new Set<string>()) {
  return db.prepare<[], { id: string; name: string }>(`SELECT id,COALESCE(NULLIF(name,''),warehouseName,code) AS name
    FROM warehouses WHERE status='active' ORDER BY isDefault DESC, name COLLATE NOCASE,id`).all().filter(row => !exclude.has(row.id));
}

function transferBlock(entry: Inspection, source?: string, ownTransferId?: string) {
  const { row, current, flags } = entry;
  if (source && row.warehouseId !== source) return "设备所属仓库已变化";
  const blocked = blockedReason(entry, ownTransferId);
  if (blocked) return blocked;
  if (ownTransferId && row.activeTransferId !== ownTransferId) return "调拨占用已变化";
  if (!flags.transfers) return `“${current?.name ?? "当前"}”状态未开放调拨`;
  // A legacy shipment can prove its own position in transit, solely for receipt on the same order.
  if (row.place === "in_transit" && ownTransferId) return "";
  if (row.place !== "current_stock" && row.place !== "external") return "设备实际位置待核实";
  return "";
}

export function transferMachines(user: SessionUser, ids: string[], sources?: Map<string, string>, ownTransferId?: string) {
  const machines = inspect(user, ids);
  const items: TransferMachine[] = ids.map(id => {
    const entry = machines.get(id);
    if (!entry) {
      return { id, sn: "", itemNumber: "", brand: "", model: "", sourceWarehouseId: "", sourceWarehouseName: "",
        eligible: false, reason: "设备不存在或无权查看", revision: "" };
    }
    const { row, revision } = entry;
    const reason = transferBlock(entry, sources?.get(id), ownTransferId);
    return {
      id, sn: row.sn, itemNumber: row.itemNumber ?? "", brand: row.brand, model: row.model,
      sourceWarehouseId: row.warehouseId, sourceWarehouseName: row.warehouseName, eligible: !reason, reason, revision,
    };
  });
  return { items, machines };
}

function pageFor(params: URLSearchParams, total: number) {
  const requested = Number(params.get("page") ?? 1);
  const pageSize = Number(params.get("pageSize") ?? 20);
  if (!Number.isSafeInteger(requested) || requested < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    invalid("分页参数无效，每页最多 100 条");
  }
  const totalPages = Math.ceil(total / pageSize);
  const page = Math.min(requested, totalPages || 1);
  return { total, page, pageSize, totalPages, targets: targetWarehouses() };
}

function candidates(user: SessionUser, params: URLSearchParams): TransferCandidates {
  const scope = warehouseScope(user, text(params.get("warehouseId")), "i");
  const search = text(params.get("search"));
  const from = `FROM inventory i WHERE i.deleted=0 AND ${scope.sql}
    AND ((?='' AND i.status IN ('in_stock','custom')) OR (?<>'' AND instr(lower(concat_ws(' ',i.sn,i.itemNumber,
      i.brand,i.model,i.cpu,i.ram,i.storage,i.gpu,i.productType,i.remark)),lower(?))>0))`;
  const args = [...scope.params, search, search, search];
  const total = db.prepare<string[], number>(`SELECT COUNT(*) ${from}`).pluck().get(...args)!;
  const page = pageFor(params, total);
  const ids = db.prepare<(string | number)[], string>(`SELECT i.id ${from}
    ORDER BY (lower(i.sn)=lower(?) OR lower(COALESCE(i.itemNumber,''))=lower(?)) DESC, i.createdAt DESC,i.id LIMIT ? OFFSET ?`)
    .pluck().all(...args, search, search, page.pageSize, (page.page - 1) * page.pageSize);
  return { ...page, items: transferMachines(user, ids).items };
}

type Header = Omit<TransferOrder, "revision" | "itemCount" | "actions" | "items">;
const header = `SELECT t.id,t.transferNo,t.status,t.sourceWarehouseId,t.targetWarehouseId,COALESCE(t.remark,'') AS remark,
  COALESCE(NULLIF(sw.name,''),sw.warehouseName,sw.code,'') AS sourceWarehouseName,
  COALESCE(NULLIF(tw.name,''),tw.warehouseName,tw.code,'') AS targetWarehouseName,
  COALESCE(NULLIF(actor.realName,''),actor.username,'') AS createdByName,
  COALESCE(NULLIF(manager.realName,''),manager.username,'') AS approvedByName,
  COALESCE(datetime(t.createdAt,'+8 hours'),t.createdAt) AS createdAt,
  COALESCE(datetime(t.updatedAt,'+8 hours'),t.updatedAt) AS updatedAt,
  COALESCE(datetime(t.approvedAt,'+8 hours'),t.approvedAt,'') AS approvedAt,
  COALESCE(datetime(t.completedAt,'+8 hours'),t.completedAt,'') AS completedAt`;
const tables = `FROM transfers t JOIN warehouses sw ON sw.id=t.sourceWarehouseId JOIN warehouses tw ON tw.id=t.targetWarehouseId
  LEFT JOIN users actor ON actor.id=t.createdBy LEFT JOIN users manager ON manager.id=t.approvedBy`;

function scopeFor(user: SessionUser) {
  if (user.role === "admin") return { sql: "1=1", args: [] };
  return { sql: `sw.status='active' AND EXISTS(SELECT 1 FROM user_warehouses a WHERE a.warehouseId=sw.id AND a.userId=?)`, args: [user.id] };
}

function assemble(user: SessionUser, rows: Header[]): TransferOrder[] {
  if (!rows.length) return [];
  const units = db.prepare<[string], TransferUnit & { transferId: string }>(`
    SELECT ti.transferId,ti.inventoryId,ti.sn,COALESCE(i.itemNumber,'') AS itemNumber,i.brand,i.model
    FROM transfer_items ti JOIN inventory i ON i.id=ti.inventoryId
    WHERE ti.transferId IN (SELECT value FROM json_each(?)) ORDER BY ti.rowid
  `).all(JSON.stringify(rows.map(row => row.id)));
  const groups = new Map<string, TransferUnit[]>();
  for (const { transferId, ...unit } of units) {
    const group = groups.get(transferId) ?? [];
    group.push(unit);
    groups.set(transferId, group);
  }
  return rows.map(row => {
    const items = groups.get(row.id) ?? [];
    return { ...row, itemCount: items.length, items, revision: revisionOf([row, items]),
      actions: user.role === "admin" && Object.hasOwn(actions, row.status) ? actions[row.status] : [] };
  });
}

export function transferDetail(user: SessionUser, id: string, byNumber = false): TransferOrder {
  const scope = scopeFor(user);
  const row = db.prepare<string[], Header>(`${header} ${tables} WHERE ${scope.sql} AND ${byNumber ? "t.transferNo" : "t.id"}=?`)
    .get(...scope.args, id);
  if (!row) notFound("未找到授权范围内的调拨单");
  return assemble(user, [row])[0];
}

export function readTransfers(user: SessionUser, params: URLSearchParams): TransferOrder | TransferCandidates | TransferList {
  if (params.has("id")) return transferDetail(user, text(params.get("id")));
  if (params.has("transferNo")) return transferDetail(user, text(params.get("transferNo")), true);
  if (params.get("resource") === "machines") return candidates(user, params);
  const scope = scopeFor(user);
  const search = text(params.get("search"));
  const status = text(params.get("status")) || "all";
  if (status !== "all" && !Object.hasOwn(actions, status)) invalid("请选择有效的调拨状态", "status");
  const from = `${tables} WHERE ${scope.sql} AND (?='all' OR t.status=?) AND (?='' OR
    instr(lower(concat_ws(' ',t.transferNo,t.remark,sw.name,tw.name,actor.realName,actor.username)),lower(?))>0
    OR EXISTS (SELECT 1 FROM transfer_items ti JOIN inventory i ON i.id=ti.inventoryId WHERE ti.transferId=t.id
      AND instr(lower(concat_ws(' ',ti.sn,i.itemNumber,i.brand,i.model)),lower(?))>0))`;
  const args = [...scope.args, status, status, search, search, search];
  const total = db.prepare<string[], number>(`SELECT COUNT(*) ${from}`).pluck().get(...args)!;
  const page = pageFor(params, total);
  const rows = db.prepare<(string | number)[], Header>(`${header} ${from} ORDER BY t.createdAt DESC,t.rowid DESC LIMIT ? OFFSET ?`)
    .all(...args, page.pageSize, (page.page - 1) * page.pageSize);
  return { ...page, items: assemble(user, rows), canManage: user.role === "admin" };
}
