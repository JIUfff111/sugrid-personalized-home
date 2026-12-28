import { ArrowRight, ChevronRight, Plus, X } from "lucide-react";
import { usePageRoute } from "../original-home/page-route";
import { useState } from "react";
import { entryHref } from "../original-home/home-entries";
import { IntentLink } from "../original-home/IntentLink";
import { warehouseOptions, type Device } from "../original-home/inventory-totals";
import { ListSearch } from "./ListTools";
import { ActionDialog, Choice } from "./WorkControls";
import { currentInventory, restocked, updateInventory, useInventoryPreview } from "./use-inventory-preview";
import { previewStore } from "./preview-store";
import { beijingDate, beijingTime } from "./business-time";

const [shanghai, suzhou, hangzhou] = warehouseOptions;
const stages = ["待审批", "待发运", "在途", "已签收"] as const;
type Stage = typeof stages[number] | "已拒绝" | "已取消";
type Unit = { model: string; sn: string; code?: string };
type Transfer = {
  id: string;
  from: string;
  to: string;
  time: string;
  stage: Stage;
  actor: string;
  note?: string;
  items: Unit[];
  historyId?: string;
};
type Batch = { from: string; items: Device[] };
const machineLimit = 200;
const batchLimit = 50;

const sampleTransfers: Transfer[] = [
  { id: "DB-1226-01", from: shanghai, to: suzhou, time: "2026-12-26 10:12:00", stage: "待审批", actor: "陈晓",
    items: ["IPA11M1101", "IPA11M1102", "IPA11M1103", "IPA11M1104", "IPA11M1105", "IPA11M1106"].map(sn => ({ model: "iPad Air 11", sn })) },
  { id: "DB-1225-06", from: hangzhou, to: shanghai, time: "2026-12-25 17:46:00", stage: "在途", actor: "李宁",
    items: ["IP16CN1201", "IP16CN1202", "IP16CN1203"].map(sn => ({ model: "iPhone 16 Pro", sn })) },
  { id: "DB-1225-02", from: suzhou, to: hangzhou, time: "2026-12-25 11:22:00", stage: "待发运", actor: "王宁",
    items: ["MA13SL1218", "MA13SL1219"].map(sn => ({ model: "MacBook Air 13", sn })) },
  { id: "DB-1224-01", from: shanghai, to: suzhou, time: "2026-12-24 15:20:00", stage: "已签收", actor: "陈晓",
    items: [{ model: "ThinkPad X1 Carbon", sn: "TPX1G0915", code: "SC-1125" }], historyId: "SC-1125" },
];

const transferLedger = previewStore(sampleTransfers);
const beforeTransfer = new Map<string, Device>();
type Step = { label: string; next: Stage; message: string };
const cancel: Step = { label: "取消调拨", next: "已取消", message: "取消后将释放本单所选设备。" };
const actions: Record<Stage, Step[]> = {
  待审批: [
    { label: "批准申请", next: "待发运", message: "批准后进入待发运，全部设备继续保留在来源仓。" },
    { label: "拒绝申请", next: "已拒绝", message: "拒绝后本单结束，所选设备将解除占用。" },
    cancel,
  ],
  待发运: [{ label: "确认发运", next: "在途", message: "确认全部设备已发出，发运后仅可签收。" }, cancel],
  在途: [{ label: "确认签收", next: "已签收", message: "确认目标仓已验收全部设备，签收后本单结束。" }],
  已签收: [], 已拒绝: [], 已取消: [],
};

function UnitList({ items }: { items: Unit[] }) {
  return <ul className="transfer-units">{items.map(item => <li key={item.sn}>
    <span>{item.model}{item.code && <small>{item.code}</small>}</span><span>{item.sn}</span>
  </li>)}</ul>;
}

function TransferDetail({ item, close, advance }: { item: Transfer; close: () => void; advance: (step: Step) => void }) {
  const [action, setAction] = useState<Step>();
  const back = () => setAction(undefined);
  const position = stages.findIndex(stage => stage === item.stage);
  const available = actions[item.stage];
  const stopped = position < 0;
  return <ActionDialog title={action ? `${action.label} · ${item.id}` : item.id} onClose={action ? back : close} wide footer={action ? <>
    <button className="desk-secondary" onClick={back}>返回详情</button>
    <button className="button button-primary work-action" onClick={() => { advance(action); back(); }}>确认</button>
  </> : <>
    {item.historyId && <IntentLink className="desk-secondary" href={entryHref("history", { inventoryId: item.historyId })}>查看流转履历</IntentLink>}
    {!available.length && <button className="desk-secondary" onClick={close}>返回列表</button>}
    {available.map((step, index) => <button className={index ? "desk-secondary" : "button button-primary work-action"}
      key={step.next} onClick={() => setAction(step)}>{step.label}</button>)}
  </>}>
    <div className="desk-caption transfer-summary"><strong>{item.from} → {item.to}</strong><small>{item.items.length} 台</small></div>
    <p className="desk-note">{item.actor} · {item.time}</p>
    {item.note && <p className="transfer-remark">备注　{item.note}</p>}
    {stopped ? <p className="transfer-stopped" role="status">{item.stage} · 已解除设备占用</p> :
      <ol className="transfer-stages" aria-live="polite">{stages.map((label, i) =>
        <li aria-current={i === position ? "step" : undefined} data-done={i < position} key={label}>{label}</li>)}</ol>}
    {action && <p className="transfer-intent" role="status">整单 {item.items.length} 台。{action.message}操作仅在当前页面演示。</p>}
    <h3 className="desk-lead">设备明细</h3>
    <UnitList items={item.items} />
  </ActionDialog>;
}

function blockReason(device: Device | undefined, active: Map<string, string>) {
  if (!device) return "未找到设备档案";
  if (!warehouseOptions.includes(device.warehouse)) return "来源仓缺失或已停用";
  const transfer = active.get(device.sn);
  if (transfer) return `调拨占用 · ${transfer}`;
  if (device.reservation) return `售后预留 · ${device.reservation}`;
  if (device.business.includes("transfers")) return "";
  return `${device.customStatusId || device.destination} · 暂不可调拨`;
}

type CreateProps = {
  ids: string;
  transfers: Transfer[];
  close: () => void;
  create: (batches: Batch[], target: string, note: string) => void;
};

function NewTransfer({ ids, transfers, close, create }: CreateProps) {
  const inventory = useInventoryPreview();
  const [picked, setPicked] = useState(() => {
    const known = new Map(inventory.map(item => [item.code.toUpperCase(), item.code]));
    const codes = ids.split(",").map(code => code.trim()).filter(Boolean);
    return Array.from(new Set(codes.map(code => known.get(code.toUpperCase()) ?? code)));
  });
  const [target, setTarget] = useState("");
  const [query, setQuery] = useState("");
  const [review, setReview] = useState(false);
  const [note, setNote] = useState("");
  const active = new Map<string, string>();
  for (const order of transfers) {
    if (actions[order.stage].length) order.items.forEach(item => active.set(item.sn, order.id));
  }
  const selection = picked.map(code => {
    const device = inventory.find(item => item.code === code);
    return { code, device, reason: blockReason(device, active) };
  });
  const blocked = selection.filter(item => item.reason).length;
  const selected = selection.flatMap(item => item.device ? [item.device] : []);
  const batches = warehouseOptions.map(from => ({ from, items: selected.filter(device => device.warehouse === from) }))
    .filter(batch => batch.items.length);
  const destinations = warehouseOptions.filter(name => !batches.some(batch => batch.from === name));
  const problem = picked.length > machineLimit ? `每次最多调拨 ${machineLimit} 台，请移除超出的设备。`
    : batches.length > batchLimit ? `一次最多申请 ${batchLimit} 批，请减少来源仓。`
    : blocked ? `有 ${blocked} 台不可调拨，请先移除。`
    : !destinations.length ? "已选设备覆盖全部仓库，请移除一个来源仓的设备。" : "";
  const valid = !problem && picked.length > 0 && destinations.includes(target);
  const term = query.trim().toLowerCase();
  const rows = inventory.filter(item => {
    if (picked.includes(item.code)) return false;
    if (!term) return item.destination === "在库" || item.business.includes("transfers");
    return [item.model, item.code, item.sn, item.spec, item.from, item.type, item.brand, item.remarks]
      .some(value => value.toLowerCase().includes(term));
  });
  const edit = () => setReview(false);
  return <ActionDialog wide title={review ? "核对调拨申请" : "发起调拨"} onClose={review ? edit : close} footer={review ? <>
    <button className="desk-secondary" onClick={edit}>继续编辑</button>
    <button className="button button-primary work-action" disabled={!valid} onClick={() => create(batches, target, note.trim())}>生成 {batches.length} 张申请</button>
  </> : <>
    <span className="desk-note transfer-count" role="status">已选 {picked.length} 台 · {batches.length} 个来源仓</span>
    <button className="button button-primary work-action" disabled={!valid} onClick={() => setReview(true)}>核对调拨</button>
  </>}>
    {review ? <>
      <p className="desk-note">共 {batches.length} 批，{picked.length} 台。每个来源仓生成一张申请，仅在当前页面演示。</p>
      {note.trim() && <p className="transfer-remark">备注　{note.trim()}</p>}
      {batches.map(batch => <section className="transfer-group" key={batch.from}>
        <div className="desk-caption transfer-summary"><strong>{batch.from} → {target}</strong><small>{batch.items.length} 台</small></div>
        <UnitList items={batch.items} />
      </section>)}
    </> : <>
      <div className="desk-fields">
        <label>调入仓<Choice label="调入仓" options={destinations} value={target} onChange={setTarget} placeholder="选择目标仓库" /></label>
        <label>备注<input value={note} onChange={event => setNote(event.target.value)} placeholder="选填" /></label>
      </div>
      {!!selection.length && <section className="transfer-selection">
        <h3 className="desk-lead">调拨清单</h3>
        {problem && <p role="alert" className="transfer-warning">{problem}</p>}
        {selection.map(({ code, device, reason }) => <div className="transfer-item" key={code}>
          <span>{device?.model || code}{device && <small>{code} · {device.sn}</small>}</span>
          <span>{device?.warehouse}{reason && <small className="transfer-warning">{reason}</small>}</span>
          <button aria-label={`移除 ${code}`} onClick={() => setPicked(picked.filter(id => id !== code))}><X size={15} />移除</button>
        </div>)}
      </section>}
      <div className="transfer-picker"><h3 className="desk-lead">添加设备</h3><ListSearch placeholder="查找型号、编号或 SN" value={query} change={setQuery} /></div>
      {rows.map(item => {
        const reason = blockReason(item, active);
        return <button className="transfer-item" key={item.code} disabled={!!reason || picked.length >= machineLimit}
          onClick={() => {
            if (target === item.warehouse) setTarget("");
            setPicked([...picked, item.code]);
          }}>
          <span>{item.model}<small>{item.code} · {item.sn}</small></span>
          <span>{item.warehouse}{reason && <small>{reason}</small>}</span>
          {!reason && <Plus size={16} aria-hidden />}
        </button>;
      })}
      {!rows.length && <p className="desk-note" role="status">没有其他匹配的设备</p>}
    </>}
  </ActionDialog>;
}

export function Transfers() {
  const { params } = usePageRoute();
  const transfers = transferLedger.useSnapshot();
  const [filter, setFilter] = useState("全部");
  const [search, setSearch] = useState(params.get("search") || params.get("sn") || "");
  const [notice, setNotice] = useState("");
  const selected = params.get("transferId");
  const ids = params.get("ids");
  const detail = transfers.find(row => row.id === selected);
  const term = search.trim().toLowerCase();
  const results = transfers.filter(row => (filter === "全部" || row.stage === filter) &&
    [row.id, row.from, row.to, row.note, ...row.items.flatMap(item => [item.model, item.sn, item.code])]
      .some(value => value?.toLowerCase().includes(term)));

  function open(transferId?: string) {
    const href = entryHref("transfer", { transferId: transferId || "" });
    if (transferId) window.history.pushState(null, "", href);
    else window.history.replaceState(null, "", href);
  }
  const close = () => open();

  function create(batches: Batch[], to: string, note: string) {
    const time = beijingTime();
    const prefix = `DB-${time.slice(5, 10).replace("-", "")}-`;
    const latest = Math.max(0, ...transfers.filter(item => item.id.startsWith(prefix)).map(item => Number(item.id.slice(prefix.length))));
    const created = batches.map<Transfer>(({ from, items }, index) => ({
      id: `${prefix}${String(latest + index + 1).padStart(2, "0")}`,
      stage: "待审批", actor: "陈晓", time, from, to, items, note,
    }));
    updateInventory(batches.flatMap((batch, index) => batch.items.map(item => {
      beforeTransfer.set(item.code, item);
      return { ...item, reservation: created[index].id, business: [] };
    })));
    transferLedger.publish([...created, ...transfers]);
    setFilter("全部");
    setSearch("");
    setNotice(`已生成 ${created.length} 张待审批申请，刷新后恢复演示数据。`);
    close();
  }

  function advance(item: Transfer, step: Step) {
    if (!actions[item.stage].includes(step)) return;
    const from = `调拨单 ${item.id}`;
    const units = currentInventory().filter(row => row.reservation === item.id || row.destination === "调拨在途" && row.from === from);
    if (step.next === "在途") {
      const date = beijingDate();
      updateInventory(units.map(row => ({ ...row, from, source: "调拨发运", date,
        destination: "调拨在途", days: null, reservation: "", customStatusId: "", business: [] })));
    } else if (step.next === "已签收") {
      updateInventory(units.map(row => restocked(row, "调拨签收", from, item.to)));
    } else if (step.next === "已拒绝" || step.next === "已取消") {
      updateInventory(units.map(row => beforeTransfer.get(row.code) ?? row));
    }
    if (step.next !== "待发运") units.forEach(row => beforeTransfer.delete(row.code));
    transferLedger.publish(transfers.map(row => row === item ? { ...row, stage: step.next } : row));
    if (filter !== "全部") setFilter(step.next);
    setNotice(`${item.id} · ${step.next}，刷新后恢复演示数据。`);
  }

  return <>
    <div className="work-toolbar transfer-toolbar">
      <div className="work-tabs" role="group" aria-label="调拨状态">
        {["全部", ...stages, "已拒绝", "已取消"].map(name => <button key={name} aria-pressed={filter === name} onClick={() => setFilter(name)}>{name}</button>)}
      </div>
      <ListSearch placeholder="筛选单号、仓库或 SN" value={search} change={setSearch} />
      <button className="button button-primary work-action" onClick={() => open("new")}><Plus size={16} />发起调拨</button>
    </div>
    {notice && <p role="status" className="desk-note transfer-notice">{notice}<button aria-label="关闭操作提示" onClick={() => setNotice("")}><X size={15} /></button></p>}
    <div className="transfer-list">
      {results.map(row => <button key={row.id} onClick={() => open(row.id)}>
        <span className="transfer-route">{row.from}<ArrowRight size={17} />{row.to}</span>
        <span>{row.id}<small>{row.time}</small></span>
        <span>{row.items.length} 台<small>{row.items[0].model}{row.items.some(item => item.model !== row.items[0].model) && " 等"}</small></span>
        <span>{row.stage}<ChevronRight size={16} /></span>
      </button>)}
    </div>
    {!results.length && <div className="work-empty" role="status">没有符合条件的调拨单<button onClick={() => { setSearch(""); setFilter("全部"); }}>清空筛选</button></div>}
    {ids || selected === "new" ? <NewTransfer key={ids} ids={ids || ""} transfers={transfers} close={close} create={create} />
      : detail ? <TransferDetail key={detail.id} item={detail} close={close} advance={step => advance(detail, step)} />
        : selected && <ActionDialog title="调拨单详情" onClose={close}>未找到这张调拨单。</ActionDialog>}
  </>;
}
