// Each join is one-to-one at its own level. Aggregate renewals per machine,
// then machines and effective payments per order. Amounts remain integer cents
// until the response boundary, including deposits already disposed on buyout.
export function rentalLedger(scoped = false) {
  const scope = scoped ? "AND (r.rentalOrderId=@orderId OR (r.id=@legacyId AND NULLIF(r.rentalOrderId,'') IS NULL))" : "";
  return `
    assets AS (
      SELECT r.*, CASE WHEN NULLIF(r.rentalOrderId,'') IS NULL THEN 'legacy:' || r.id ELSE 'order:' || r.rentalOrderId END AS orderKey,
        CAST(ROUND(r.rentalTotalPrice * 100) AS INTEGER) + COALESCE((
          SELECT SUM(CAST(ROUND(n.totalAmount * 100) AS INTEGER)) FROM rental_renewals n WHERE n.rentalRecordId=r.id
        ),0) AS chargeCents,
        COALESCE(CAST(ROUND((s.depositAppliedAmount+s.depositRetainedAmount+s.depositRefundAmount)*100) AS INTEGER),0) AS allocatedCents
      FROM rental_records r LEFT JOIN sales_records s ON s.id=r.salesRecordId AND r.status='purchased'
        AND s.transactionType='rental_buyout' AND s.status='completed' AND s.deleted=0
      WHERE r.deleted=0 ${scope}
    ), orders AS (
      SELECT orderKey,NULLIF(rentalOrderId,'') AS orderId, MIN(id) AS sample, COUNT(*) AS totalCount,
        SUM(status='renting') AS activeCount, SUM(status='returned') AS returnedCount, SUM(status='purchased') AS boughtOutCount,
        MIN(rentalStartDate) AS startDate,MIN(rentalEndDate) AS agreedDueFrom,MAX(rentalEndDate) AS agreedDueTo,
        MIN(CASE WHEN status='renting' THEN rentalEndDate END) AS nearestDueDate,
        MAX(returnDate) AS actualEnd, MIN(status IN ('returned','purchased')) AS ended, MAX(createdAt) AS openedAt,
        MAX(CASE WHEN status IN ('returned','purchased') THEN COALESCE((
          SELECT e.createdAt FROM rental_events e WHERE e.rentalRecordId=assets.id AND e.eventType=CASE assets.status
            WHEN 'returned' THEN 'returned' ELSE 'buyout' END ORDER BY e.rowid DESC LIMIT 1),updatedAt) END) AS disposedAt,
        SUM(chargeCents) AS agreedCents,SUM(CAST(ROUND(deposit*100) AS INTEGER)) AS depositCents,SUM(allocatedCents) AS buyoutCents
      FROM assets GROUP BY orderKey
    ), payments AS (
      SELECT e.rentalOrderId,
        SUM(CASE WHEN revoked.id IS NULL THEN CASE e.kind WHEN 'payment' THEN e.amountCents WHEN 'refund' THEN -e.amountCents
          WHEN 'deposit' THEN e.depositAppliedCents ELSE 0 END ELSE 0 END) AS paidCents,
        SUM(CASE WHEN revoked.id IS NULL AND e.kind='adjustment' THEN e.amountCents ELSE 0 END) AS adjustedCents,
        SUM(CASE WHEN revoked.id IS NULL AND e.kind='deposit' THEN e.amountCents ELSE 0 END) AS usedCents,
        SUM(CASE WHEN revoked.id IS NULL AND e.kind='deposit' THEN e.depositAppliedCents ELSE 0 END) AS rentCreditCents,
        COUNT(*) FILTER (WHERE revoked.id IS NULL AND e.kind='payment') AS paymentCount,
        MAX(e.occurredOn) FILTER (WHERE revoked.id IS NULL AND e.kind='payment') AS lastPaymentDate,
        MAX(CASE WHEN e.kind<>'terms' THEN e.createdAt END) AS lastEntry
      FROM rental_settlement_entries e LEFT JOIN rental_settlement_entries revoked ON revoked.reversesEntryId=e.id
        AND revoked.rentalOrderId=e.rentalOrderId
      ${scoped ? "WHERE e.rentalOrderId=@orderId" : ""}
      GROUP BY e.rentalOrderId
    ), balances AS (
      SELECT o.*,terms.paymentPlan,terms.collectionDate,
        o.agreedCents+COALESCE(p.adjustedCents,0) AS dueCents,COALESCE(p.paidCents,0) AS paidCents,
        COALESCE(p.rentCreditCents,0) AS rentCreditCents,COALESCE(p.paymentCount,0) AS paymentCount,p.lastPaymentDate,
        o.depositCents-o.buyoutCents-COALESCE(p.usedCents,0) AS remainingCents,
        MAX(COALESCE(o.disposedAt,''),COALESCE(p.lastEntry,terms.createdAt,'')) AS lastActivity
      FROM orders o LEFT JOIN payments p ON p.rentalOrderId=o.orderId LEFT JOIN rental_order_settlements terms ON terms.id=o.orderId
    ), ledger AS (
      SELECT b.*, b.ended AND b.paymentPlan IS NOT NULL AND b.dueCents=b.paidCents AND b.remainingCents=0 AS completed,
        CASE WHEN b.paymentPlan IS NULL THEN 'unknown' WHEN b.paidCents>b.dueCents THEN 'refund_due'
          WHEN b.paidCents=b.dueCents THEN 'paid' WHEN b.paidCents>0 THEN 'partially_paid' ELSE 'unpaid' END AS rentStatus,
        COALESCE(o.rentalNo,r.rentalNo) AS rentalNo, COALESCE(o.customerName,r.customerName) AS customerName,
        COALESCE(o.customerPhone,r.customerPhone) AS customerPhone, COALESCE(o.customerAddress,r.customerAddress) AS customerAddress,
        COALESCE(o.rentalType,r.rentalType) AS billing, COALESCE(o.remark,r.remark,'') AS orderRemark,
        o.handlerUserId,o.handlerName,o.salespersonName,o.sourceType,o.platformName,o.platformOrderNo,
        COALESCE(o.createdAt,r.createdAt) AS createdAt, COALESCE(o.createdBy,r.createdBy) AS createdBy
      FROM balances b JOIN rental_records r ON r.id=b.sample LEFT JOIN rental_orders o ON o.id=b.orderId
    )`;
}
