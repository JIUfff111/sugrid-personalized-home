import { ArrowRight, ChevronRight, Plus } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { entryHref } from "../original-home/home-entries";
import { IntentLink } from "../original-home/IntentLink";
import { devices, findDevices, warehouseOptions } from "../original-home/inventory-totals";
import { ListSearch } from "./ListTools";
import { ActionDialog, Choice } from "./WorkControls";

const [shanghai, suzhou, hangzhou] = warehouseOptions;
const stages = ["待审批", "待发运", "在途", "已签收"];
const transfers = [
  { id: "DB-1226-01", from: shanghai, to: suzhou, time: "2026-12-26 10:12:00", stage: 0, actor: "陈晓",
    model: "iPad Air 11", serials: ["IPA11M1101", "IPA11M1102", "IPA11M1103", "IPA11M1104", "IPA11M1105", "IPA11M1106"] },
  { id: "DB-1225-06", from: hangzhou, to: shanghai, time: "2026-12-25 17:46:00", stage: 2, actor: "李宁",
    model: "iPhone 16 Pro", serials: ["IP16CN1201", "IP16CN1202", "IP16CN1203"] },
  { id: "DB-1225-02", from: suzhou, to: hangzhou, time: "2026-12-25 11:22:00", stage: 1, actor: "王宁",
    model: "MacBook Air 13", serials: ["MA13SL1218", "MA13SL1219"] },
  { id: "DB-1224-01", from: shanghai, to: suzhou, time: "2026-12-24 15:20:00", stage: 3, actor: "陈晓",
    model: "ThinkPad X1 Carbon", serials: ["TPX1G0915"] },
];
type Transfer = typeof transfers[number];
const actions = [["批准申请", "拒绝申请", "取消调拨"], ["确认发运", "取消调拨"], ["确认签收"], []];

function TransferDetail({ item, close }: { item: Transfer; close: () => void }) {
  const [action, setAction] = useState("");
  return <ActionDialog title={action || item.id} onClose={close} wide footer={action ? <>
    <button className="desk-secondary" onClick={() => setAction("")}>返回详情</button>
    <button className="button button-primary work-action" onClick={close}>结束预览</button>
  </> : <>
    {item.stage === 3 && <IntentLink className="desk-secondary" href={entryHref("history", { inventoryId: "SC-1125" })}>查看流转履历</IntentLink>}
    {actions[item.stage].map((name, idx) => <button className={idx ? "desk-secondary" : "button button-primary work-action"}
      key={name} onClick={() => setAction(name)}>{name}</button>)}
  </>}>
    <div className="desk-caption"><strong>{item.from} → {item.to}</strong><small>{item.serials.length} 台</small></div>
    <p className="desk-note">{item.actor} · {item.time}{action && ` · ${item.id}`}</p>
    <ol className="transfer-stages">{stages.map((label, i) => <li aria-current={i === item.stage ? "step" : undefined} data-done={i < item.stage} key={label}>{label}</li>)}</ol>
    <h3 className="desk-lead">{item.model}</h3>
    <ul className="transfer-serials">{item.serials.map(sn => <li key={sn}>{sn}</li>)}</ul>
    {action && <p className="desk-note" role="status">本次核对涉及整张调拨单，共 {item.serials.length} 台。当前为操作预览。</p>}
  </ActionDialog>;
}

function NewTransfer({ ids, close }: { ids: string; close: () => void }) {
  const [picked, setPicked] = useState(() => devices.filter(item => ids.split(",").includes(item.code)).map(item => item.code));
  const [target, setTarget] = useState("");
  const [query, setQuery] = useState("");
  const rows = findDevices(query);
  const selected = devices.filter(item => picked.includes(item.code));
  const sources = warehouseOptions.filter(name => selected.some(item => item.warehouse === name));
  const destinations = warehouseOptions.filter(name => !sources.includes(name));
  const valid = destinations.includes(target);
  const [review, setReview] = useState(false);
  const [note, setNote] = useState("");
  return <ActionDialog wide title={review ? "核对调拨申请" : "发起调拨"} onClose={close} footer={review ? <>
    <button className="desk-secondary" onClick={() => setReview(false)}>继续编辑</button>
    <button className="button button-primary work-action" onClick={close}>结束预览</button>
  </> : <>
    <span className="desk-note">已选 {selected.length} 台 · {sources.length} 个来源仓</span>
    <button className="button button-primary work-action" disabled={!valid || !selected.length} onClick={() => setReview(true)}>核对调拨</button>
  </>}>
    {review ? <>
      {sources.map(name => <section className="transfer-group" key={name}>
        <h3 className="desk-lead">{name} → {target}</h3>
        {selected.filter(item => item.warehouse === name).map(item => <p key={item.code}>{item.model} · {item.code} · {item.sn}</p>)}
      </section>)}
      {note && <p>{note}</p>}<p className="desk-note">申请预览 · 共 {sources.length} 批，{selected.length} 台</p>
    </> : <>
      <div className="desk-fields">
        <label>调入仓<Choice label="调入仓" options={destinations} value={valid ? target : ""} onChange={setTarget} placeholder="选择目标仓库" /></label>
        <label>备注<input value={note} onChange={event => setNote(event.target.value)} placeholder="选填" /></label>
      </div>
      {!destinations.length && <p className="desk-note" role="status">所选设备已覆盖全部仓库，请移除一个来源仓的设备后再选择调入仓。</p>}
      <div className="transfer-picker"><h3 className="desk-lead">选择设备</h3><ListSearch placeholder="查找设备或 SN" value={query} change={setQuery} /></div>
      {rows.map(item => <label className="transfer-pick" key={item.code}>
        <input type="checkbox" className="desk-check" checked={picked.includes(item.code)}
          onChange={event => setPicked(event.target.checked ? [...picked, item.code] : picked.filter(code => code !== item.code))} />
        <span>{item.model}<small>{item.code} · {item.sn}</small></span><span>{item.warehouse}</span>
      </label>)}
      {!rows.length && <p className="work-empty">没有匹配的设备</p>}
    </>}
  </ActionDialog>;
}

export function Transfers() {
  const params = useSearchParams();
  const [filter, setFilter] = useState("全部");
  const [search, setSearch] = useState("");
  const selected = params.get("transferId");
  const ids = params.get("ids");
  const detail = transfers.find(row => row.id === selected);
  const results = transfers.filter(row => (filter === "全部" || stages[row.stage] === filter) &&
    [row.id, row.from, row.to, row.model, ...row.serials].some(value => value.toLowerCase().includes(search.trim().toLowerCase())));
  function open(transferId?: string) {
    const href = entryHref("transfer", { transferId: transferId || "" });
    if (transferId) window.history.pushState(null, "", href);
    else window.history.replaceState(null, "", href);
  }
  const close = () => open();
  return <>
    <div className="work-toolbar transfer-toolbar">
      <div className="work-tabs" role="group" aria-label="调拨状态">
        {["全部", ...stages].map(name => <button key={name} aria-pressed={filter === name} onClick={() => setFilter(name)}>{name}</button>)}
      </div>
      <ListSearch placeholder="筛选单号、仓库或 SN" value={search} change={setSearch} />
      <button className="button button-primary work-action" onClick={() => open("new")}><Plus size={16} />发起调拨</button>
    </div>
    <div className="transfer-list">
      {results.map(row => <button key={row.id} onClick={() => open(row.id)}>
        <span className="transfer-route">{row.from}<ArrowRight size={17} />{row.to}</span>
        <span>{row.id}<small>{row.time}</small></span>
        <span>{row.serials.length} 台<small>{row.model}</small></span>
        <span>{stages[row.stage]}<ChevronRight size={16} /></span>
      </button>)}
    </div>
    {!results.length && <div className="work-empty" role="status">没有符合条件的调拨单<button onClick={() => { setSearch(""); setFilter("全部"); }}>清空筛选</button></div>}
    {ids || selected === "new" ? <NewTransfer key={ids} ids={ids || ""} close={close} />
      : detail ? <TransferDetail item={detail} close={close} />
        : selected && <ActionDialog title="调拨单详情" onClose={close}>未找到这张调拨单。</ActionDialog>}
  </>;
}
