import { randomUUID } from "node:crypto";
import type { SessionUser } from "@/lib/auth";
import db from "@/lib/db";
import { commit, conflict, invalid, keyed, machineIds, note, object, text, type Payload } from "./action-support";
import type { BlockedMachine, StatusPreview, StatusReceipt } from "./action-types";
import { blockedReason, canUndo, closeRecord, describeStatus, inspect, statusEvent, type Inspection, type StatusRecord } from "./inspection";
import { definitions } from "./status-definitions";

function operation(value: unknown) {
  if (value === "apply" || value === "register" || value === "transition" || value === "undo") return value;
  invalid("请选择有效的库存状态操作", "action");
}

function resolve(serials: unknown, blocked: BlockedMachine[]) {
  if (!Array.isArray(serials) || !serials.length || serials.length > 100) invalid("一次可查询 1 至 100 个 SN 或编号");
  const lookup = db.prepare<{ serial: string }, { id: string }>(`
    SELECT id FROM inventory WHERE deleted=0 AND (lower(trim(sn))=lower(@serial) OR lower(trim(itemNumber))=lower(@serial))
    ORDER BY lower(trim(sn))=lower(@serial) DESC LIMIT 1
  `);
  const ids = new Set<string>();
  for (const raw of serials) {
    const serial = text(raw);
    const row = serial && serial.length <= 200 && lookup.get({ serial });
    if (row) ids.add(row.id);
    else blocked.push({ id: serial, sn: serial, reason: "未找到此 SN 或编号" });
  }
  return [...ids];
}

function evaluate(user: SessionUser, body: Payload, preview: boolean) {
  const action = operation(preview ? body.operation ?? "apply" : body.action);
  const blocked: BlockedMachine[] = [];
  const eligible: Inspection[] = [];
  const ids = body.action === "resolve" ? resolve(body.serials, blocked) : machineIds(body.inventoryIds, 100);
  const machines = inspect(user, ids);
  for (const id of ids) {
    const entry = machines.get(id);
    if (!entry || !entry.row.warehouseActive) {
      blocked.push({ id, reason: "设备不存在或无权访问管理仓" });
      continue;
    }
    const { current, row } = entry;
    let reason = blockedReason(entry);
    if (!reason && action === "register" && current) reason = "该设备已有自定义状态，请转状态";
    if (!reason && (action === "transition" || body.targetType === "warehouse") && !current) reason = "当前设备没有可结束的状态";
    if (!reason && (!preview || body.revisions !== undefined) && keyed(body.revisions, id) !== entry.revision) reason = "设备资料已变化，请重新核对";
    if (!reason && (!preview || body.expectedRecordIds !== undefined) && keyed(body.expectedRecordIds, id) !== row.currentStatusRecordId) {
      reason = "当前状态已变化，请重新核对";
    }
    if (!reason && action === "undo" && (!canUndo(entry, user.id) || (!preview && keyed(body.movementIds, id) !== entry.latest?.id))) {
      reason = "只能撤销本人在原仓的最后一次状态操作";
    }
    if (reason) blocked.push({ id, sn: row.sn, reason });
    else eligible.push(entry);
  }
  return { ids, eligible, blocked, action };
}

function readForm(user: SessionUser, body: Payload, entries: Inspection[]) {
  const result = note(body.resultNote, "原状态处理结果");
  if (entries.some(entry => entry.current) && !result) invalid("请填写原状态处理结果", "resultNote");
  if (body.targetType === "warehouse") {
    if (body.confirmedReturned !== true) invalid("请确认所有设备已回到各自管理仓", "confirmedReturned");
    return { target: "warehouse", result } as const;
  }
  if (body.targetType !== "custom") invalid("请选择目标状态", "targetType");
  const definition = definitions(user, true).find(row => row.id === text(body.definitionId));
  const expected = body.expectedDefinition;
  if (!definition || !object(expected) || expected.id !== definition.id || expected.revision !== definition.revision) {
    conflict("目标状态已修改或停用，请重新选择并核对资格", [], true);
  }
  const locationType = body.locationType;
  if (locationType !== "warehouse" && locationType !== "external") invalid("请选择实际位置", "locationType");
  const location = note(body.location, "实际地点");
  const person = note(body.responsiblePerson, "保管方");
  if (locationType === "external" && !location) invalid("请填写外部存放地点", "location");
  if (locationType === "external" && !person) invalid("请填写外部保管方", "responsiblePerson");
  const expectedReturnDate = text(body.expectedReturnDate) || null;
  if (expectedReturnDate) {
    const date = new Date(`${expectedReturnDate}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expectedReturnDate) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== expectedReturnDate) {
      invalid("预计归还日无效", "expectedReturnDate");
    }
  }
  const flags = ["sales", "rentals", "transfers", "supplierReturns"].map(key => {
    const enabled = keyed(body.businessCapabilities, key);
    if (typeof enabled !== "boolean") invalid("请确认销售、出租、调拨和退供四项资格", "businessCapabilities");
    return Number(enabled);
  });
  return {
    target: "custom", result, definition, location, locationType, person: person || user.realName || user.username,
    expectedReturnDate, flags, remark: note(body.remark, "备注") || null, reason: note(body.reason, "登记原因"),
  } as const;
}

function setRecord({ row }: Inspection, recordId: string | null, now: string) {
  const updated = db.prepare(`UPDATE inventory SET status=?,currentStatusRecordId=?,updatedAt=?
    WHERE id=? AND status=? AND currentStatusRecordId IS ? AND warehouseId=? AND deleted=0`)
    .run(recordId ? "custom" : "in_stock", recordId, now, row.id, row.status, row.currentStatusRecordId, row.warehouseId);
  if (updated.changes !== 1) conflict("设备状态已变化，请重新预检");
}

function apply(entry: Inspection, form: ReturnType<typeof readForm>, actor: string, now: string) {
  const { current, row } = entry;
  if (form.target === "warehouse") {
    if (!current) conflict("设备没有可结束的状态");
    closeRecord(current, actor, now, form.result, "inventory_status", current.id);
    setRecord(entry, null, now);
    statusEvent(entry, actor, now, {
      type: "custom_status_end", referenceType: "inventory_status", referenceId: current.id,
      note: form.result, next: "in_stock", snapshot: { statusRecord: current },
    });
    return;
  }
  const id = randomUUID();
  if (current) closeRecord(current, actor, now, form.result, "inventory_status_transition", id);
  const snapshot = JSON.stringify({ ...form.definition, locationConfirmed: true });
  db.prepare(`INSERT INTO inventory_status_records(id,inventoryId,definitionId,definitionSnapshot,reason,location,
    responsiblePerson,expectedReturnDate,remark,warehouseId,createdBy,createdAt,locationType,allowSales,
    allowRentals,allowTransfers,allowSupplierReturns) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(id, row.id, form.definition.id, snapshot, form.reason, form.location, form.person, form.expectedReturnDate,
      form.remark, row.warehouseId, actor, now, form.locationType, ...form.flags);
  setRecord(entry, id, now);
  const nextStatus = db.prepare("SELECT * FROM inventory_status_records WHERE id=?").get(id);
  statusEvent(entry, actor, now, {
    type: current ? "custom_status_transition" : "custom_status_start",
    referenceType: current ? "inventory_status_transition" : "inventory_status", referenceId: id, next: "custom",
    note: current ? `${current.name} → ${form.definition.name}：${form.result}` : [form.definition.name, form.reason].filter(Boolean).join(" · "),
    snapshot: current ? { previousStatus: current, nextStatus } : { statusRecord: nextStatus },
  });
}

function undo(entry: Inspection, result: string, actor: string, now: string) {
  const { current, latest, row } = entry;
  if (!latest) conflict("找不到原状态操作记录");
  let previous: StatusRecord | undefined;
  if (latest.movementType !== "custom_status_start") {
    const records = db.prepare<string[], StatusRecord>(`SELECT * FROM inventory_status_records
      WHERE inventoryId=? AND warehouseId=? AND closedBy=? AND closedAt IS NOT NULL
        AND closingReferenceType=? AND closingReferenceId=? LIMIT 2`)
      .all(row.id, row.warehouseId, actor, latest.referenceType, latest.referenceId);
    if (records.length !== 1 || (!current && records[0].id !== latest.referenceId)) conflict("原状态记录已变化，无法直接撤销");
    previous = records[0];
  }
  const id = randomUUID();
  if (current) closeRecord(current, actor, now, result, "inventory_status_undo", id);
  if (previous) {
    const reopened = db.prepare(`UPDATE inventory_status_records SET closedBy=NULL,closedAt=NULL,resultNote=NULL,
      closingReferenceType=NULL,closingReferenceId=NULL WHERE id=? AND inventoryId=? AND closedAt IS NOT NULL`)
      .run(previous.id, row.id);
    if (reopened.changes !== 1) conflict("原状态记录已变化，请重新核对");
  }
  setRecord(entry, previous?.id ?? null, now);
  statusEvent(entry, actor, now, {
    id, type: "custom_status_undo", referenceType: "inventory_status_undo", referenceId: latest.id,
    next: previous ? "custom" : "in_stock", note: result, snapshot: { previousStatus: current, restoredRecord: previous },
  });
}

export function handleStatus(user: SessionUser, body: Payload): StatusPreview | StatusReceipt {
  if (body.action === "preview" || body.action === "resolve") {
    return db.transaction(() => {
      const { eligible, blocked } = evaluate(user, body, true);
      return { eligible: eligible.map(entry => describeStatus(entry, user.id)), blocked, definitions: definitions(user, true) };
    })();
  }
  const action = operation(body.action);
  return commit(user, "admin", `inventory-status:${action}`, body, () => {
    const { ids, eligible, blocked } = evaluate(user, body, false);
    if (blocked.length) conflict("设备状态或业务占用已变化，请重新核对", blocked);
    const now = new Date().toISOString();
    if (action === "undo") {
      const result = note(body.resultNote, "撤销原因");
      if (!result) invalid("请填写撤销原因", "resultNote");
      for (const entry of eligible) undo(entry, result, user.id, now);
    } else {
      const form = readForm(user, body, eligible);
      for (const entry of eligible) apply(entry, form, user.id, now);
    }
    const updated = inspect(user, ids);
    const items = ids.map(id => {
      const entry = updated.get(id);
      if (!entry || !entry.latest || blockedReason(entry)) conflict("库存状态未能完整更新");
      return describeStatus(entry, user.id);
    });
    return {
      inventoryIds: ids, count: ids.length, items,
      movementIds: Object.fromEntries(ids.map(id => [id, updated.get(id)!.latest!.id])),
      revisions: Object.fromEntries(items.map(item => [item.id, item.revision])),
      expectedRecordIds: Object.fromEntries(items.map(item => [item.id, item.currentStatusRecordId])),
    };
  });
}
