import { randomUUID } from "node:crypto";
import db from "@/lib/db";
import { documentNumber } from "@/lib/document-number";
import { conflict, date, describe, inputText, invalid, text, type Data } from "@/lib/trade";
import { blocked, stockById } from "@/modules/inventory/candidates";
import { closeRegistration } from "@/modules/inventory/outbound";
import type { RentalOrder } from "./read";
import { savePlan } from "./settlement";
import { amount, audit, currentOrder, list, required, safeAmount, syncDates, type Context } from "./support";
import { billing, duration } from "./terms";

function customer(body: Data, current?: RentalOrder) {
  const customerName = required(body.customerName ?? current?.customerName, "客户姓名", 150);
  const customerPhone = required(body.customerPhone ?? current?.customerPhone, "联系电话", 80);
  const customerAddress = required(body.customerAddress ?? current?.customerAddress, "客户地址", 500);
  const remark = inputText(body.remark ?? current?.remark, "订单备注");
  const handlerUserId = inputText(body.handlerUserId ?? current?.handlerUserId, "经手账号", 200) || null;
  const salespersonName = inputText(body.salespersonName ?? current?.salespersonName, "业务员", 80) || null;
  const sourceType = inputText(body.sourceType ?? current?.sourceType, "租赁来源", 20) || null;
  if ((!handlerUserId || !salespersonName) && (!current?.orderId || (current.handlerUserId && !handlerUserId) || (current.salespersonName && !salespersonName))) {
    invalid("请确认经手账号并填写业务员");
  }
  let handlerName = current?.handlerName || null;
  if (handlerUserId && handlerUserId !== current?.handlerUserId) {
    handlerName = db.prepare<[string], string>(`SELECT COALESCE(NULLIF(realName,''),username) FROM users WHERE id=? AND status='active'`)
      .pluck().get(handlerUserId) ?? null;
    if (!handlerName) invalid("经手账号不存在或已停用");
  }
  if (sourceType !== "online" && sourceType !== "offline" && (!current?.orderId || current.sourceType !== sourceType)) invalid("请选择线上或线下来源");
  const online = sourceType === "online";
  const platformName = online ? required(body.platformName ?? current?.platformName, "平台名称", 100) : null;
  const platformOrderNo = online ? required(body.platformOrderNo ?? current?.platformOrderNo, "平台订单号", 120) : null;
  return { customerName, customerPhone, customerAddress, handlerUserId, handlerName, salespersonName, sourceType, platformName, platformOrderNo, remark };
}

type NewOrder = ReturnType<typeof customer> & {
  rentalNo: string; rentalStartDate: string; rentalEndDate: string; rentalType: string; createdBy: string; createdAt: string;
};
function insertOrder(order: NewOrder, now: string) {
  const id = `rental_order_${randomUUID()}`;
  const data = { ...order, id, now };
  db.prepare<typeof data>(`INSERT INTO rental_orders(id,rentalNo,customerName,customerPhone,customerAddress,handlerUserId,
    handlerName,salespersonName,sourceType,platformName,platformOrderNo,remark,rentalStartDate,rentalEndDate,rentalType,createdBy,createdAt,updatedAt)
    VALUES (@id,@rentalNo,@customerName,@customerPhone,@customerAddress,@handlerUserId,@handlerName,@salespersonName,@sourceType,
    @platformName,@platformOrderNo,@remark,@rentalStartDate,@rentalEndDate,@rentalType,@createdBy,@createdAt,@now)`).run(data);
  return id;
}

export function editOrder(ctx: Context, current: RentalOrder, body: Data) {
  const values = customer(body, current);
  const changes = (Object.keys(values) as (keyof typeof values)[]).filter(key => current[key] !== values[key]);
  let id = current.orderId;
  if (id) {
    if (!changes.length) invalid("客户和订单资料没有变化");
    const data = { id, ...values, now: ctx.now };
    db.prepare<typeof data>(`UPDATE rental_orders SET customerName=@customerName,customerPhone=@customerPhone,customerAddress=@customerAddress,
      handlerUserId=@handlerUserId,handlerName=@handlerName,salespersonName=@salespersonName,sourceType=@sourceType,platformName=@platformName,
      platformOrderNo=@platformOrderNo,remark=@remark,updatedAt=@now WHERE id=@id`).run(data);
  } else {
    if (db.prepare("SELECT id FROM rental_orders WHERE rentalNo=?").get(current.rentalNo)) conflict("历史租赁单号与现有订单重复，请先核查");
    const original = current.machines[0];
    const head = db.prepare<[string], { createdAt: string; rentalType: string }>("SELECT createdAt,rentalType FROM rental_records WHERE id=?").get(original.id)!;
    id = insertOrder({ ...values, ...head, rentalNo: current.rentalNo, rentalStartDate: original.rentalStartDate,
      rentalEndDate: original.rentalEndDate, createdBy: current.createdBy }, ctx.now);
    db.prepare("UPDATE rental_records SET rentalOrderId=? WHERE id=?").run(id, original.id);
    db.prepare("UPDATE rental_renewals SET rentalOrderId=? WHERE rentalRecordId=? AND rentalOrderId IS NULL").run(id, original.id);
    db.prepare("UPDATE rental_events SET rentalOrderId=? WHERE rentalRecordId=? AND rentalOrderId IS NULL").run(id, original.id);
  }
  db.prepare(`UPDATE rental_records SET customerName=?,customerPhone=?,customerAddress=?,remark=CASE WHEN COALESCE(remark,'')=? THEN ? ELSE remark END,
    updatedAt=? WHERE rentalOrderId=? AND deleted=0`).run(values.customerName, values.customerPhone, values.customerAddress, current.remark, values.remark, ctx.now, id);
  const before = Object.fromEntries(changes.map(key => [key, current[key]]));
  const after = Object.fromEntries(changes.map(key => [key, values[key]]));
  for (const item of current.machines) audit(ctx, id, item.id, "order_info_changed", "更正客户与订单资料", before, after);
  return `order:${id}`;
}

function nextLineNumber(rentalNo: string) {
  const lines = db.prepare<[string], string>("SELECT rentalNo FROM rental_records WHERE rentalNo LIKE ?")
    .pluck().all(`${rentalNo}-%`);
  const used = new Set(lines);
  let line = 0;
  return () => {
    let number: string;
    do { number = `${rentalNo}-${String(++line).padStart(2, "0")}`; } while (used.has(number));
    return number;
  };
}

export function rent(ctx: Context, body: Data) {
  const order = body.rentalOrderId || body.orderKey ? currentOrder(body, ctx.today) : null;
  if (order && (!order.orderId || !order.activeCount)) conflict("只可向仍有在租设备的正式订单追加设备");
  const unit = billing(order ? order.rentalType : body.rentalType);
  if (!unit) invalid("请选择有效的计费方式");
  if (order && (body.rentalType !== undefined && billing(body.rentalType) !== unit ||
    order.machines.some(item => item.status === "renting" && item.rentalType !== unit))) conflict("追加设备须沿用本单的计费方式");
  const info = order || customer(body);
  const start = date(text(body.rentalStartDate), "起租日");
  const end = date(text(body.rentalEndDate), "到期日");
  const units = duration(start, end, unit);
  if (end <= start || unit !== "fixed" && !units) invalid("到期日须晚于起租日，并满足一个完整计费单位");
  const lines = list(body.items, 100, "租赁设备");
  const ids = lines.map(line => text(line.inventoryId));
  if (ids.includes("") || new Set(ids).size !== ids.length) invalid("设备缺失或重复");
  const available = stockById(ids, "rental");
  const prepared = lines.map((line, index) => {
    const item = available.get(ids[index]);
    if (!item) conflict(`第 ${index + 1} 台设备已不存在`);
    if (item.reason) conflict(`${item.sn} · ${blocked(item)}`);
    if (item.sn !== line.expectedSn || item.warehouseId !== line.expectedWarehouseId ||
      line.expectedConfig !== undefined && describe(item).config !== line.expectedConfig) conflict(`${item.sn} 的资料或仓库已变化，请重新选机`);
    const rate = amount(unit === "fixed" ? line.rentalTotalPrice : line.rentalUnitPrice, `${item.sn} 的租金`);
    if (!rate) invalid(`${item.sn} 的首期租金须大于零`);
    const deposit = amount(line.deposit ?? 0, `${item.sn} 的押金`);
    return { item, unitPrice: unit === "fixed" ? 0 : rate / 100, total: safeAmount(rate * (units || 1)), deposit: deposit / 100 };
  });
  const rentalNo = order?.rentalNo || documentNumber("租", ctx.today);
  const orderId = order?.orderId || insertOrder({ ...info, rentalNo, rentalStartDate: start, rentalEndDate: end,
    rentalType: unit, createdBy: ctx.actor, createdAt: ctx.now }, ctx.now);
  if (!order) savePlan(ctx, orderId, body);
  const lineNo = nextLineNumber(rentalNo);
  const insert = db.prepare(`INSERT INTO rental_records(id,rentalOrderId,rentalNo,inventoryId,sn,brand,model,config,purchasePrice,
    customerName,customerPhone,customerAddress,rentalStartDate,rentalEndDate,rentalType,rentalUnitPrice,rentalDuration,rentalTotalPrice,
    deposit,status,remark,createdBy,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'renting',?,?,?,?)`);
  const update = db.prepare(`UPDATE inventory SET status='renting',rentalRecordId=?,currentStatusRecordId=NULL,updatedAt=?
    WHERE id=? AND deleted=0 AND status=? AND rentalRecordId IS NULL AND warehouseId=? AND sn=?`);
  const move = db.prepare(`INSERT INTO inventory_movements(id,inventoryId,warehouseId,fromWarehouseId,movementType,referenceType,
    referenceId,actorId,note,statusFrom,statusTo,createdAt) VALUES (?,?,?,?,'rental_out','rental',?,?,?,?,'renting',?)`);
  const rentalIds: string[] = [];
  for (const { item, unitPrice, total, deposit } of prepared) {
    const id = `rental_${randomUUID()}`;
    const note = `${order ? "追加租赁" : "租赁出库"} · ${rentalNo}`;
    const { brand, model, sn, warehouseId, purchasePrice } = item;
    closeRegistration(item, { ...ctx, note, referenceType: "rental", referenceId: id, next: "renting" });
    insert.run(id, orderId, lineNo(), item.id, sn, brand, model, describe(item).config, purchasePrice, info.customerName,
      info.customerPhone, info.customerAddress, start, end, unit, unitPrice, units, total, deposit, info.remark, ctx.actor, ctx.now, ctx.now);
    if (update.run(id, ctx.now, item.id, item.status, warehouseId, sn).changes !== 1) conflict(`${sn} 的库存状态已变化`);
    move.run(randomUUID(), item.id, warehouseId, warehouseId, id, ctx.actor, note, item.status, ctx.now);
    audit(ctx, orderId, id, order ? "item_added" : "created", note, null, { start, end, unit, units, unitPrice, total, deposit });
    rentalIds.push(id);
  }
  if (order) syncDates(ctx, orderId);
  return { orderKey: `order:${orderId}`, rentalIds };
}
