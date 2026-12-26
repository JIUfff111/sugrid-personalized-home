import { ChevronRight, Plus } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { devices } from "../original-home/inventory-totals";
import { ListSearch } from "./ListTools";
import { ActionDialog, Choice, ReviewDialog } from "./WorkControls";
import { suppliers } from "./directory-data";
import { StockSelection, TradeConfirmation, TradeEmpty } from "./trade-controls";
import { returnLedger } from "./trade-samples";

function ReturnRequest({ close }: { close: () => void }) {
  const [supplier, setSupplier] = useState(suppliers[0]);
  const [codes, setCodes] = useState<string[]>([]);
  return <ReviewDialog wide title="供应商退货申请" onClose={close}>
    <div className="desk-fields">
      <label>供应商<Choice name="供应商" label="供应商" options={suppliers} value={supplier} onChange={value => {
        if (value !== supplier) setCodes([]);
        setSupplier(value);
      }} /></label>
      <label>退货原因<Choice name="退货原因" label="退货原因" options={["质量问题", "规格不符", "多余库存", "其他"]} /></label>
      <label>退款金额（元）<input name="退款金额（元）" inputMode="decimal" placeholder="0.00" /></label>
      <label>退货说明<input name="退货说明" placeholder="补充退货原因或说明" /></label>
    </div>
    <h3 className="trade-scope">选择在库设备 · 已选 {codes.length} 台</h3>
    <p className="desk-note">可跨采购单选择，切换供应商将清空已选设备。</p>
    <StockSelection key={supplier} supplier={supplier} selected={codes} change={setCodes} />
    <input type="hidden" name={`退货设备（${codes.length} 台）`} value={devices.filter(item => codes.includes(item.code))
      .map(item => `${item.model} · ${item.sn}`).join("、")} />
  </ReviewDialog>;
}

export function SupplierReturns() {
  const params = useSearchParams();
  const [search, setSearch] = useState(params.get("search") || "");
  const [status, setStatus] = useState("全部");
  const [selected, setSelected] = useState<typeof returnLedger[number]>();
  const [creating, setCreating] = useState(false);
  const [completing, setCompleting] = useState(false);
  const term = search.trim().toLowerCase();
  const rows = returnLedger.filter(row => (status === "全部" || row.status === status) && (
    [row.number, row.supplier, row.reason].some(value => value.toLowerCase().includes(term))
    || row.items.some(item => [item.model, item.sn, item.order].some(value => value.toLowerCase().includes(term)))
  ));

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
    {creating && <ReturnRequest close={() => setCreating(false)} />}
    {selected && (completing ? <TradeConfirmation action="完成退货" scope={`${selected.number} · ${selected.supplier}，共 ${selected.items.length} 台，退款 ¥${selected.amount}。`}
      close={() => setCompleting(false)} /> : <ActionDialog wide title={`退货单 ${selected.number}`} onClose={() => setSelected(undefined)}
      footer={selected.status === "退货中" && <button type="button" className="button button-primary work-action" onClick={() => setCompleting(true)}>完成退货</button>}>
      <dl className="trade-summary">
        <div><dt>供应商</dt><dd>{selected.supplier}</dd></div>
        <div><dt>退货原因</dt><dd>{selected.reason}</dd></div>
        <div><dt>退款金额</dt><dd>¥{selected.amount}</dd></div>
      </dl>
      <h3 className="trade-scope">{selected.date} · {selected.status} · {selected.items.length} 台</h3>
      {selected.items.map(item => <div className="trade-line" key={item.sn}>
        <span>{item.model}<small>SN {item.sn}</small></span><span>{item.order}<small>来源采购单</small></span>
        <span>¥{item.price}<small>原采购价</small></span>
      </div>)}
    </ActionDialog>)}
  </>;
}
