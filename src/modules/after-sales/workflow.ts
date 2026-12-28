export const serviceTypes = { repair: "维修", exchange: "换货", customer_return: "退货退款" };
export const progressLabels = {
  awaiting_receipt: "待签收", awaiting_repair: "待维修", repairing: "维修中", awaiting_replacement: "待预留替换机",
  awaiting_shipment: "替换机待发货", awaiting_original_disposition: "原机待检查", awaiting_refund_review: "待核对退款",
  awaiting_refund_completion: "待确认退款与入库", resolved: "已办结", cancelled: "已取消", unverified: "待核实",
};
export const actionLabels = {
  receive: "确认收件", update_condition: "补充核验", start_processing: "开始处理", update_progress: "记录进展",
  repair_complete: "已交还客户", customer_return: "退款入库", reserve_exchange: "预留替换机", release_exchange: "解除预留",
  ship_exchange: "换货发出", restock: "检查原机", cancel: "取消售后",
};
export type ServiceAction = keyof typeof actionLabels;
export type ServiceType = keyof typeof serviceTypes;
export type ServiceProgress = keyof typeof progressLabels;

type State = { status: string; resolutionType: ServiceType; stockStatus: string | null; reservedReplacementId: string | null };

export function serviceProgress(row: State): ServiceProgress {
  const { status, resolutionType: type, stockStatus: stock } = row;
  if (status === "cancelled") return "cancelled";
  if (status === "resolved") return type === "exchange" && stock === "stored" ? "awaiting_original_disposition" : "resolved";
  if (status === "created") return "awaiting_receipt";
  if (status !== "received" && status !== "processing" || stock !== "stored") return "unverified";
  if (type === "exchange") return row.reservedReplacementId ? "awaiting_shipment" : "awaiting_replacement";
  if (type === "repair") return status === "received" ? "awaiting_repair" : "repairing";
  return status === "received" ? "awaiting_refund_review" : "awaiting_refund_completion";
}

export function serviceActions(row: State): ServiceAction[] {
  switch (serviceProgress(row)) {
    case "awaiting_receipt": return ["receive", "cancel"];
    case "awaiting_repair": case "awaiting_refund_review": return ["start_processing", "update_condition", "cancel"];
    case "awaiting_replacement": return ["reserve_exchange", row.status === "received" ? "start_processing" : "update_progress", "update_condition", "cancel"];
    case "awaiting_shipment": return ["ship_exchange", "reserve_exchange", "release_exchange", "update_condition", "update_progress", "cancel"];
    case "awaiting_original_disposition": return ["restock", "update_condition"];
    case "repairing": return ["update_progress", "repair_complete", "update_condition", "cancel"];
    case "awaiting_refund_completion": return ["customer_return", "update_condition", "update_progress", "cancel"];
    default: return [];
  }
}

export function actionName(row: State, action: ServiceAction) {
  if (action === "reserve_exchange" && row.reservedReplacementId) return "更换替换机";
  if (action === "start_processing" && row.resolutionType === "repair") return "开始维修";
  return actionLabels[action];
}

export function matchesSerial(scan: string, sn: string) {
  const normalized = scan.trim().toLowerCase();
  const expected = sn.trim().toLowerCase();
  return !!expected && (normalized === expected || normalized.replace(/[,，;；]+$/, "").trimEnd() === expected);
}
