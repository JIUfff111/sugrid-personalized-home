import type { SessionUser } from "@/lib/auth";
import type { EditFields, InventoryEditData, StatusPreview, StatusMachine } from "@/modules/inventory/action-types";
import type { TransferAction, TransferOrder, TransferPreview, TransferStatus } from "@/modules/transfers/types";
import { validDate } from "./business-time";

export type InventoryOperation = {
  kind: "status" | "undo" | "transfer" | "edit" | "asset" | "history" | "directory";
  ids: string[];
  completed?: boolean;
  editing?: boolean;
};

export function hasInventoryChanges(operation?: InventoryOperation) {
  if (!operation || operation.completed || operation.kind === "history") return false;
  return operation.kind !== "directory" || !!operation.editing;
}

// A receipt opened on the transfer page replaces the creation URL and retains the
// existing list query. A receipt from the stock list opens its own transfer page.
export function transferReceiptAddress(transferPage: string | undefined, id: string) {
  const [path, query] = (transferPage || "/inventory?view=transfers").split("?");
  const params = new URLSearchParams(query);
  params.delete("ids");
  params.delete("transferNo");
  params.set("transferId", id);
  return `${path}?${params}`;
}

export function inventoryPermissions(user?: SessionUser) {
  const canView = !!user?.canViewInventory;
  const admin = canView && user.role === "admin";
  const transfer = canView && user.role !== "viewer";
  const edit = transfer && (user.canEditInventory || user.isSystemAccount);
  return { admin, transfer, edit, asset: admin && edit };
}

export function sameDevices(expected: string[], actual: string[]) {
  const ids = new Set(actual);
  return actual.length === expected.length && ids.size === expected.length && expected.every(id => ids.delete(id));
}

export function requestId() {
  return crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join("-");
}

// A timeout can occur after commit. The next attempt replays the same serialized request.
export function operationBody(payload: object, pending: string) {
  if (pending) return pending;
  const operationId = requestId();
  return JSON.stringify({ ...payload, operationId });
}

export const capabilities = { sales: "销售", rentals: "出租", transfers: "调拨", supplierReturns: "退供" };
export const capabilityKeys = Object.keys(capabilities) as (keyof typeof capabilities)[];
export const stockPermissions = (allowed: boolean) => ({ sales: allowed, rentals: allowed, transfers: allowed, supplierReturns: allowed });

export type StatusDraft = {
  targetType: "warehouse" | "custom";
  definitionId: string;
  locationType: "warehouse" | "external";
  location: string;
  responsiblePerson: string;
  businessCapabilities: StatusMachine["businessCapabilities"];
  expectedReturnDate: string;
  reason: string;
  remark: string;
  resultNote: string;
  confirmedReturned: boolean;
};

export function canRestore(machines: StatusMachine[]) {
  return machines.length > 0 && machines.every(row => !!row.currentStatusRecordId);
}

export function statusIssue(preview: StatusPreview, draft: StatusDraft, undo: boolean) {
  const { eligible } = preview;
  if (!eligible.length) return "没有可处理的设备";
  if (eligible.length + preview.blocked.length > 100) return "每次最多处理 100 台";
  if (eligible.some(row => !row.revision)) return "缺少设备版本，请重新预检";
  if (undo) {
    if (eligible.some(row => !row.undoMovementId)) return "缺少可撤销的流水，请重新预检";
    return draft.resultNote.trim() ? "" : "请填写撤销原因";
  }
  if (eligible.some(row => row.currentStatusRecordId) && !draft.resultNote.trim()) return "请填写原状态处理结果";
  if (draft.targetType === "warehouse") {
    if (!canRestore(eligible)) return "仅可恢复已有自定义状态的设备";
    return draft.confirmedReturned ? "" : "请确认这些设备已回到各自的管理仓";
  }
  if (!preview.definitions.some(row => row.id === draft.definitionId && row.isActive)) return "请选择启用的目标状态";
  if (draft.locationType === "external" && (!draft.location.trim() || !draft.responsiblePerson.trim())) return "请填写外部存放地点和保管方";
  if (draft.expectedReturnDate && !validDate(draft.expectedReturnDate)) return "请填写有效的预计归还日";
  return "";
}

export function statusPayload(preview: StatusPreview, draft: StatusDraft, undo: boolean) {
  const { eligible } = preview;
  const base = {
    inventoryIds: eligible.map(row => row.id),
    revisions: Object.fromEntries(eligible.map(row => [row.id, row.revision])),
    expectedRecordIds: Object.fromEntries(eligible.map(row => [row.id, row.currentStatusRecordId])),
    resultNote: draft.resultNote.trim(),
  };
  if (undo) return {
    ...base, action: "undo", movementIds: Object.fromEntries(eligible.map(row => [row.id, row.undoMovementId])),
  };
  if (draft.targetType === "warehouse") return { ...base, action: "apply", targetType: "warehouse", confirmedReturned: draft.confirmedReturned };
  return {
    ...base, action: "apply", targetType: "custom", definitionId: draft.definitionId,
    expectedDefinition: preview.definitions.find(row => row.id === draft.definitionId),
    locationType: draft.locationType, location: draft.location.trim(), responsiblePerson: draft.responsiblePerson.trim(),
    businessCapabilities: draft.businessCapabilities, expectedReturnDate: draft.expectedReturnDate,
    reason: draft.reason.trim(), remark: draft.remark.trim(),
  };
}

export const editLabels = {
  sn: "序列号 SN", itemNumber: "设备编号", productType: "产品类型", brand: "品牌", model: "型号", year: "年份",
  cpu: "处理器", ram: "内存", gpu: "显卡", storage: "硬盘或容量", screen: "屏幕", touchScreen: "触屏",
  color: "颜色", purchasePrice: "采购价（元）", remark: "设备备注",
} satisfies Record<keyof EditFields, string>;

export type EditKey = keyof EditFields;
export type EditDraft = Partial<Record<EditKey, string>>;
export const editKeys = Object.keys(editLabels) as EditKey[];
export const assetKeys: EditKey[] = ["ram", "storage"];
export function displayValue(value: EditFields[EditKey]) {
  if (typeof value === "boolean") return value ? "是" : "否";
  return String(value ?? "");
}

// Keep explicit edits separate from the fetched snapshot. On a conflict, the operator can
// compare them with a fresh baseline without resubmitting unrelated fields from the old one.
export function editChanges(data: InventoryEditData, draft: EditDraft, asset: boolean) {
  const changes: Partial<EditFields> = {};
  for (const key of asset ? assetKeys : editKeys) {
    const raw = draft[key]?.trim();
    if (raw === undefined || raw === displayValue(data.fields[key])) continue;
    if (key === "purchasePrice" && data.fields.purchasePrice === undefined) continue;
    if (key === "year") changes.year = !raw ? null : /^\d{4}$/.test(raw) ? Number(raw) : NaN;
    else if (key === "purchasePrice") changes.purchasePrice = /^\d+(\.\d+)?$/.test(raw) ? Number(raw) : NaN;
    else if (key === "touchScreen") changes.touchScreen = raw ? raw === "是" : null;
    else changes[key] = raw;
    if (changes[key] === data.fields[key]) delete changes[key];
  }
  return changes;
}

export function editIssue(data: InventoryEditData, changes: Partial<EditFields>, asset: boolean) {
  if (!data.canEdit) return "当前账号没有资料编辑权限";
  if (asset && !data.canChangeAsset) return data.assetBlockedReason || "设备当前不能变更资产";
  const keys = editKeys.filter(key => key in changes);
  if (!keys.length) return "请先修改需要更正的内容";
  const locked = keys.find(key => data.lockedFields.includes(key));
  if (locked) return `${editLabels[locked]}已锁定，请移除这项修改`;
  if (asset) return keys.some(key => !changes[key] || String(changes[key]).length > 64) ? "新内存或硬盘规格不能为空且最多 64 字" : "";
  const next = { ...data.fields, ...changes };
  if (!next.sn || !next.productType || !next.brand || !next.model) return "请补齐序列号、产品类型、品牌和型号";
  const phoneChange = "productType" in changes || "storage" in changes || "color" in changes;
  if (phoneChange && next.productType === "手机" && (!next.storage || !next.color)) return "请补齐手机容量和颜色";
  if (next.year !== null && (!Number.isInteger(next.year) || next.year < 1900 || next.year > 2100)) return "年份应在 1900–2100 之间";
  const price = next.purchasePrice;
  if (price !== undefined && (!Number.isFinite(price) || price < 0 || price > 1e9)) return "请填写 0 到 10 亿元之间的采购价";
  return "";
}

export function editPayload(data: InventoryEditData, changes: Partial<EditFields>, asset: boolean) {
  const base = { inventoryId: data.inventoryId, expectedRevision: data.revision };
  const { sn, ram, storage } = data.fields;
  if (!asset) return { ...base, expectedSn: sn, fields: changes };
  return { ...base, expectedRam: ram, expectedStorage: storage,
    ...("ram" in changes && { ram: changes.ram }), ...("storage" in changes && { storage: changes.storage }) };
}

export const stages = {
  pending: "待审批", approved: "待发运", in_transit: "在途", completed: "已签收", rejected: "已驳回", cancelled: "已取消",
} satisfies Record<TransferStatus, string>;
export const nextStatus: Record<TransferAction, TransferStatus> = {
  approve: "approved", reject: "rejected", cancel: "cancelled", start_transit: "in_transit", complete: "completed",
};

const actions: Record<TransferStatus, TransferAction[]> = {
  pending: ["approve", "reject", "cancel"], approved: ["start_transit", "cancel"], in_transit: ["complete"],
  completed: [], cancelled: [], rejected: [],
};
export function availableActions(order: TransferOrder, admin: boolean) {
  if (!admin || !order.revision || !order.itemCount || order.itemCount !== order.items.length) return [];
  return actions[order.status].filter(action => order.actions.includes(action));
}

export function transferIssue(picked: string[], preview: TransferPreview, target: string) {
  if (!picked.length) return "请先选择设备";
  if (picked.length > 200) return "每次最多调拨 200 台，请减少所选设备";
  if (preview.batches.length > 50) return "每次最多申请 50 批，请减少来源仓";
  if (preview.count !== picked.length || !sameDevices(picked, preview.items.map(row => row.id))) return "设备预检结果不完整，请重新预检";
  const blocked = preview.items.filter(row => !row.eligible);
  if (blocked.length) return `有 ${blocked.length} 台不可调拨，请移除后重新核对`;
  const machines = new Map(preview.items.map(row => [row.id, row]));
  if (!sameDevices(picked, preview.batches.flatMap(batch => batch.inventoryIds))
    || new Set(preview.batches.map(batch => batch.sourceWarehouseId)).size !== preview.batches.length
    || preview.batches.some(batch => !batch.sourceWarehouseId || !batch.inventoryIds.length
      || batch.inventoryIds.some(id => !preview.revisions[id] || machines.get(id)?.revision !== preview.revisions[id]
        || machines.get(id)?.sourceWarehouseId !== batch.sourceWarehouseId))) {
    return "来源仓或设备版本有变，请重新预检";
  }
  if (!preview.targets.length) return "没有可用的调入仓，请调整来源仓或核查启用仓库";
  if (!preview.targets.some(warehouse => warehouse.id === target) || preview.batches.some(batch => batch.sourceWarehouseId === target)) {
    return "请选择与所有来源仓不同的调入仓";
  }
  return "";
}
