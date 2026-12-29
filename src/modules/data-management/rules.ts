import { USER_ROLES } from "@/lib/auth";
import db from "@/lib/db";
import { conflict, invalid, object, parse, text } from "@/lib/trade";
import { userStatuses } from "@/modules/auth/grants";
import { CatalogError, normalizeManualModel, normalizeSupplier } from "@/modules/catalog/create";
import { assertCanDisable } from "@/modules/catalog/warehouses";
import { designFrom } from "@/modules/labels/templates";
import { references } from "./references";
import type { Resource, Row } from "./resources";
import { checkParents, checkUnique, duplicate } from "./values";

function account(data: Row, row: Row, before: Row | undefined, warnings: string[]) {
  if (before?.isSystemAccount) conflict("内置系统管理员受保护，请在个人账号中维护");
  if (!/^[\p{L}\p{N}_.-]{3,64}$/u.test(text(row.username))) invalid("请填写 3–64 位有效账号");
  if (text(row.realName).length > 80) invalid("姓名最多 80 个字符");
  if (!USER_ROLES.some(role => role === row.role)) invalid("账号角色无效");
  if (!userStatuses.some(status => status === row.status) && (before || row.status !== "deleted")) invalid("账号状态无效");
  if (!before) {
    data.status = "pending";
    data.isSystemAccount = 0;
    data.deletedAt = null;
    data.deletedBy = null;
    warnings.push("新账号须审核并重置密码后使用");
  }
  if (row.role === "viewer") {
    if (row.canEditInventory || row.canViewInventory === 0) warnings.push("普通用户的库存权限已调整为只读");
    data.canViewInventory = 1;
    data.canEditInventory = 0;
  } else if (row.canEditInventory) data.canViewInventory = 1;
  if (before?.role === "admin" && before.status === "active" && (row.role !== "admin" || row.status !== "active")) {
    const another = db.prepare("SELECT 1 FROM users WHERE role='admin' AND status='active' AND id<>?").get(before.id);
    if (!another) conflict("须保留至少一个有效管理员");
  }
}

function assignment(row: Row) {
  if (!db.prepare("SELECT 1 FROM users WHERE id=? AND role='warehouse_manager' AND status<>'deleted'").get(row.userId)) {
    invalid("仓库权限只能分配给分仓管");
  }
  if (!db.prepare("SELECT 1 FROM warehouses WHERE id=? AND status='active'").get(row.warehouseId)) invalid("请选择启用仓库");
  if (db.prepare("SELECT 1 FROM user_warehouses WHERE userId=? AND warehouseId=? AND id<>?").get(row.userId, row.warehouseId, row.id)) {
    duplicate("此账号已分配该仓库");
  }
}

function warehouse(data: Row, row: Row, before?: Row) {
  if (text(row.name).length > 80) invalid("仓库名称最多 80 个字符");
  if (!["active", "disabled", "inactive"].includes(text(row.status))) invalid("仓库状态无效");
  if (before?.isDefault && (row.status !== "active" || row.name !== before.name)) conflict("默认总仓的名称固定且须启用");
  if (!before && row.isDefault && db.prepare("SELECT 1 FROM warehouses WHERE isDefault=1").get()) conflict("已存在默认总仓");
  if (before && row.status !== "active" && before.status === "active") {
    assertCanDisable(text(row.id));
    if (db.prepare(`SELECT 1 FROM user_warehouses a JOIN users u ON u.id=a.userId
      WHERE a.warehouseId=? AND u.role='warehouse_manager' AND u.status='active' AND NOT EXISTS (
        SELECT 1 FROM user_warehouses b JOIN warehouses w ON b.warehouseId=w.id
        WHERE b.userId=a.userId AND b.warehouseId<>a.warehouseId AND w.status='active')`).get(row.id)) {
      conflict("此仓库是启用分仓管的唯一有效仓库，请先调整仓库权限");
    }
  }
  data.warehouseName = row.name;
  data.warehouseCode = row.code;
}

function model(resource: Resource, data: Row, row: Row, before?: Row) {
  if (row.deleted) return;
  const fields = ["productType", "brand", "model", "year"];
  const changed = !before || fields.some(key => row[key] !== before[key]);
  if (changed && before && references(resource, before).length) conflict("该型号已有业务引用，不能修改型号身份");
  if (resource.key === "manual_skus") {
    const options = Object.fromEntries(Object.keys(row).filter(key => key.endsWith("Options")).map(key => [key, parse(row[key])]));
    const normalized = normalizeManualModel({ ...row, ...options }, text(row.id));
    for (const [key, value] of Object.entries(normalized)) {
      if (Array.isArray(value)) data[key] = JSON.stringify(value);
      else if (changed) data[key] = value;
    }
  } else {
    if (changed && !["笔记本电脑", "平板电脑", "手机", "显卡"].includes(text(row.productType))) invalid("请选择有效的产品类型");
    if (row.year != null && (Number(row.year) < 1900 || Number(row.year) > 2100)) invalid("年份须为 1900 至 2100");
    if (Number(row.priceMin) < 0 || Number(row.priceMax) < 0 || row.priceMax != null && Number(row.priceMin) > Number(row.priceMax)) invalid("请核对参考价格范围");
    if (changed && db.prepare(`SELECT 1 FROM skus WHERE productType=? AND trim(brand)=? COLLATE NOCASE
      AND trim(model)=? COLLATE NOCASE AND COALESCE(year,0)=? AND deleted=0 AND id<>?`)
      .get(row.productType, row.brand, row.model, row.year || 0, row.id)) duplicate("内置型号已存在");
  }
}

function template(row: Row, before: Row | undefined, importing: boolean, warnings: string[]) {
  const settings = parse(row.fields);
  if (!Array.isArray(settings) && !object(settings)) invalid("标签字段须为有效 JSON");
  const config = object(settings) ? settings : { fields: settings };
  if (!designFrom({ ...row, ...config, width: row.width, height: row.height, orientation: row.orientation })) {
    if (!importing || before || row.isDefault) invalid("请核对标签尺寸、方向和字段设置");
    warnings.push("历史模板仅保留原始记录，打印前请在标签设计中调整");
  }
  if (before?.isDefault && !row.isDefault) conflict("请先在标签设计中选定其他默认模板");
}

function machine(resource: Resource, row: Row) {
  const inventory = resource.key === "inventory";
  const purchase = db.prepare<[string], Row>("SELECT isInbounded,deleted FROM purchase_orders WHERE id=?").get(text(row.purchaseOrderId));
  if (!purchase) invalid("purchaseOrderId 对应的采购单不存在");
  const sn = text(row.sn);
  if (!sn || (inventory || purchase.isInbounded) && /^__draft_/i.test(sn)) invalid("入库设备须有完整 SN");
  if (!row.brand || !row.model || !row.productType) invalid("设备缺少产品类型、品牌或型号");
  if (row.skuId && row.manualSkuId) invalid("内置型号和手工型号只能选一项");
  if (row.productType === "手机") {
    if (!row.storage || !row.color) invalid("手机须填写容量和颜色");
  } else if (row.productType === "显卡") {
    if (!row.gpu) invalid("显卡须填写 GPU");
  } else if (!row.cpu || !row.ram) invalid("电脑设备须填写处理器和内存");
  if (Number(row.purchasePrice) < 0 || purchase.isInbounded && row.productType !== "显卡" && !row.purchasePrice) invalid("请核对采购价，非显卡设备入库时须大于零");
  if (inventory) {
    const source = db.prepare("SELECT 1 FROM purchase_items WHERE id=? AND purchaseOrderId=? AND deleted=0").get(row.purchaseItemId, row.purchaseOrderId);
    if (!source || !purchase.isInbounded || purchase.deleted) invalid("库存机器与已入库采购单明细不匹配");
  }
  if ((inventory || !purchase.isInbounded) && !purchase.deleted && !/^__draft_/i.test(sn)) {
    if (db.prepare(`SELECT 1 FROM purchase_items i JOIN purchase_orders p ON p.id=i.purchaseOrderId
      WHERE p.isInbounded=0 AND p.deleted=0 AND i.deleted=0 AND trim(i.sn)=? COLLATE NOCASE`).get(sn)) duplicate("SN 已在有效采购草稿中使用");
    if (!inventory && db.prepare("SELECT 1 FROM inventory WHERE trim(sn)=? COLLATE NOCASE AND deleted=0").get(sn)) duplicate("SN 已在库存档案中使用");
  }
  if (!row.itemNumber) return;
  const line = inventory ? row.purchaseItemId : row.id;
  if (db.prepare("SELECT 1 FROM purchase_items WHERE trim(itemNumber)=? COLLATE NOCASE AND id<>?").get(row.itemNumber, line) ||
      db.prepare("SELECT 1 FROM inventory WHERE trim(itemNumber)=? COLLATE NOCASE AND purchaseItemId<>? AND deleted=0").get(row.itemNumber, line)) {
    duplicate("设备编号已在其他采购明细或库存中使用");
  }
}

export function applyRules(resource: Resource, data: Row, before: Row | undefined, importing: boolean, warnings: string[]) {
  const row = { ...before, ...data };
  checkParents(resource, data);
  checkUnique(resource, row);
  try {
    switch (resource.key) {
      case "users": return account(data, row, before, warnings);
      case "user_warehouses": return assignment(row);
      case "warehouses": return warehouse(data, row, before);
      case "skus": case "manual_skus": return model(resource, data, row, before);
      case "label_templates": return template(row, before, importing, warnings);
      case "suppliers": {
        if (!["active", "inactive"].includes(text(row.status))) invalid("请核对供应商状态");
        const supplier = normalizeSupplier({ name: row.supplierName, contact: row.contactPerson, phone: row.contactPhone, address: row.address, remark: row.remark }, text(row.id));
        data.supplierName = supplier.name;
        return;
      }
      case "sales_channels":
        if (!["active", "inactive"].includes(text(row.status))) invalid("请核对渠道状态");
        return;
      case "inventory_status_definitions":
        if (!/^#[\da-f]{6}$/i.test(text(row.color)) || text(row.name).length > 30) invalid("请核对状态名称与颜色");
        return;
      case "inventory": case "purchase_items":
        if (!before && !row.deleted) machine(resource, row);
        return;
      case "rental_settlement_entries":
        if (row.reversesEntryId && !db.prepare(`SELECT 1 FROM rental_settlement_entries WHERE id=? AND rentalOrderId=?
          AND kind NOT IN ('terms','reversal')`).get(row.reversesEntryId, row.rentalOrderId)) invalid("冲正须关联同一订单的有效原流水");
        return;
      case "transfers":
        if (row.sourceWarehouseId === row.targetWarehouseId) invalid("调出与接收仓库不能相同");
        return;
    }
  } catch (error) {
    if (!(error instanceof CatalogError)) throw error;
    if (error.status === 409) duplicate(error.message);
    invalid(error.message);
  }
}
