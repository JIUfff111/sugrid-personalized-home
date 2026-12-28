import type { SessionUser } from "@/lib/auth";
import db from "@/lib/db";

const labels = new Map([
  ["purchase_in", "采购入库"], ["purchase_inbound", "采购入库"], ["opening_balance", "历史库存初始化"],
  ["asset_change", "资产配置变更"], ["custom_status_start", "登记库存状态"], ["custom_status_transition", "转库存状态"],
  ["custom_status_undo", "撤销库存状态"], ["custom_status_end", "结束库存状态"],
  ["transfer_in", "调拨入库"], ["transfer_out", "调拨出库"], ["sale", "销售出库"], ["sale_out", "销售出库"],
  ["sale_cancel", "撤销销售出库"], ["sales_return", "客户退货入库"], ["supplier_return", "供应商退货出库"],
  ["supplier_return_out", "供应商退货出库"], ["rental_out", "租赁出库"], ["rental_return", "租赁归还入库"],
  ["after_sale_created", "登记售后"], ["after_sale_receive", "售后收机暂存"], ["after_sale_condition", "更新售后核验信息"],
  ["after_sale_start_processing", "开始售后处理"], ["after_sale_progress", "更新售后处理进展"],
  ["after_sale_reserve", "售后换货预留"], ["after_sale_reservation_release", "解除售后换货预留"],
  ["after_sale_release", "售后维修交付"], ["after_sale_restock", "售后转正式库存"], ["after_sale_cancel", "取消售后"],
  ["exchange_in", "换货原机入库"], ["exchange_out", "换货机交付"],
]);

export function movementLabel(event: string) {
  return labels.get(event) ?? "其他设备事件";
}

type Movement = {
  id: string; event: string; rawTime: string; localTime: string | null; actor: string;
  origin: string | null; target: string | null; warehouse: string | null;
};

// The caller has already resolved the machine in the current inventory scope.
// A manager additionally needs a warehouse link to each historical movement.
export function deviceEvents(user: SessionUser, inventoryId: string) {
  const manager = user.role === "warehouse_manager";
  const movements = db.prepare<string[], Movement>(`
    SELECT m.id, m.movementType AS event, m.createdAt AS rawTime, datetime(m.createdAt, '+8 hours') AS localTime,
      COALESCE(NULLIF(u.realName, ''), u.username, '') AS actor,
      origin.name AS origin, target.name AS target, warehouse.name AS warehouse
    FROM inventory_movements m
    LEFT JOIN warehouses origin ON origin.id = m.fromWarehouseId
    LEFT JOIN warehouses target ON target.id = m.toWarehouseId
    LEFT JOIN warehouses warehouse ON warehouse.id = m.warehouseId
    LEFT JOIN users u ON u.id = m.actorId
    WHERE m.inventoryId = ? ${manager ? `AND EXISTS (
      SELECT 1 FROM user_warehouses a JOIN warehouses w ON w.id = a.warehouseId
      WHERE a.userId = ? AND w.status = 'active' AND w.id IN (m.warehouseId, m.fromWarehouseId, m.toWarehouseId)
    )` : ""}
    ORDER BY m.createdAt DESC, m.rowid DESC LIMIT 50
  `).all(...(manager ? [inventoryId, user.id] : [inventoryId]));
  return movements.map(({ id, rawTime, localTime, origin, target, warehouse, actor, event }) => {
    const legacy = /^(opening|historical)_/.test(id) && !/(Z|[+-]\d\d:?\d\d)$/i.test(rawTime);
    const time = legacy || rawTime.length <= 10 ? rawTime : localTime ?? rawTime;
    const location = [origin, target].filter(Boolean).join(" → ") || warehouse || "";
    return { id, time, action: movementLabel(event), location, actor };
  });
}
