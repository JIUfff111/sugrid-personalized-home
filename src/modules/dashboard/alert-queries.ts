import { rentalLedger } from "@/modules/rentals/ledger";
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

export function unpaidRentals(db: Reader, today: string) {
  return db.prepare<{ today: string }, Collection>(`
    WITH ${rentalLedger()}
    SELECT orderKey,rentalNo,customerName,collectionDate,dueCents-paidCents AS outstandingCents,
      COALESCE(collectionDate < @today,0) AS overdue
    FROM ledger WHERE paymentPlan IS NOT NULL AND (ended OR collectionDate < @today) AND dueCents>paidCents
    ORDER BY overdue DESC,collectionDate IS NULL,collectionDate,orderId
  `).all({ today });
}
