import type { Reader } from "./queries";

type DelayedService = {
  id: string; afterSaleNo: string; returnTrackingNo: string | null; sn: string;
  status: string; resolutionType: string; reservedReplacementId: string | null;
  brand: string | null; model: string | null; receivedAt: string;
};

export function delayedServices(db: Reader, now: Date) {
  return db.prepare<[string], DelayedService>(`
    SELECT a.id, a.afterSaleNo, a.returnTrackingNo, a.sn, a.status, a.resolutionType,
      a.reservedReplacementId, i.brand, i.model, datetime(a.receivedAt, '+8 hours') AS receivedAt
    FROM after_sale_records a LEFT JOIN inventory i ON i.id = a.inventoryId
    WHERE a.deleted = 0 AND a.status IN ('received', 'processing')
      AND julianday(a.receivedAt) <= julianday(?, '-1 day')
    ORDER BY receivedAt, a.id
  `).all(now.toISOString());
}

export function pendingApprovals(db: Reader) {
  return db.prepare<[], { transfers: number; users: number }>(`
    SELECT (SELECT COUNT(*) FROM transfers WHERE status = 'pending') AS transfers,
      (SELECT COUNT(*) FROM users WHERE status = 'pending') AS users
  `).get()!;
}

type DueRental = {
  orderKey: string; rentalNo: string; customerName: string; earliest: string;
  overdue: number; today: number; soon: number;
};

export function dueRentals(db: Reader, today: string) {
  return db.prepare<{ today: string }, DueRental>(`
    WITH due AS (
      SELECT CASE WHEN NULLIF(r.rentalOrderId, '') IS NULL THEN 'legacy:' || r.id
               ELSE 'order:' || r.rentalOrderId END AS orderKey,
        COALESCE(o.rentalNo, r.rentalNo) AS rentalNo, COALESCE(o.customerName, r.customerName) AS customerName,
        date(r.rentalEndDate) AS dueDate
      FROM rental_records r LEFT JOIN rental_orders o ON o.id = r.rentalOrderId
      WHERE r.deleted = 0 AND r.status = 'renting' AND date(r.rentalEndDate) <= date(@today, '+3 days')
    )
    SELECT orderKey, rentalNo, customerName, MIN(dueDate) AS earliest,
      SUM(dueDate < @today) AS overdue, SUM(dueDate = @today) AS today, SUM(dueDate > @today) AS soon
    FROM due GROUP BY orderKey ORDER BY earliest, orderKey
  `).all({ today });
}

type Collection = {
  orderKey: string; rentalNo: string; customerName: string; collectionDate: string | null;
  outstandingCents: number; overdue: number;
};

// Group each one-to-many relation before joining it to an order. A renewal or
// another receipt must never multiply the original rent or any other receipt.
export function unpaidRentals(db: Reader, today: string) {
  return db.prepare<{ today: string }, Collection>(`
    WITH renewals AS (
      SELECT rentalRecordId, SUM(CAST(ROUND(totalAmount * 100) AS INTEGER)) AS cents
      FROM rental_renewals GROUP BY rentalRecordId
    ), charges AS (
      SELECT r.rentalOrderId, MIN(r.status IN ('returned', 'purchased')) AS ended,
        SUM(CAST(ROUND(r.rentalTotalPrice * 100) AS INTEGER) + COALESCE(n.cents, 0)) AS cents
      FROM rental_records r LEFT JOIN renewals n ON n.rentalRecordId = r.id
      WHERE r.deleted = 0 AND r.rentalOrderId IS NOT NULL GROUP BY r.rentalOrderId
    ), balance_changes AS (
      SELECT e.rentalOrderId, SUM(CASE e.kind
        WHEN 'adjustment' THEN e.amountCents WHEN 'payment' THEN -e.amountCents
        WHEN 'refund' THEN e.amountCents WHEN 'deposit' THEN -e.depositAppliedCents ELSE 0 END) AS cents
      FROM rental_settlement_entries e
      WHERE NOT EXISTS (
        SELECT 1 FROM rental_settlement_entries reversal
        WHERE reversal.reversesEntryId = e.id AND reversal.rentalOrderId = e.rentalOrderId
      ) GROUP BY e.rentalOrderId
    )
    SELECT 'order:' || o.id AS orderKey, o.rentalNo, o.customerName, s.collectionDate,
      c.cents + COALESCE(b.cents, 0) AS outstandingCents, COALESCE(s.collectionDate < @today, 0) AS overdue
    FROM charges c JOIN rental_orders o ON o.id = c.rentalOrderId
      JOIN rental_order_settlements s ON s.id = o.id
      LEFT JOIN balance_changes b ON b.rentalOrderId = o.id
    WHERE (c.ended OR s.collectionDate < @today) AND c.cents + COALESCE(b.cents, 0) > 0
    ORDER BY overdue DESC, s.collectionDate IS NULL, s.collectionDate, o.id
  `).all({ today });
}
