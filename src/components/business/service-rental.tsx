import { useState } from "react";
import type { RentalList } from "@/modules/rentals/read";
import { dueLabels, rentalLabels, rentLabels } from "@/modules/rentals/terms";
import { entryHref } from "../original-home/home-entries";
import { IntentLink } from "../original-home/IntentLink";
import { CopyValue } from "./CopyValue";
import { usePageRoute } from "../original-home/page-route";
import { inventoryChanged, useWorkspaceData } from "../original-home/use-workspace-data";
import { usePageChanges, useWorkPages } from "../original-home/WorkPages";
import { RequestState } from "./InventoryRequest";
import { ListPages } from "./ListTools";
import { RentalDetail } from "./RentalDetail";
import { RentalOrderForm, rentals, type RentalReceipt } from "./RentalOrderForm";
import { money } from "./sale-entry";
import { Filter, Toolbar, useDesk } from "./service-actions";

const statusOptions = { "": "全部履约", ...rentalLabels, closed: "已结束" };
const dueOptions = { "": "全部到期日", overdue: dueLabels.overdue, today: dueLabels.today, soon: dueLabels.soon };
const settleOptions = { "": "全部结算", receipts: "结束待收款", pending: "结束待结算", completed: "订单完结" };

type Row = RentalList["items"][number];
function progress(row: Row) {
  if (row.activeCount) return `在租 ${row.activeCount} / ${row.totalCount} 台`;
  if (!row.boughtOutCount) return "已归还";
  if (!row.returnedCount) return "已买断";
  return `归还 ${row.returnedCount} · 买断 ${row.boughtOutCount}`;
}

function RentalRow({ row, single, desk }: { row: Row; single: boolean; desk: ReturnType<typeof useDesk> }) {
  const { machine, settlement } = row;
  const due = single ? machine.due : row.due;
  const number = <CopyValue label="租赁单号" value={row.rentalNo} />;
  const serial = <CopyValue label="SN" value={machine.sn} />;
  const end = single ? machine.endDate : row.nearestDueDate || row.agreedDueTo;
  const billing = !single && (settlement.status === "ended" || settlement.collectionOverdue || !!desk.params.get("settlement"));
  const state = settlement.status === "completed" ? "订单完结" : settlement.collectionOverdue ? "收款逾期"
    : settlement.status === "ended" && settlement.rentStatus === "paid" ? "押金待处理" : rentLabels[settlement.rentStatus];
  const href = (panel: string) => desk.href(row.orderKey, { rentalId: single ? machine.id : "", panel });
  return <tr data-selected={single ? desk.params.get("rentalId") === machine.id : desk.selected === row.orderKey}>
    <td><IntentLink scroll={false} className="desk-item" href={href("devices")}>{single ? machine.model : row.customerName}</IntentLink>
      <small>{single ? serial : number}</small>
      <small className="svc-compact">{single ? row.customerName : row.totalCount === 1 ? serial : `共 ${row.totalCount} 台`}<time>{end}</time></small>
      {!single && !!settlement.outstandingAmount && <small className="svc-compact">待收 {money(settlement.outstandingAmount)}</small>}</td>
    <td className="svc-extra">{single ? row.customerName : machine.model}
      <small>{single ? number : row.totalCount === 1 ? serial : `匹配 ${row.matchedCount} / ${row.totalCount} 台`}</small></td>
    <td className="svc-extra svc-date">{end}<small>{single ? machine.startDate : row.startDate}</small></td>
    <td className="svc-extra">{money(single ? machine.amount : settlement.dueAmount)}
      <small>{single ? `押金 ${money(machine.deposit)}` : settlement.refundDueAmount ? `待退 ${money(settlement.refundDueAmount)}`
        : settlement.outstandingAmount ? `待收 ${money(settlement.outstandingAmount)}` : `实收 ${money(settlement.paidAmount)}`}</small></td>
    <td>{single ? rentalLabels[machine.status] : progress(row)}
      <small className={due === "overdue" || due === "today" || (!single && settlement.collectionOverdue) ? "svc-attention" : undefined}>
        {single ? dueLabels[due] || machine.returnDate || machine.warehouseName : [dueLabels[due], state].filter(Boolean).join(" · ")}</small></td>
    <td><IntentLink className="svc-link" scroll={false} href={href(billing ? "settlement" : "devices")}>{billing ? "结算" : "办理"}</IntentLink></td>
  </tr>;
}

function DraftChanges({ creating }: { creating: boolean }) {
  usePageChanges(creating);
  return null;
}

export function RentalDesk() {
  const desk = useDesk("rental");
  const { params, update, search } = desk;
  const { page } = usePageRoute();
  const { receive } = useWorkPages();
  const [receipt, setReceipt] = useState<RentalReceipt>();
  const status = params.get("status") || "";
  const settlement = params.get("settlement") || "";
  const due = settlement ? "" : params.get("due") || "";
  const single = params.get("view") === "machines" && !settlement;
  const view = single ? "machines" : "orders";
  const orderKey = desk.selected || "";
  const rentalId = params.get("rentalId") || "";
  const initialId = params.get("inventoryId") || "";
  const creating = !orderKey && !rentalId && !!(params.get("action") === "new" || initialId);
  const filters = { view, status, settlement, due, search, page: params.get("page") || "" };
  const { data, error, retry } = useWorkspaceData<RentalList>(`${rentals}?${new URLSearchParams(filters)}`);
  const filter = (changes: Record<string, string>) => update({ page: "", ...changes });
  const clear = () => filter({ status: "", due: "", settlement: "", search: "" });
  const billing = params.get("panel") === "settlement" || (!params.has("panel") && !!settlement);
  function close() {
    setReceipt(undefined);
    desk.close();
  }
  function saved(result: RentalReceipt) {
    setReceipt(result);
    receive(page, entryHref("rental", { ...filters, orderKey: result.orderKey, rentalId, panel: params.get("panel") || "" }));
    inventoryChanged();
  }
  return <>
    <Toolbar desk={desk} current={view} tabs={{ orders: "按订单", machines: "按设备" }}
      change={value => filter({ view: value, settlement: value === "machines" ? "" : settlement })}
      placeholder="客户、单号、SN、业务员或经手人" create={() => update({ action: "new" }, true)} clear={clear}>
      <Filter label="租赁状态" options={statusOptions} value={status} change={value => filter({ status: value })} />
      <Filter label="到期区间" options={dueOptions} value={due} change={value => filter({ due: value, settlement: "" })} />
      <Filter label="结算状态" options={settleOptions} value={settlement} change={value => filter({ settlement: value, due: "", view: "orders" })} />
    </Toolbar>
    {!data ? <RequestState error={error} retry={retry} /> : !data.total ? <div className="work-empty" role="status">
      {search || due || status || settlement ? <>没有匹配的租赁记录<button type="button" onClick={clear}>清空筛选</button></> : "暂无租赁记录"}
    </div> : <>
      <table className="work-table service-table">
        <thead><tr><th>{single ? "设备 / SN" : "客户 / 租赁单"}</th><th className="svc-extra">{single ? "客户 / 单号" : "设备 / 数量"}</th>
          <th className="svc-extra">约定到期 / 起租</th><th className="svc-extra">{single ? "逐机租金" : "整单应收"}</th><th>{single ? "履约状态" : "履约 / 结算"}</th><th>操作</th></tr></thead>
        <tbody>{data.items.map(row => <RentalRow key={single ? row.machine.id : row.orderKey} row={row} single={single} desk={desk} />)}</tbody>
      </table>
      <ListPages data={data} turn={page => update({ page: String(page) })} />
    </>}
    {orderKey || rentalId ? <RentalDetail key={rentalId || orderKey} orderKey={orderKey} rentalId={rentalId} billing={billing}
      inspect={(id, key) => update({ rentalId: id, orderKey: key, panel: "devices" })} saved={saved} close={close}
      message={receipt?.orderKey === orderKey ? `${receipt.rentalNo} · 已保存` : ""} />
      : <><DraftChanges creating={creating} />{creating && <RentalOrderForm key={initialId} initialId={initialId} close={close} saved={saved} />}</>}
  </>;
}
