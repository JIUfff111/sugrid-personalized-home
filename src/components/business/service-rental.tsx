import { useEffect, useState } from "react";
import { CheckCircle2, X } from "lucide-react";
import type { RentalList } from "@/modules/rentals/read";
import { dueLabels, rentalLabels } from "@/modules/rentals/terms";
import { entryHref } from "../original-home/home-entries";
import { IntentLink } from "../original-home/IntentLink";
import { usePageRoute } from "../original-home/page-route";
import { inventoryChanged, useWorkspaceData } from "../original-home/use-workspace-data";
import { usePageChanges, useWorkPages } from "../original-home/WorkPages";
import { CopyValue } from "./CopyValue";
import { RequestState } from "./InventoryRequest";
import { ListPages } from "./ListTools";
import { CollectionOverview, RentalStatement } from "./RentalCollections";
import { RentalDetail } from "./RentalDetail";
import { RentalOrderForm, rentals, type RentalReceipt } from "./RentalOrderForm";
import { money } from "./sale-entry";
import { Filter, Toolbar, useDesk } from "./service-actions";
import { DialogFlow } from "./WorkControls";

const statusOptions = { "": "全部履约", ...rentalLabels, closed: "已结束" };
const dueOptions = { "": "设备到期日", overdue: "设备已逾期", today: dueLabels.today, soon: dueLabels.soon };
const settleOptions = { "": "全部结算", receipts: "结束待收款", pending: "结束待结算", completed: "订单完结" };

function MachineList({ data, desk }: { data: RentalList; desk: ReturnType<typeof useDesk> }) {
  return <table className="work-table service-table">
    <thead><tr><th>设备 / SN</th><th className="svc-extra">客户 / 单号</th>
      <th className="svc-extra">约定到期 / 起租</th><th className="svc-extra">逐机租金</th><th>履约状态</th><th>操作</th></tr></thead>
    <tbody>{data.items.map(({ machine, rentalNo, customerName, orderKey }) => {
      const href = desk.href(orderKey, { rentalId: machine.id, panel: "devices" });
      return <tr key={machine.id} data-selected={desk.params.get("rentalId") === machine.id}>
        <td><IntentLink className="desk-item" href={href}>{machine.model}</IntentLink>
          <small><CopyValue label="SN" value={machine.sn} /></small>
          <small className="svc-compact">{customerName}<time>{machine.endDate}</time>{money(machine.amount)}</small></td>
        <td className="svc-extra">{customerName}<small><CopyValue label="租赁单号" value={rentalNo} /></small></td>
        <td className="svc-extra svc-date">{machine.endDate}<small>{machine.startDate}</small></td>
        <td className="svc-extra">{money(machine.amount)}<small>押金 {money(machine.deposit)}</small></td>
        <td>{rentalLabels[machine.status]}<small className={["overdue", "today"].includes(machine.due) ? "svc-attention" : undefined}>
          {dueLabels[machine.due] || machine.returnDate || machine.warehouseName}</small></td>
        <td><IntentLink className="svc-link" href={href}>办理</IntentLink></td>
      </tr>;
    })}</tbody>
  </table>;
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
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 5500);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const status = params.get("status") || "";
  const settlement = params.get("settlement") || "";
  const due = settlement ? "" : params.get("due") || "";
  const single = params.get("view") === "machines" && !settlement;
  const collection = single ? "" : params.get("collection") || "";
  const showPayments = !single && params.get("showPayments") === "1" ? "1" : "";
  const view = single ? "machines" : "orders";
  const orderKey = desk.selected || "";
  const rentalId = params.get("rentalId") || "";
  const initialId = params.get("inventoryId") || "";
  const creating = !orderKey && !rentalId && !!(params.get("action") === "new" || initialId);
  const filters = { view, status, settlement, due, collection, showPayments, search, page: params.get("page") || "" };
  const { data, error, retry } = useWorkspaceData<RentalList>(`${rentals}?${new URLSearchParams(filters)}`);
  const filter = (changes: Record<string, string>) => update({ page: "", ...changes });
  const clear = () => filter({ status: "", due: "", settlement: "", collection: "", search: "" });
  const panel = params.get("panel");
  const quick = orderKey && !rentalId && (panel === "payment" || panel === "refund") ? panel : undefined;
  const billing = !!quick || panel === "settlement" || (!panel && !!settlement);
  function close() {
    setReceipt(undefined);
    desk.close();
  }
  function saved(result: RentalReceipt) {
    if (quick) {
      const account = result.settlement;
      const remaining = account.refundDueAmount ? `待退 ${money(account.refundDueAmount)}` : `待收 ${money(account.outstandingAmount)}`;
      setNotice(`${result.rentalNo} · ${quick === "payment" ? "收款" : "退款"}已登记，净实收 ${money(account.paidAmount)}，${remaining}`);
      receive(page, entryHref("rental", filters));
    } else {
      setReceipt(result);
      receive(page, entryHref("rental", { ...filters, orderKey: result.orderKey, rentalId, panel: panel || "" }));
    }
    inventoryChanged();
  }
  return <>
    <div className="rental-tools">
      <Toolbar desk={desk} current={view} tabs={{ orders: "按订单", machines: "按设备" }}
        change={value => { if (value !== view) filter({ view: value, settlement: "", collection: "" }); }}
        placeholder="客户、电话、单号、SN 或经办人" create={() => update({ action: "new" }, true)} clear={clear}>
        <Filter label="租赁状态" options={statusOptions} value={status} change={value => filter({ status: value })} />
        <Filter label="设备到期日" options={dueOptions} value={due} change={value => filter({ due: value, settlement: "" })} />
        <Filter label="结算状态" options={settleOptions} value={settlement} change={value => filter({ settlement: value, due: "", view: "orders" })} />
      </Toolbar>
    </div>
    {!single && <CollectionOverview data={data} value={collection || "all"} expanded={!!showPayments}
      toggle={() => update({ showPayments: showPayments ? "" : "1" })}
      change={value => filter({ collection: value === "all" ? "" : value })} />}
    {!data ? <RequestState error={error} retry={retry} /> : !data.total ? <div className="work-empty" role="status">
      {search || due || status || settlement || collection ? <>没有匹配的租赁记录<button type="button" onClick={clear}>清空筛选</button></> : "暂无租赁记录"}
    </div> : <>
      {single ? <MachineList data={data} desk={desk} /> : <section aria-label="租赁订单收款明细">
        {data.items.map(row => <RentalStatement key={row.orderKey} row={row} desk={desk} />)}
      </section>}
      <ListPages data={data} turn={page => update({ page: String(page) })} />
    </>}
    {notice && !orderKey && !creating && <div className="rent-notice" role="status"><CheckCircle2 size={17} aria-hidden />{notice}
      <button type="button" aria-label="关闭收款提示" onClick={() => setNotice("")}><X size={16} /></button>
    </div>}
    {orderKey || rentalId ? <DialogFlow><RentalDetail key={`${rentalId || orderKey}:${quick || ""}`} orderKey={orderKey}
      rentalId={rentalId} billing={billing} quick={quick} inspect={(id, key) => update({ rentalId: id, orderKey: key, panel: "devices" })}
      saved={saved} close={close} refreshList={retry} message={receipt?.orderKey === orderKey ? `${receipt.rentalNo} · 已保存` : ""} /></DialogFlow>
      : <><DraftChanges creating={creating} />{creating && <RentalOrderForm key={initialId} initialId={initialId} close={close} saved={saved} />}</>}
  </>;
}
