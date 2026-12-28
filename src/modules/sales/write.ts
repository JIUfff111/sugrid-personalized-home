import { randomUUID } from "node:crypto";
import db from "@/lib/db";
import { newVersion } from "./channels";
import { conflict, date, invalid, mutate, object, sum, text, timestamp } from "@/lib/trade";
import { blocked, stockById, type Stock } from "@/modules/inventory/candidates";
import type { SaleReceipt, SalesMachine } from "./types";

function nextRecordNo(day: string) {
  const prefix = `XS${day.replaceAll("-", "")}`;
  const sequence = db.prepare<[string, string], number>(`SELECT COALESCE(MAX(CAST(substr(recordNo, length(?) + 1) AS INTEGER)),0)+1
    FROM sales_records WHERE recordNo GLOB ? || '[0-9]*'`).pluck().get(prefix, prefix)!;
  return prefix + String(sequence).padStart(3, "0");
}

function changeHardware(row: Stock, request: unknown, details: { inventoryId: string; itemIndex: number }): SalesMachine["assetChange"] {
  if (request == null) return;
  if (!object(request) || Object.keys(request).some(key => key !== "ram" && key !== "storage")) {
    invalid("出库前只能变更内存和硬盘", details);
  }
  const before = { ram: row.ram, storage: row.storage };
  const after = { ...before };
  for (const key of ["ram", "storage"] as const) {
    if (request[key] === undefined) continue;
    const value = text(request[key]);
    if (!value || value.length > 64 || /[\p{Cc}]/u.test(value)) invalid("内存和硬盘配置须为 1 至 64 个可见字符", details);
    after[key] = value;
  }
  if (before.ram === after.ram && before.storage === after.storage) invalid("资产变更没有实际修改", details);
  return { before, after };
}

function resolveLines(input: unknown, saleChannelId: string) {
  if (!Array.isArray(input) || !input.length) invalid("请至少选择一台设备");
  const ids = input.map((line, itemIndex) => {
    if (!object(line) || !text(line.inventoryId)) invalid("请补齐设备信息", { itemIndex });
    return text(line.inventoryId);
  });
  const seen = new Set<string>();
  const stock = stockById(ids);
  return ids.map((inventoryId, itemIndex) => {
    const details = { inventoryId, itemIndex };
    if (seen.has(inventoryId)) invalid("同一设备不能重复出库", details);
    seen.add(inventoryId);
    const line = input[itemIndex];
    const row = stock.get(inventoryId);
    if (!row) conflict(`第 ${itemIndex + 1} 台设备已不存在`, details);
    if (row.reason) conflict(`${row.sn} ${blocked(row)}`, details);
    if (row.sn !== line.expectedSn || row.warehouseId !== line.expectedWarehouseId || row.purchasePrice !== line.expectedPurchasePrice
      || row.ram !== line.expectedRam || row.storage !== line.expectedStorage) {
      conflict(`${row.sn} 的序列号、归属仓、成本或配置已变化，请重新核对`, details);
    }
    const sellingPrice: unknown = line.sellingPrice;
    if (typeof sellingPrice !== "number" || !Number.isFinite(sellingPrice) || sellingPrice < 0 || sellingPrice > Number.MAX_SAFE_INTEGER / 100
      || Math.round(sellingPrice * 100) / 100 !== sellingPrice) {
      invalid(`第 ${itemIndex + 1} 台设备需填写非负售价，最多两位小数`, details);
    }
    const assetChange = changeHardware(row, line.assetChange, details);
    const { sn, itemNumber, warehouseId, warehouseName, productType, brand, model, year, cpu, gpu, screen, touchScreen, color } = row;
    const purchasePrice = Math.round(row.purchasePrice * 100) / 100;
    const snapshot = {
      inventoryId, sn, itemNumber, warehouseId, warehouseName, productType, brand, model, year, cpu, gpu, screen, touchScreen, color,
      ram: assetChange?.after.ram ?? row.ram, storage: assetChange?.after.storage ?? row.storage, assetChange,
      saleChannelId, sourcePurchasePrice: row.purchasePrice, purchasePrice, sellingPrice, profit: sum(sellingPrice, -purchasePrice), remark: text(line.remark),
    };
    return { row, snapshot };
  });
}

function closeRegistration(row: Stock, actor: string, id: string, now: string) {
  if (!row.currentStatusRecordId) return;
  const original = db.prepare(`SELECT * FROM inventory_status_records WHERE id=? AND inventoryId=? AND closedAt IS NULL`)
    .get(row.currentStatusRecordId, row.id);
  if (!original) conflict(`${row.sn} 的状态登记已变化`);
  const updated = db.prepare(`UPDATE inventory_status_records SET closedAt=?,closedBy=?,resultNote='销售出库',
    closingReferenceType='sales_record',closingReferenceId=? WHERE id=? AND inventoryId=? AND closedAt IS NULL`)
    .run(now, actor, id, row.currentStatusRecordId, row.id);
  if (updated.changes !== 1) conflict(`${row.sn} 的状态登记已结束`);
  db.prepare(`INSERT INTO inventory_movements(id,inventoryId,warehouseId,movementType,referenceType,referenceId,actorId,
    note,statusFrom,statusTo,snapshot,createdAt) VALUES(?,?,?,'custom_status_end','sales_record',?,?,'销售出库','custom','sold',?,?)`)
    .run(`movement_${randomUUID()}`, row.id, row.warehouseId, id, actor,
      JSON.stringify({ sn: row.sn, warehouseId: row.warehouseId, status: "sold", statusRecord: original }), now);
}

export function createSale(actor: string, input: unknown): SaleReceipt {
  return mutate(actor, "sales:create", input, body => {
    const saleOrderNo = text(body.saleOrderNo);
    const channelId = text(body.saleChannelId);
    const saleDate = date(text(body.saleDate));
    const trackingNo = text(body.trackingNo);
    if (!saleOrderNo) invalid("请输入销售订单号");
    if (trackingNo.length > 100) invalid("快递单号不能超过 100 个字符");
    if (!channelId) invalid("请选择销售渠道");
    const channel = db.prepare<[string], string>("SELECT channelName FROM sales_channels WHERE id=? AND deleted=0 AND status='active'")
      .pluck().get(channelId);
    if (!channel) conflict("渠道已停用或删除，请重新选择", { kind: "channel_changed" });
    if (body.expectedChannelName !== undefined && body.expectedChannelName !== channel) {
      conflict("销售渠道已更名，请重新核对", { kind: "channel_changed" });
    }
    const lines = resolveLines(body.items, channelId);
    const items = lines.map(line => line.snapshot);
    const now = timestamp();
    const id = `sale_${randomUUID()}`;
    const recordNo = nextRecordNo(saleDate);
    const totalAmount = items.reduce((value, item) => sum(value, item.sellingPrice), 0);
    const totalCost = items.reduce((value, item) => sum(value, item.purchasePrice), 0);
    const totalProfit = items.reduce((value, item) => sum(value, item.profit), 0);
    if (totalAmount > Number.MAX_SAFE_INTEGER / 100 || totalCost > Number.MAX_SAFE_INTEGER / 100) invalid("金额超出有效范围");
    db.prepare(`INSERT INTO sales_records(id,recordNo,saleChannel,saleOrderNo,saleDate,trackingNo,items,totalQuantity,totalCost,
      totalAmount,totalProfit,remark,createdBy,createdAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(id, recordNo, channel, saleOrderNo, saleDate, trackingNo, JSON.stringify(items), items.length, totalCost, totalAmount,
        totalProfit, text(body.remark), actor, now);
    const detail = db.prepare(`INSERT INTO sales_record_items(id,salesRecordId,saleRecordId,inventoryId,sn,warehouseId,snapshot,
      purchasePrice,sellingPrice,profit,remark,createdAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
    const update = db.prepare(`UPDATE inventory SET status='sold',currentStatusRecordId=NULL,ram=?,storage=?,sellingPrice=?,
      soldDate=?,saleChannel=?,saleOrderNo=?,profit=?,updatedAt=? WHERE id=? AND status=? AND deleted=0
      AND currentStatusRecordId IS ? AND ram=? AND storage=? AND purchasePrice=? AND warehouseId=? AND sn=?`);
    const asset = db.prepare(`INSERT INTO inventory_movements(id,inventoryId,warehouseId,movementType,referenceType,
      referenceId,actorId,note,statusFrom,statusTo,snapshot,createdAt) VALUES (?,?,?,'asset_change','sales_record',?,?,?,?,?,?,?)`);
    const movement = db.prepare(`INSERT INTO inventory_movements(id,inventoryId,warehouseId,fromWarehouseId,movementType,
      referenceType,referenceId,actorId,note,statusFrom,statusTo,createdAt) VALUES (?,?,?,?,'sale','sales_record',?,?,?,?,'sold',?)`);
    for (const [itemIndex, { row, snapshot }] of lines.entries()) {
      closeRegistration(row, actor, id, now);
      if (snapshot.assetChange) {
        const { before, after } = snapshot.assetChange;
        const changes = [before.ram !== after.ram && `内存 ${before.ram} → ${after.ram}`,
          before.storage !== after.storage && `硬盘 ${before.storage} → ${after.storage}`].filter(Boolean);
        asset.run(`movement_${randomUUID()}`, row.id, row.warehouseId, id, actor, changes.join("，"), row.status, row.status,
          JSON.stringify(snapshot.assetChange), now);
      }
      const result = update.run(snapshot.ram, snapshot.storage, snapshot.sellingPrice, saleDate, channel, saleOrderNo, snapshot.profit,
        now, row.id, row.status, row.currentStatusRecordId, row.ram, row.storage, row.purchasePrice, row.warehouseId, row.sn);
      if (result.changes !== 1) conflict(`${row.sn} 设备已变化，请重新核对`, { itemIndex, inventoryId: row.id });
      detail.run(`sale_item_${randomUUID()}`, id, id, row.id, row.sn, row.warehouseId, JSON.stringify(snapshot),
        snapshot.purchasePrice, snapshot.sellingPrice, snapshot.profit, snapshot.remark, now);
      movement.run(`movement_${randomUUID()}`, row.id, row.warehouseId, row.warehouseId, id, actor, saleOrderNo, row.status, now);
    }
    db.prepare(`UPDATE sales_channels SET usageCount=usageCount+?,updatedAt=${newVersion} WHERE id=?`).run(items.length, channelId);
    return { id, recordNo, saleOrderNo, saleChannel: channel, status: "completed", totalQuantity: items.length, totalCost, totalAmount, totalProfit };
  });
}
