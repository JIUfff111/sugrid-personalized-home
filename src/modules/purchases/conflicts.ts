import db from "@/lib/db";
import { PurchaseError, type PurchaseLine } from "./validation";

type Reason = {
  source: "batch_duplicate" | "inventory" | "purchase_draft";
  message: string;
  conflictingItemIndex?: number;
  status?: string;
  recordId?: string;
  purchaseNo?: string;
};

function checkSerials(items: PurchaseLine[], orderId: string) {
  const reasons = new Map<number, Reason[]>();
  const positions = new Map<string, number[]>();
  function add(index: number, reason: Reason) {
    const list = reasons.get(index) ?? [];
    list.push(reason);
    reasons.set(index, list);
  }
  for (const { sn, linePosition } of items) {
    if (!sn) continue;
    const key = sn.toLowerCase();
    const existing = positions.get(key) ?? [];
    if (existing.length) {
      const first = existing[0];
      add(first, { source: "batch_duplicate", message: `与第 ${linePosition + 1} 台重复`, conflictingItemIndex: linePosition });
      add(linePosition, { source: "batch_duplicate", message: `与第 ${first + 1} 台重复`, conflictingItemIndex: first });
    }
    existing.push(linePosition);
    positions.set(key, existing);
  }
  if (!positions.size) return;
  type Match = { serial: string; id: string; status: string | null; purchaseNo: string | null };
  const matches = db.prepare<{ serials: string; orderId: string }, Match>(`
    WITH requested AS (SELECT value FROM json_each(@serials))
    SELECT lower(trim(sn)) AS serial, id, status, NULL AS purchaseNo FROM inventory
    WHERE deleted = 0 AND lower(trim(sn)) IN (SELECT value FROM requested)
    UNION ALL
    SELECT lower(trim(pi.sn)), pi.id, NULL, po.purchaseNo FROM purchase_items pi
    JOIN purchase_orders po ON po.id = pi.purchaseOrderId
    WHERE pi.deleted = 0 AND po.deleted = 0 AND po.isInbounded = 0 AND po.id <> @orderId
      AND lower(trim(pi.sn)) IN (SELECT value FROM requested)
  `).all({ serials: JSON.stringify([...positions.keys()]), orderId });
  for (const match of matches) {
    for (const index of positions.get(match.serial) ?? []) {
      if (match.purchaseNo !== null) {
        add(index, { source: "purchase_draft", message: `采购草稿 ${match.purchaseNo} 已使用此 SN`, recordId: match.id, purchaseNo: match.purchaseNo });
      } else {
        add(index, { source: "inventory", message: "库存档案已使用此 SN", recordId: match.id, status: match.status ?? "" });
      }
    }
  }
  if (reasons.size) {
    const conflicts = [...reasons.entries()].sort(([a], [b]) => a - b)
      .map(([itemIndex, reasons]) => ({ itemIndex, sn: items[itemIndex].sn, reasons }));
    throw new PurchaseError(`发现 ${conflicts.length} 条 SN 冲突，请修正后重试`, { kind: "sn_conflicts", conflicts }, 409, "DUPLICATE_ENTRY");
  }
}

// Removed purchase lines still reserve their numbers. Only retained lines may
// exchange previously assigned numbers within the same draft.
function checkNumbers(items: PurchaseLine[]) {
  const seen = new Map<string, number>();
  const retained = new Set(items.map(item => item.id).filter(Boolean));
  function conflict(itemIndex: number, message: string): never {
    throw new PurchaseError(`第 ${itemIndex + 1} 台：${message}`, { itemIndex, field: "itemNumber" }, 400, "DUPLICATE_ENTRY");
  }
  const history = db.prepare<[string], { id: string }>(`
    SELECT id FROM purchase_items WHERE itemNumber IS NOT NULL AND trim(itemNumber) <> '' AND lower(trim(itemNumber)) = ?
  `);
  const stock = db.prepare(`
    SELECT 1 FROM inventory WHERE deleted = 0 AND itemNumber IS NOT NULL AND trim(itemNumber) <> '' AND lower(trim(itemNumber)) = ?
  `);
  for (const { itemNumber, linePosition } of items) {
    if (!itemNumber) continue;
    const key = itemNumber.toLowerCase();
    const first = seen.get(key);
    if (first !== undefined) conflict(linePosition, `编号与第 ${first + 1} 台重复`);
    seen.set(key, linePosition);
    const prior = history.get(key);
    if (prior && !retained.has(prior.id)) conflict(linePosition, "编号已在采购历史中使用");
    if (stock.get(key)) conflict(linePosition, "编号已被库存设备使用");
  }
}

export function checkConflicts(items: PurchaseLine[], orderId: string) {
  checkSerials(items, orderId);
  checkNumbers(items);
}
