import { ChevronRight, Plus } from "lucide-react";
import { usePageRoute } from "../original-home/page-route";
import { useState } from "react";
import type { Device } from "../original-home/inventory-totals";
import { beijingDate } from "./business-time";
import { updateInventory, useInventoryPreview } from "./use-inventory-preview";
import { previewStore } from "./preview-store";
import { ListSearch } from "./ListTools";
import { ActionDialog, Choice } from "./WorkControls";
import { suppliers } from "./directory-data";
import { money, parsePrice } from "./purchase-model";
import { TradeEmpty } from "./trade-controls";
import { returnLedger } from "./trade-samples";

type Candidate = Device & { supplier: string; order: string };
type ReturnOrder = typeof returnLedger[number] & { note?: string };
const ledger = previewStore<ReturnOrder[]>(returnLedger);

function ReturnRequest({ close, initial, candidates, save }: {
  close: () => void; initial?: Candidate; candidates: Candidate[]; save: (order: ReturnOrder) => void;
}) {
  const [supplier, setSupplier] = useState(initial?.supplier || suppliers[0]);
  const [codes, setCodes] = useState<string[]>(initial ? [initial.code] : []);
  const [reason, setReason] = useState("");
  const [refund, setRefund] = useState("");
  const [note, setNote] = useState("");
  const [query, setQuery] = useState("");
  const [review, setReview] = useState(false);
  const [error, setError] = useState("");
  const term = query.trim().toLowerCase();
  const selected = candidates.filter(item => codes.includes(item.code));
  const rows = review ? selected : candidates.filter(item => item.supplier === supplier
    && [item.model, item.code, item.sn, item.order].some(field => field.toLowerCase().includes(term)));
  const total = money(selected.reduce((sum, item) => sum + item.cost, 0));
  function confirm() {
    if (!reason) return setError("请选择退货原因。");
    const amount = parsePrice(refund);
    if (amount === undefined) return setError("请填写非负退款金额，最多两位小数。");
    if (selected.length !== codes.length) return setError("所选设备状态已变化，请重新选择。");
    setError("");
    if (!review) return setReview(true);
    const date = beijingDate();
    const number = `TG-${date.slice(5).replace("-", "")}-${String(ledger.read().length + 1).padStart(2, "0")}`;
    save({ number, date, supplier, reason, amount: money(amount), note, status: "退货中",
      items: selected.map(item => ({ model: item.model, sn: item.sn, order: item.order, price: money(item.cost) })) });
  }
  return <ActionDialog wide title={review ? "核对供应商退货" : "供应商退货申请"} onClose={close} footer={<>
    <span className="purchase-return-total">{codes.length} 台 · 原采购成本 ¥{total}</span>
    <button className="desk-secondary" onClick={() => review ? setReview(false) : close()}>{review ? "继续编辑" : "取消"}</button>
    <button className="button button-primary work-action" disabled={!codes.length}
      onClick={confirm}>{review ? "确认退供预览" : "核对退货"}</button>
  </>}>
    {error && <p className="stock-warning" role="alert">{error}</p>}
    {review ? <dl className="trade-summary">
      <div><dt>供应商</dt><dd>{supplier}</dd></div><div><dt>退货原因</dt><dd>{reason || "未填写"}</dd></div>
      <div><dt>退款金额</dt><dd>¥{money(Number(refund))}</dd></div>
      {note && <div className="desk-wide"><dt>退货说明</dt><dd>{note}</dd></div>}
    </dl> : <>
    <div className="desk-fields">
      <label>供应商<Choice name="供应商" label="供应商" options={Array.from(new Set([...suppliers, ...candidates.map(item => item.supplier)]))} value={supplier} onChange={value => {
        if (value === supplier) return;
        setCodes([]); setQuery(""); setSupplier(value);
      }} /></label>
      <label>退货原因<Choice label="退货原因" options={["质量问题", "规格不符", "多余库存", "其他"]} value={reason} onChange={setReason} /></label>
      <label>退款金额（元）<input inputMode="decimal" placeholder="0.00" value={refund} onChange={event => setRefund(event.target.value)} /></label>
      <label>退货说明<input placeholder="补充退货原因或说明" value={note} onChange={event => setNote(event.target.value)} /></label>
    </div>
    <div className="trade-detail-bar"><h3>选择可退供设备 · 已选 {codes.length} 台</h3>
      <ListSearch value={query} change={setQuery} placeholder="采购单号、型号、编号或 SN" />
    </div>
    <p className="desk-note">可跨采购单选择，切换供应商将清空已选设备。</p>
    </>}
    {rows.map(item => <label className="trade-line" key={item.code}>
      {!review && <input className="desk-check" type="checkbox" checked={codes.includes(item.code)}
        onChange={event => setCodes(event.target.checked ? [...codes, item.code] : codes.filter(code => code !== item.code))} />}
      <span>{item.model}<small>{item.code} · {item.sn}</small><small>{item.order} · {item.warehouse}</small></span>
      <span>¥{money(item.cost)}</span>
    </label>)}
    {!rows.length && <TradeEmpty reset={() => setQuery("")} />}
  </ActionDialog>;
}

export function SupplierReturns() {
  const { params } = usePageRoute();
  const inventory = useInventoryPreview();
  const candidates = inventory.filter(item => item.business.includes("supplierReturns"))
    .map(item => ({ ...item, supplier: item.inbound.supplier, order: item.inbound.purchaseNo }));
  const orders = ledger.useSnapshot();
  const [search, setSearch] = useState(params.get("search") || "");
  const [status, setStatus] = useState("全部");
  const [selected, setSelected] = useState<ReturnOrder>();
  const initial = candidates.find(row => row.code === params.get("inventoryId"));
  const [creating, setCreating] = useState(false);
  const [completing, setCompleting] = useState(false);
  const term = search.trim().toLowerCase();
  const rows = orders.filter(row => (status === "全部" || row.status === status) && (
    [row.number, row.supplier, row.reason].some(value => value.toLowerCase().includes(term))
    || row.items.some(item => [item.model, item.sn, item.order].some(value => value.toLowerCase().includes(term)))
  ));

  function closeRequest() {
    setCreating(false);
    if (params.has("inventoryId")) window.history.replaceState(null, "", "/sales/return");
  }

  function save(order: ReturnOrder) {
    const completed = order.status === "已完成";
    const date = completed ? beijingDate() : order.date;
    const serials = new Set(order.items.map(item => item.sn));
    updateInventory(inventory.filter(item => serials.has(item.sn)).map(item => ({ ...item,
      destination: completed ? "已退供" : "退供中", source: completed ? "完成退供" : "申请退供", from: `退供单 ${order.number}`,
      business: [], days: null, date, customStatusId: "" })));
    ledger.publish([order, ...orders.filter(row => row.number !== order.number)]);
    setCompleting(false);
    setSelected(order);
    setSearch("");
    setStatus("全部");
    closeRequest();
  }

  return <>
    <div className="work-toolbar trade-toolbar">
      <div className="work-tabs" role="group" aria-label="退货进度">
        {["全部", "退货中", "已完成"].map(value => <button key={value} type="button" aria-pressed={value === status}
          onClick={() => setStatus(value)}>{value}</button>)}
      </div>
      <ListSearch value={search} change={setSearch} placeholder="供应商、单号或 SN" />
      <button type="button" className="button button-primary work-action" onClick={() => setCreating(true)}><Plus size={17} />新建退货</button>
    </div>
    <table className="work-table trade-ledger">
      <thead><tr>
        <th>供应商 / 退货单号</th><th className="trade-extra">退货原因</th><th className="trade-date">申请日期</th>
        <th className="trade-quantity">退货数量</th><th className="trade-money">退款金额</th><th>进度</th>
      </tr></thead>
      <tbody>{rows.map(row => <tr key={row.number}>
        <td><button type="button" className="trade-open" onClick={() => setSelected(row)}>
          <strong>{row.supplier}</strong><small>{row.number}</small>
          <small className="trade-mobile">{row.items.length} 台 · ¥{row.amount}</small>
        </button></td>
        <td className="trade-extra">{row.reason}</td><td className="trade-date">{row.date}</td>
        <td className="trade-quantity">{row.items.length} 台</td><td className="trade-money">¥{row.amount}</td>
        <td>{row.status}<ChevronRight size={15} aria-hidden="true" /></td>
      </tr>)}</tbody>
    </table>
    {!rows.length && <TradeEmpty reset={() => { setSearch(""); setStatus("全部"); }} />}
    <p className="work-count" aria-live="polite">共 {rows.length} 张退货单</p>
    {(creating || initial) && <ReturnRequest key={initial?.code} initial={initial} candidates={candidates} close={closeRequest} save={save} />}
    {!initial && selected && (completing ? <ActionDialog title="完成退货" onClose={() => setCompleting(false)} footer={<>
      <button className="desk-secondary" onClick={() => setCompleting(false)}>返回核对</button>
      <button className="button button-primary work-action" onClick={() => save({ ...selected, status: "已完成" })}>确认完成退货</button>
    </>}><p className="trade-scope">{selected.number} · {selected.supplier}，共 {selected.items.length} 台，退款 ¥{selected.amount}。</p></ActionDialog>
      : <ActionDialog wide title={`退货单 ${selected.number}`} onClose={() => setSelected(undefined)}
      footer={selected.status === "退货中" && <button type="button" className="button button-primary work-action" onClick={() => setCompleting(true)}>完成退货</button>}>
      <dl className="trade-summary">
        <div><dt>供应商</dt><dd>{selected.supplier}</dd></div>
        <div><dt>退货原因</dt><dd>{selected.reason}</dd></div>
        <div><dt>退款金额</dt><dd>¥{selected.amount}</dd></div>
        {selected.note && <div><dt>退货说明</dt><dd>{selected.note}</dd></div>}
      </dl>
      <h3 className="trade-scope">{selected.date} · {selected.status} · {selected.items.length} 台</h3>
      {selected.items.map(item => <div className="trade-line" key={item.sn}>
        <span>{item.model}<small>SN {item.sn}</small></span><span>{item.order}<small>来源采购单</small></span>
        <span>¥{item.price}<small>原采购价</small></span>
      </div>)}
    </ActionDialog>)}
  </>;
}
