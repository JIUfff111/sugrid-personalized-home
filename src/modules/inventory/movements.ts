import { assertWarehouseAccess, AuthError, type SessionUser } from "@/lib/auth";
import { csvText } from "@/lib/csv";
import db from "@/lib/db";
import { inventoryBrand } from "@/modules/catalog/brand";
import { conflict, date, inputText, invalid, pageOf } from "@/lib/trade";
import { managerMovementScope, movementLabel, timelineMovements, timelineOrder } from "./events";

type Movement = {
  id: string; inventoryId: string; movementType: string; time: string; sn: string; code: string; brand: string; model: string;
  referenceType: string; referenceId: string; referenceNo: string; actor: string; note: string;
  origin: string; target: string; warehouse: string; accessible: number;
};

const referenceNo = "COALESCE(p.purchaseNo,s.recordNo,t.transferNo,r.returnNo,a.afterSaleNo,o.rentalNo,l.rentalNo,'')";
const serial = "COALESCE(NULLIF(m.sn,''), i.sn, '')";
const brand = `CASE WHEN i.id IS NULL THEN '' ELSE ${inventoryBrand} END`;
const actorName = "COALESCE(NULLIF(u.realName,''),u.username,'')";
const source = `FROM ${timelineMovements} m LEFT JOIN inventory i ON i.id=m.inventoryId
  LEFT JOIN users u ON u.id=m.actorId
  LEFT JOIN purchase_orders p ON m.referenceType='purchase_order' AND p.id=m.referenceId
  LEFT JOIN sales_records s ON m.referenceType='sales_record' AND s.id=m.referenceId
  LEFT JOIN return_orders r ON m.referenceType='return_order' AND r.id=m.referenceId
  LEFT JOIN transfers t ON m.referenceType='transfer' AND t.id=m.referenceId
  LEFT JOIN after_sale_records a ON m.referenceType='after_sale' AND a.id=m.referenceId
  LEFT JOIN rental_records l ON m.referenceType='rental' AND l.id=m.referenceId
  LEFT JOIN rental_orders o ON o.id=l.rentalOrderId`;

function filters(user: SessionUser, params: URLSearchParams) {
  const read = (name: string) => inputText(params.get(name), "流转条件", 200);
  const id = read("inventoryId");
  const warehouse = read("warehouseId");
  const csv = read("format") === "csv";
  const viewer = user.role === "viewer";
  if (viewer && (!id || csv)) throw new AuthError("FORBIDDEN", "只读账号只可查看单台设备履历");
  const conditions: string[] = [];
  const values: string[] = [];
  function add(sql: string, ...args: string[]) {
    conditions.push(sql);
    values.push(...args);
  }
  if (id) add("m.inventoryId=?", id);
  if (viewer) add("i.deleted=0");
  if (user.role === "warehouse_manager") add(managerMovementScope, user.id);
  if (warehouse) {
    assertWarehouseAccess(user, warehouse);
    add("? IN (m.warehouseId, m.fromWarehouseId, m.toWarehouseId)", warehouse);
  }
  const where = () => conditions.length ? "WHERE " + conditions.join(" AND ") : "";
  const scope = { sql: where(), params: [...values] };
  const from = read("dateFrom"), to = read("dateTo");
  if (from) add("date(m.eventTime)>=?", date(from,"流转开始日期"));
  if (to) add("date(m.eventTime)<=?", date(to,"流转结束日期"));
  if (from && to && from > to) invalid("流转开始日期不能晚于结束日期");
  const kind = read("movementType"), actor = read("actor"), actorId = read("actorId");
  if (kind) add("m.movementType=?", kind);
  if (actorId) add("m.actorId=?", actorId);
  else if (actor) add("instr(lower(concat_ws(' ', u.realName, u.username)), lower(?))>0", actor);
  const codes = params.getAll("sn").map(value => inputText(value, "设备编号或序列号", 200).toLowerCase()).filter(Boolean);
  if (codes.length > 100) invalid("每次最多查询 100 个序列号或编号");
  if (codes.length) {
    const items = JSON.stringify([...new Set(codes)]);
    const suffix = codes.length === 1 && codes[0].length >= 4 && read("searchMode") !== "exact";
    add(`(lower(${serial}) IN (SELECT value FROM json_each(?)) OR lower(i.itemNumber) IN (SELECT value FROM json_each(?))
      ${suffix ? `OR substr(lower(${serial}),-length(?))=?` : ""})`, items, items, ...suffix ? [codes[0],codes[0]] : []);
  } else if (read("search")) {
    add(`instr(lower(concat_ws(' ',${serial},i.sn,i.itemNumber,${brand},i.model,${referenceNo},p.supplierOrderNo,s.saleOrderNo,l.rentalNo)),lower(?))>0`, read("search"));
  }
  return { scope, values, where: where(), csv, viewer };
}

function report(user: SessionUser, params: URLSearchParams) {
  const { scope, values, where, csv, viewer } = filters(user, params);
  const counts = db.prepare<string[], { total: number; machines: number }>(`SELECT COUNT(*) AS total,
    COUNT(DISTINCT m.inventoryId) AS machines ${source} ${where}`).get(...values)!;
  const pagination = pageOf(counts.total, params);
  const { page, pageSize } = pagination;
  if (csv && params.has("expectedTotal") && Number(params.get("expectedTotal")) !== counts.total) conflict("流转数量已变化，请刷新后再导出");
  const manager = user.role === "warehouse_manager";
  const access = manager ? `AND EXISTS (SELECT 1 FROM user_warehouses uw JOIN warehouses active ON active.id=uw.warehouseId
    WHERE uw.userId=? AND uw.warehouseId=i.warehouseId AND active.status='active')` : "";
  const records = db.prepare<(string | number)[], Movement>(`SELECT m.id,m.inventoryId,m.movementType,m.eventTime AS time,
      ${serial} AS sn,COALESCE(i.itemNumber,'') AS code,${brand} AS brand,COALESCE(i.model,'') AS model,
      COALESCE(m.referenceType,'') AS referenceType,COALESCE(m.referenceId,'') AS referenceId,${referenceNo} AS referenceNo,
      ${actorName} AS actor,${viewer ? "''" : "COALESCE(m.note,'')"} AS note,
      COALESCE(w.name,w.warehouseName,'') AS warehouse,COALESCE(f.name,f.warehouseName,'') AS origin,
      COALESCE(d.name,d.warehouseName,'') AS target,i.deleted=0 ${access} AS accessible
    ${source} LEFT JOIN warehouses w ON w.id=m.warehouseId LEFT JOIN warehouses f ON f.id=m.fromWarehouseId
    LEFT JOIN warehouses d ON d.id=m.toWarehouseId ${where} ORDER BY ${timelineOrder} ${csv ? "" : "LIMIT ? OFFSET ?"}`)
    .iterate(...manager ? [user.id] : [], ...values, ...csv ? [] : [pageSize, (page-1)*pageSize]);
  if (csv) {
    function* rows() {
      for (const row of records) yield [row.time, row.code, row.sn, row.brand, row.model, movementLabel(row.movementType),
        row.warehouse, row.origin, row.target, row.actor, row.referenceNo, row.note];
    }
    return csvText(["发生时间", "编号", "SN", "品牌", "型号", "流转类型", "涉及仓", "来源仓", "目标仓", "经办人", "关联凭据", "备注"], rows());
  }
  const items = Array.from(records, row => ({ ...row, action: movementLabel(row.movementType),
    location: [...new Set([row.origin,row.target].filter(Boolean))].join(" → ") || row.warehouse }));
  const options = db.prepare<string[], { type: string; actorId: string; actor: string }>(`SELECT DISTINCT m.movementType AS type,
    m.actorId,${actorName} AS actor FROM inventory_movements m LEFT JOIN users u ON u.id=m.actorId
    ${viewer ? "JOIN inventory i ON i.id=m.inventoryId" : ""} ${scope.sql} ORDER BY actor,type`).all(...scope.params);
  const types = [...new Set(options.map(row => row.type))].map(id => ({ id, name: movementLabel(id) }));
  const actors = Array.from(new Map(options.filter(row => row.actorId && row.actor).map(row => [row.actorId, row.actor])), ([id,name]) => ({ id,name }));
  return { ...pagination, machines: counts.machines, types, actors, items };
}

export function readMovements(user: SessionUser, params: URLSearchParams) {
  return db.transaction(() => report(user, params))();
}

export type MovementList = Exclude<ReturnType<typeof readMovements>, string>;
