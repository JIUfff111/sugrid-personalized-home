import db from "@/lib/db";
import { displayTime, invalid, missing, pageOf, parse, text } from "@/lib/trade";
import { beijingDate } from "@/modules/dashboard/period";
import { activeWarehouses } from "@/modules/dashboard/queries";
import { revisionOf } from "@/modules/inventory/action-support";
import { searchStock } from "@/modules/inventory/candidates";
import { rentalLedger } from "./ledger";
import { billing, collectionLabels, dueStatus, shift, type EntryKind, type PaymentPlan, type Period, type RentalStatus, type rentLabels } from "./terms";

type Header = {
  orderKey: string; orderId: string | null; rentalNo: string; customerName: string; customerPhone: string; customerAddress: string;
  handlerUserId: string | null; handlerName: string | null; salespersonName: string | null; sourceType: string | null;
  platformName: string | null; platformOrderNo: string | null; orderRemark: string; billing: string; createdAt: string; createdBy: string;
  totalCount: number; activeCount: number; returnedCount: number; boughtOutCount: number; nearestDueDate: string | null;
  startDate: string; agreedDueFrom: string; agreedDueTo: string; actualEnd: string | null; lastActivity: string;
  paymentPlan: PaymentPlan | null; collectionDate: string | null; agreedCents: number; dueCents: number; paidCents: number;
  depositCents: number; remainingCents: number; ended: number; completed: number;
  rentStatus: keyof typeof rentLabels; rentCreditCents: number; lastPaymentDate: string | null; paymentCount: number;
};

type Machine = {
  id: string; inventoryId: string; rentalNo: string; sn: string; brand: string; model: string; config: string; purchasePrice: number;
  rentalStartDate: string; rentalEndDate: string; rentalType: string; rentalUnitPrice: number; rentalDuration: number;
  rentalTotalPrice: number; deposit: number; status: RentalStatus; returnDate: string | null; returnType: string | null;
  salesRecordId: string | null; sellingPrice: number | null; saleOrderNo: string | null; chargeCents: number;
  warehouseId: string; warehouseName: string; itemNumber: string; inventoryStatus: string; linked: number; updatedAt: string;
  recordNo: string | null; buyoutBuyerName: string | null; buyoutSource: string | null; depositAppliedAmount: number | null;
  depositRefundAmount: number | null; depositRetainedAmount: number | null; settlementAdjustment: number | null; settlementNote: string | null;
};

export type JournalEntry = {
  id: string; kind: EntryKind; terms: string | null; amount: number; occurredOn: string; note: string; refundedAmount: number; retainedAmount: number;
  appliedToRentAmount: number; reversesEntryId: string | null; reversedAt: string | null; actorName: string; createdAt: string;
};
type Event = { id: string; rentalRecordId: string; eventType: string; actor: string; createdAt: string; note: string;
  beforeData: string | null; afterData: string | null };

function summary(row: Header, today: string) {
  const { orderKey, orderId, rentalNo, totalCount, activeCount, returnedCount, boughtOutCount, nearestDueDate, startDate,
    agreedDueFrom, agreedDueTo, paymentPlan, collectionDate, dueCents, paidCents, depositCents, remainingCents,
    customerName, customerPhone, customerAddress, handlerUserId, handlerName, salespersonName, sourceType, platformName, platformOrderNo } = row;
  const outstanding = dueCents - paidCents;
  return { orderKey, orderId, rentalNo, customerName, customerPhone, customerAddress, handlerUserId, handlerName, salespersonName,
    sourceType, platformName, platformOrderNo, remark: row.orderRemark, rentalType: billing(row.billing), createdAt: displayTime(row.createdAt),
    createdBy: row.createdBy, totalCount, activeCount, returnedCount, boughtOutCount, nearestDueDate, startDate, agreedDueFrom, agreedDueTo,
    due: dueStatus(nearestDueDate, today), actualEndDate: row.ended ? row.actualEnd : null,
    settlement: { paymentPlan, collectionDate, rentStatus: row.rentStatus, status: row.completed ? "completed" : row.ended ? "ended" : "renting",
      lastPaymentDate: row.lastPaymentDate, paymentCount: row.paymentCount, rentCreditAmount: row.rentCreditCents / 100,
      completedAt: row.completed ? displayTime(row.lastActivity) : null, collectionOverdue: !!collectionDate && collectionDate < today && outstanding > 0,
      agreedAmount: row.agreedCents / 100, adjustedAmount: (dueCents - row.agreedCents) / 100, dueAmount: dueCents / 100, paidAmount: paidCents / 100,
      outstandingAmount: Math.max(0, outstanding) / 100, refundDueAmount: Math.max(0, -outstanding) / 100, depositAmount: depositCents / 100,
      unhandledDepositAmount: remainingCents / 100, depositStatus: remainingCents ? "pending" : depositCents ? "handled" : "none" } };
}

function journal(orderId: string | null) {
  if (!orderId) return [];
  return db.prepare<[string], JournalEntry>(`SELECT e.id,e.kind,CASE WHEN e.kind='terms' AND json_valid(e.details) THEN
      concat_ws(' · ',CASE e.details->>'$.after.paymentPlan' WHEN 'prepaid' THEN '预付' WHEN 'postpaid' THEN '后结' END,
        e.details->>'$.after.collectionDate') END AS terms,e.amountCents/100.0 AS amount,e.occurredOn,e.note,e.createdAt,
      e.depositRefundedCents/100.0 AS refundedAmount,e.depositRetainedCents/100.0 AS retainedAmount,e.depositAppliedCents/100.0 AS appliedToRentAmount,
      e.reversesEntryId,rev.createdAt AS reversedAt,COALESCE(NULLIF(u.realName,''),u.username,'') AS actorName
    FROM rental_settlement_entries e LEFT JOIN rental_settlement_entries rev ON rev.reversesEntryId=e.id AND rev.rentalOrderId=e.rentalOrderId
    LEFT JOIN users u ON u.id=e.actorId WHERE e.rentalOrderId=? ORDER BY e.rowid DESC`).all(orderId)
    .map(entry => ({ ...entry, createdAt: displayTime(entry.createdAt), reversedAt: displayTime(entry.reversedAt) || null }));
}

function rentalEvents(ids: string) {
  const rows = db.prepare<[string], Event>(`SELECT e.id,e.rentalRecordId,e.eventType,e.note,e.beforeData,e.afterData,e.createdAt,
      COALESCE(NULLIF(u.realName,''),u.username,'') AS actor
    FROM rental_events e LEFT JOIN users u ON u.id=e.actorId WHERE e.rentalRecordId IN (SELECT value FROM json_each(?))
    ORDER BY e.rowid DESC`).all(ids);
  return rows.map(row => ({ ...row, createdAt: displayTime(row.createdAt), beforeData: parse(row.beforeData), afterData: parse(row.afterData) }));
}

type Renewal = Period & { rentalRecordId: string; previousEndDate: string };
function terms(ids: string) {
  const rows = db.prepare<[string], Renewal>(`SELECT rentalRecordId,id AS renewalId,previousEndDate,periodStartDate AS startDate,
      newEndDate AS endDate,billingUnit,duration,priceMode,unitPrice,totalAmount,depositDelta,depositAfter,depositChangeReason,note
    FROM rental_renewals WHERE rentalRecordId IN (SELECT value FROM json_each(?)) ORDER BY periodStartDate,rowid`).all(ids);
  const grouped = new Map<string, Renewal[]>();
  for (const row of rows) {
    const list = grouped.get(row.rentalRecordId) || [];
    list.push(row);
    grouped.set(row.rentalRecordId, list);
  }
  return grouped;
}

function present(row: Machine, renewals: Renewal[], today: string) {
  const unit = billing(row.rentalType);
  const periods: Period[] = unit ? [{ renewalId: null, startDate: row.rentalStartDate,
    endDate: renewals[0]?.previousEndDate || row.rentalEndDate, billingUnit: unit, duration: row.rentalDuration,
    priceMode: null, unitPrice: row.rentalUnitPrice, totalAmount: row.rentalTotalPrice }, ...renewals] : [];
  return { ...row, rentalType: unit, periods, amount: row.chargeCents / 100,
    due: dueStatus(row.status === "renting" ? row.rentalEndDate : null, today) };
}

function readKey(key: string) {
  const parts = /^(order|legacy):(.{1,200})$/.exec(key);
  if (!parts) invalid("请指定租赁订单");
  return { orderId: parts[1] === "order" ? parts[2] : null, legacyId: parts[1] === "legacy" ? parts[2] : null };
}

export function rentalDetail(key: string, today: string) {
  const args = readKey(key);
  const base = `WITH ${rentalLedger(true)}`;
  const head = db.prepare<typeof args, Header>(`${base} SELECT * FROM ledger`).get(args);
  if (!head) missing("未找到租赁订单，可能已被更正或归档");
  const rows = db.prepare<typeof args, Machine>(`${base}
    SELECT r.id,r.inventoryId,r.rentalNo,r.sn,r.brand,r.model,r.config,r.purchasePrice,r.rentalStartDate,r.rentalEndDate,
      r.rentalType,r.rentalUnitPrice,r.rentalDuration,r.rentalTotalPrice,r.deposit,r.status,r.returnDate,r.returnType,r.salesRecordId,
      r.sellingPrice,r.saleOrderNo,r.chargeCents,r.updatedAt,i.warehouseId,i.itemNumber,i.status AS inventoryStatus,
      i.status='renting' AND i.rentalRecordId IS r.id AND i.sn=r.sn AS linked, COALESCE(w.name,w.warehouseName,'') AS warehouseName,
      s.recordNo,s.buyoutBuyerName,s.buyoutSource,s.depositAppliedAmount,s.depositRefundAmount,s.depositRetainedAmount,s.settlementAdjustment,s.settlementNote
    FROM assets r LEFT JOIN inventory i ON i.id=r.inventoryId AND i.deleted=0 LEFT JOIN warehouses w ON w.id=i.warehouseId
      LEFT JOIN sales_records s ON s.id=r.salesRecordId AND s.deleted=0 ORDER BY r.createdAt,r.rentalNo,r.id`).all(args);
  const ids = JSON.stringify(rows.map(row => row.id));
  const renewals = terms(ids);
  const machines = rows.map(row => present(row, renewals.get(row.id) || [], today));
  const entries = journal(head.orderId);
  const events = rentalEvents(ids);
  const revision = revisionOf([head, rows, [...renewals], entries, events]);
  return { ...summary(head, today), machines, entries, events, revision };
}

export type RentalOrder = ReturnType<typeof rentalDetail>;
export type RentalMachine = RentalOrder["machines"][number];

function byMachine(id: string, today: string) {
  const row = db.prepare<[string], { rentalOrderId: string | null }>("SELECT rentalOrderId FROM rental_records WHERE id=? AND deleted=0").get(id);
  if (!row) missing("未找到该租赁设备");
  const key = row.rentalOrderId ? `order:${row.rentalOrderId}` : `legacy:${id}`;
  const order = rentalDetail(key, today);
  const machine = order.machines.find(item => item.id === id);
  if (!machine) missing("该设备已不属于原租单");
  return { ...order, machines: [machine], events: order.events.filter(event => event.rentalRecordId === id), entries: [] };
}

type ListRow = Header & { matchedCount: number; machineId: string; machineNo: string; sn: string; model: string; brand: string;
  warehouseName: string; rentalStartDate: string; rentalEndDate: string; status: RentalStatus; returnDate: string | null;
  chargeCents: number; deposit: number; config: string; matchTotal: number };

type CollectionStats = {
  orderCount: number; unpaidCount: number; partialCount: number; paidCount: number; refundCount: number; unknownCount: number;
  overdueCount: number; unconfirmed: number; dueTotal: number; paidTotal: number; outstandingTotal: number; refundTotal: number;
  overdueTotal: number;
};

type CollectionEntry = Pick<JournalEntry, "id" | "occurredOn" | "actorName" | "amount" | "note"> & {
  orderId: string; kind: "payment" | "refund" | "deposit";
};

// Fetch only the visible orders, in one query under the same transaction as the balances.
function collectionEntries(orderIds: string[]) {
  const grouped = new Map<string, CollectionEntry[]>();
  if (!orderIds.length) return grouped;
  const entries = db.prepare<[string], CollectionEntry>(`
    SELECT e.id,e.rentalOrderId AS orderId,e.occurredOn,e.kind,e.note,
      COALESCE(NULLIF(u.realName,''),u.username,'') AS actorName,
      CASE WHEN e.kind='deposit' THEN e.depositAppliedCents ELSE e.amountCents END / 100.0 AS amount
    FROM rental_settlement_entries e LEFT JOIN users u ON u.id=e.actorId
    WHERE e.rentalOrderId IN (SELECT value FROM json_each(?))
      AND (e.kind IN ('payment','refund') OR (e.kind='deposit' AND e.depositAppliedCents>0))
      AND NOT EXISTS (SELECT 1 FROM rental_settlement_entries rev WHERE rev.reversesEntryId=e.id AND rev.rentalOrderId=e.rentalOrderId)
    ORDER BY e.occurredOn DESC,e.rowid DESC`).all(JSON.stringify(orderIds));
  for (const entry of entries) {
    const list = grouped.get(entry.orderId) ?? [];
    list.push(entry);
    grouped.set(entry.orderId, list);
  }
  return grouped;
}

function collectionSummary(stats: CollectionStats) {
  return {
    counts: {
      all: stats.orderCount, outstanding: stats.unpaidCount + stats.partialCount, unpaid: stats.unpaidCount,
      partially_paid: stats.partialCount, paid: stats.paidCount, refund_due: stats.refundCount,
      unknown: stats.unknownCount, overdue: stats.overdueCount,
    },
    unconfirmed: stats.unconfirmed, due: stats.dueTotal / 100, paid: stats.paidTotal / 100,
    outstanding: stats.outstandingTotal / 100, refund: stats.refundTotal / 100, overdue: stats.overdueTotal / 100,
  };
}

function workspace(params: URLSearchParams, today: string) {
  const view = params.get("view") || "orders";
  const status = params.get("status") || "all";
  const due = params.get("due") || "all";
  const settlement = params.get("settlement") || "all";
  const collection = params.get("collection") || "all";
  const machines = view === "machines";
  if (!["orders", "machines"].includes(view) || !["renting", "returned", "purchased", "closed", "all"].includes(status)
    || !["overdue", "today", "soon", "all"].includes(due) || !["all", "pending", "receipts", "completed"].includes(settlement)
    || !Object.hasOwn(collectionLabels, collection) || machines && collection !== "all"
    || settlement !== "all" && (machines || due !== "all")) invalid("租赁筛选条件无效");
  const { page, pageSize } = pageOf(Number.MAX_SAFE_INTEGER, params);
  const args = { today, soon: shift(today, 3), status, due, settlement, collection, machines: Number(machines),
    term: text(params.get("search") || params.get("sn")).toLowerCase(), page, pageSize };
  // Match lines first, but amount, completion and whole-order filters always
  // come from the full ledger. Row numbers also clamp an out-of-range page.
  const rows = db.prepare<typeof args, ListRow & CollectionStats>(`WITH ${rentalLedger()}, matches AS (
      SELECT b.*,a.id AS machineId,a.rentalNo AS machineNo,a.sn,a.brand,a.model,a.config,a.rentalStartDate,a.rentalEndDate,
        a.status,a.returnDate,a.chargeCents,a.deposit,COALESCE(w.name,w.warehouseName,'') AS warehouseName,
        b.rentStatus IN ('unpaid','partially_paid') AS owing,
        b.collectionDate<@today AND b.dueCents>b.paidCents AS overdue,
        COUNT(*) OVER (PARTITION BY b.orderKey) AS matchedCount,
        ROW_NUMBER() OVER (PARTITION BY b.orderKey ORDER BY a.status='renting' DESC,a.rentalEndDate,a.rentalNo) AS firstMatch
      FROM assets a JOIN ledger b ON b.orderKey=a.orderKey LEFT JOIN inventory i ON i.id=a.inventoryId LEFT JOIN warehouses w ON w.id=i.warehouseId
      WHERE (@term='' OR instr(lower(concat_ws(' ',b.rentalNo,b.customerName,b.customerPhone,b.handlerName,b.salespersonName,b.platformName,
        b.platformOrderNo,a.rentalNo,a.sn,a.brand,a.model,i.itemNumber,a.saleOrderNo)),@term)>0)
        AND (@due='all' OR (a.status='renting' AND CASE @due WHEN 'overdue' THEN a.rentalEndDate<@today
          WHEN 'today' THEN a.rentalEndDate=@today WHEN 'soon' THEN a.rentalEndDate>@today AND a.rentalEndDate<=@soon END))
        AND (@status='all' OR CASE WHEN @machines THEN a.status=@status OR (@status='closed' AND a.status<>'renting')
          WHEN @status='renting' THEN b.activeCount>0 WHEN @status='closed' THEN b.ended
          WHEN @status='returned' THEN b.returnedCount=b.totalCount WHEN @status='purchased' THEN b.boughtOutCount=b.totalCount END)
        AND CASE @settlement WHEN 'receipts' THEN b.ended AND b.paymentPlan IS NOT NULL AND b.dueCents>b.paidCents
          WHEN 'pending' THEN b.ended AND NOT b.completed WHEN 'completed' THEN b.completed ELSE 1 END
    ), scoped AS (
      SELECT *, CASE @collection WHEN 'all' THEN 1 WHEN 'overdue' THEN overdue
        WHEN 'outstanding' THEN owing ELSE rentStatus=@collection END AS included
      FROM matches WHERE @machines OR firstMatch=1
    ), totals AS (
      -- Keep the other filter counts visible even if the selected group is empty.
      -- Only orders with confirmed terms contribute to the selected amounts.
      SELECT COUNT(*) AS orderCount, COUNT(*) FILTER (WHERE rentStatus='unpaid') AS unpaidCount,
        COUNT(*) FILTER (WHERE rentStatus='partially_paid') AS partialCount,
        COUNT(*) FILTER (WHERE rentStatus='paid') AS paidCount,
        COUNT(*) FILTER (WHERE rentStatus='refund_due') AS refundCount,
        COUNT(*) FILTER (WHERE rentStatus='unknown') AS unknownCount, COUNT(*) FILTER (WHERE overdue) AS overdueCount,
        COUNT(*) FILTER (WHERE included AND rentStatus='unknown') AS unconfirmed,
        COALESCE(SUM(dueCents) FILTER (WHERE included AND paymentPlan IS NOT NULL),0) AS dueTotal,
        COALESCE(SUM(paidCents) FILTER (WHERE included AND paymentPlan IS NOT NULL),0) AS paidTotal,
        COALESCE(SUM(dueCents-paidCents) FILTER (WHERE included AND owing),0) AS outstandingTotal,
        COALESCE(SUM(dueCents-paidCents) FILTER (WHERE included AND overdue),0) AS overdueTotal,
        COALESCE(SUM(paidCents-dueCents) FILTER (WHERE included AND rentStatus='refund_due'),0) AS refundTotal
      FROM scoped WHERE firstMatch=1
    ), ranked AS (
      SELECT *, COUNT(*) OVER () AS matchTotal,ROW_NUMBER() OVER (ORDER BY
        CASE WHEN NOT @machines AND @due='all' THEN
          CASE WHEN overdue THEN 0 WHEN owing THEN 1 WHEN rentStatus='refund_due' THEN 2 WHEN rentStatus='unknown' THEN 3 ELSE 4 END END,
        CASE WHEN NOT @machines AND @due='all' AND owing THEN COALESCE(collectionDate,'9999-12-31') END,
        CASE WHEN @machines THEN status='renting' ELSE activeCount>0 END DESC,
        CASE WHEN @machines THEN rentalEndDate ELSE nearestDueDate END, createdAt DESC, orderKey, machineId) AS position
      FROM scoped WHERE included
    ), paged AS (
      SELECT * FROM ranked WHERE CAST((position-1)/@pageSize AS INTEGER)=MIN(@page-1,CAST((matchTotal-1)/@pageSize AS INTEGER))
    ) SELECT * FROM totals LEFT JOIN paged ON 1 ORDER BY position`).all(args);
  const expanded = !machines && params.get("showPayments") === "1";
  const payments = expanded ? collectionEntries(rows.flatMap(row => row.orderId ? [row.orderId] : [])) : undefined;
  const items = rows.filter(row => row.orderKey).map(row => ({ ...summary(row, today), matchedCount: row.matchedCount,
    payments: payments && (payments.get(row.orderId || "") ?? []), machine: {
    id: row.machineId, rentalNo: row.machineNo, sn: row.sn, brand: row.brand, model: row.model, config: row.config, warehouseName: row.warehouseName,
    startDate: row.rentalStartDate, endDate: row.rentalEndDate, returnDate: row.returnDate, amount: row.chargeCents / 100,
    deposit: row.deposit, status: row.status, due: dueStatus(row.status === "renting" ? row.rentalEndDate : null, today),
  } }));
  return { view, items, collections: collectionSummary(rows[0]), ...pageOf(rows[0].matchTotal ?? 0, params) };
}

function catalog(actor: string) {
  const handlers = db.prepare<[], { id: string; name: string }>(`SELECT id,COALESCE(NULLIF(realName,''),username) AS name
    FROM users WHERE status='active' ORDER BY name,id`).all();
  return { actor, handlers, warehouses: activeWarehouses(db) };
}

export function readRental(params: URLSearchParams, actor: string) {
  const today = beijingDate(new Date());
  return db.transaction(() => {
    switch (params.get("resource") || "workspace") {
      case "catalog": return catalog(actor);
      case "stock": return searchStock(params, "rental");
      case "machine-detail": return byMachine(text(params.get("id")), today);
      case "order-detail": return rentalDetail(text(params.get("orderKey")), today);
      case "workspace": return workspace(params, today);
      default: invalid("租赁查询类型无效");
    }
  })();
}

export type RentalList = ReturnType<typeof workspace>;
export type RentalCatalog = ReturnType<typeof catalog>;
