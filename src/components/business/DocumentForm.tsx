import { ArrowRight, History, RotateCcw, Trash2, X } from "lucide-react";
import { usePageRoute } from "../original-home/page-route";
import { useId, useState } from "react";
import { usePageChanges, useWorkPages } from "../original-home/WorkPages";
import { entryHref } from "../original-home/home-entries";
import { IntentLink } from "../original-home/IntentLink";
import { channelsChanged, inventoryChanged, useWorkspaceData } from "../original-home/use-workspace-data";
import type { SaleDesk, SaleReceipt } from "@/modules/sales/types";
import { requestData } from "@/lib/workspace-api";
import { useOperation } from "./use-operation";
import { DateField } from "./DateField";
import { RecentSales } from "./SaleDetail";
import { ActionDialog, Choice } from "./WorkControls";
import { CopyValue } from "./CopyValue";
import { beijingDate, validDate } from "./business-time";
import { addDevices, lineProfit, money, saleLookup, saleRequest, saleTotals, validPrice, type SaleLine as Line, type SaleHeader as Header } from "./sale-entry";
import { StockPicker } from "./StockPicker";

function ConfigEditor({ line, close, apply }: { line: Line; close: () => void; apply: (change?: Line["change"]) => void }) {
  const { ram: originalRam, storage: originalStorage } = line.item;
  const [ram, setRam] = useState(line.change?.ram ?? originalRam);
  const [storage, setStorage] = useState(line.change?.storage ?? originalStorage);
  const changed = ram.trim() !== originalRam || storage.trim() !== originalStorage;
  return <ActionDialog title="出库前变更配置" onClose={close} footer={<>
    {line.change && <button className="trade-delete" onClick={() => apply()}>恢复原配置</button>}
    <button className="desk-secondary" onClick={close}>取消</button>
    <button className="button button-primary work-action" disabled={(!storage.trim() && !!originalStorage) || (!ram.trim() && !!originalRam)}
      onClick={() => apply(changed ? { ram: ram.trim(), storage: storage.trim() } : undefined)}>应用配置</button>
  </>}>
    <p className="trade-scope">{line.item.model} · {line.item.sn}</p>
    <p className="trade-scope">原配置　{line.item.config}</p>
    <div className="desk-fields">
      <label>新内存<input value={ram} maxLength={64} placeholder="如 16 GB" onChange={event => setRam(event.target.value)} /></label>
      <label>新硬盘<input value={storage} maxLength={64} placeholder="如 1 TB" onChange={event => setStorage(event.target.value)} /></label>
    </div>
  </ActionDialog>;
}

function SaleReview({ header, channelName, lines, close, finish, history, succeeded }: {
  header: Header; channelName: string; lines: Line[]; close: () => void; finish: () => void;
  history: (id: string) => void; succeeded: () => void;
}) {
  const [receipt, setReceipt] = useState<SaleReceipt>();
  const operation = useOperation<SaleReceipt>();
  const { amount, cost, profit } = saleTotals(lines);
  const details = operation.details;
  const affected = details && typeof details === "object" && "inventoryId" in details ? details.inventoryId : undefined;
  const channelChanged = !!details && typeof details === "object" && "kind" in details && details.kind === "channel_changed";
  function edit() {
    if (channelChanged) channelsChanged();
    close();
  }
  async function confirm() {
    const result = await operation.submit("/api/sales", "POST", saleRequest(header, lines, channelName));
    if (!result) return;
    setReceipt(result);
    succeeded();
    inventoryChanged();
  }
  return <ActionDialog wide title={receipt ? `已出库 · ${receipt.recordNo}` : "核对销售单"} copyNumber={receipt?.recordNo}
    onClose={() => { if (!operation.locked) (receipt ? finish : edit)(); }} footer={receipt ? <>
    <button className="desk-secondary" onClick={() => history(receipt.id)}>出库历史</button>
    <IntentLink className="desk-secondary" href={entryHref("records", { recordId: receipt.id, view: "orders" })} onNavigate={finish}>查看销售记录</IntentLink>
    <button className="button button-primary work-action" onClick={finish}>开下一单</button>
  </> : <>
    <button className="desk-secondary" disabled={operation.locked} onClick={edit}>{channelChanged ? "重新核对渠道" : "继续编辑"}</button>
    <button className="button button-primary work-action" disabled={operation.busy || channelChanged} onClick={confirm}>
      {operation.busy ? "正在提交…" : operation.retrying ? "重试原请求" : "确认出库"}
    </button>
  </>}>
    {operation.error && <p className="sale-warning" role="alert">{operation.error}</p>}
    <dl className="trade-summary">
      <div><dt>销售渠道</dt><dd>{receipt?.saleChannel ?? channelName}</dd></div><div><dt>订单号</dt><dd><CopyValue label="销售订单号" value={header.number} /></dd></div>
      <div><dt>销售日期</dt><dd>{header.date}</dd></div><div><dt>成交金额</dt><dd>{money(receipt?.totalAmount ?? amount)}</dd></div>
      <div><dt>出库成本</dt><dd>{money(receipt?.totalCost ?? cost)}</dd></div><div><dt>预计毛利</dt><dd>{money(receipt?.totalProfit ?? profit)}</dd></div>
    </dl>
    <h3 className="trade-scope">出库 {lines.length} 台 · <CopyValue label="物流单号" value={header.tracking} fallback="未填写物流单号" /></h3>
    {header.remark && <p className="desk-note">{header.remark}</p>}
    {lines.map(line => {
      const { item, price, note, change } = line;
      return <div key={item.id} className="trade-line sale-detail-line">
        <span>{item.product} <CopyValue label="设备编号" value={item.itemNumber} /><small><CopyValue label="SN" value={item.sn} /> · {item.warehouseName}</small><small>{item.config}</small>
          {change && <small>出库前变更为　内存 {change.ram} · 硬盘 {change.storage}</small>}
          {note && <small>备注　{note}</small>}
          {affected === item.id && <strong className="sale-warning">请返回核对这台设备</strong>}
        </span>
        <span>{money(Number(price))}<small>成本 {money(item.purchasePrice)}</small><small>毛利 {money(lineProfit(line))}</small></span>
      </div>;
    })}
  </ActionDialog>;
}

function BulkPrice({ count, close, apply }: { count: number; close: () => void; apply: (price: string) => void }) {
  const [price, setPrice] = useState("");
  return <ActionDialog title="批量填价" onClose={close} footer={<>
    <button onClick={close} className="desk-secondary">取消</button>
    <button disabled={!validPrice(price)} className="button button-primary work-action" onClick={() => apply(price)}>应用到 {count} 台</button>
  </>}>
    <p className="trade-scope">仅填充 {count} 台空白售价，已填写的价格将保留。</p>
    <div className="desk-fields"><label className="desk-wide">统一成交价（元）<input inputMode="decimal" placeholder="0.00" value={price} onChange={event => setPrice(event.target.value)} /></label></div>
  </ActionDialog>;
}

export function DocumentForm() {
  const { params } = usePageRoute();
  const ids = [...new Set([params.get("inventoryId") || "", ...(params.get("ids") || "").split(",")].filter(Boolean))];
  const result = useWorkspaceData<SaleDesk>(saleLookup("inventoryId", ids, false));
  // Keep the editor mounted and its original selection intact while reloading catalogs.
  const [initial, setInitial] = useState<SaleDesk>();
  if (!initial && result.data) setInitial(result.data);
  return <>
    {result.error && <div className="work-empty" role="alert">{result.error}<button onClick={result.retry}>重新读取</button></div>}
    {!initial && result.loading && <div className="work-empty" role="status">正在读取销售渠道和设备…</div>}
    {initial && <SaleEditor initial={initial} desk={result.data} seeded={ids.length > 0} />}
  </>;
}

function SaleEditor({ initial, desk, seeded }: { initial: SaleDesk; desk?: SaleDesk; seeded: boolean }) {
  const { params } = usePageRoute();
  const { resume } = useWorkPages();
  const priceId = useId();
  const latest = desk?.records[0];
  const channels = desk?.channels.filter(row => row.status === "active") ?? [];
  const channelId = params.get("channelId") || initial.channels.find(row => row.channelName === params.get("channel"))?.id || "";
  const fresh = { channelId, date: beijingDate(), number: "", tracking: "", remark: "" };
  const [header, setHeader] = useState<Header>(fresh);
  const [baseline, setBaseline] = useState<Header>(fresh);
  const [lines, setLines] = useState<Line[]>(() => addDevices([], seeded ? initial.items : []));
  const [removed, setRemoved] = useState<{ line: Line; index: number }>();
  const [editing, setEditing] = useState<Line>();
  const [error, setError] = useState(() => initial.rejected.map(row => row.reason).join("，"));
  const [pending, setPending] = useState(0);
  const [complete, setComplete] = useState(false);
  const [round, setRound] = useState(0);
  const [reviewChannel, setReviewChannel] = useState("");
  const channel = channels.find(item => item.id === header.channelId);
  const [dialog, setDialog] = useState<"history" | "clear" | "review" | "price">();
  const [recent, setRecent] = useState<string>();
  const history = params.get("history");
  usePageChanges(!complete && (pending > 0 || lines.length > 0 || Object.keys(baseline).some(key => header[key as keyof Header] !== baseline[key as keyof Header])));
  const selected = lines.map(line => line.item.id);
  const { amount, cost, profit } = saleTotals(lines);
  const incomplete = lines.filter(line => !validPrice(line.price));
  const blanks = incomplete.filter(line => !line.price.trim()).length;
  const close = () => setDialog(undefined);

  function updateHeader(changes: Partial<Header>) {
    setHeader({ ...header, ...changes });
    setError("");
  }
  function updateLine(target: Line, changes: Partial<Line>) {
    setLines(lines.map(line => line === target ? { ...line, ...changes } : line));
    setError("");
  }
  function reset() {
    setLines([]);
    setRemoved(undefined);
    setComplete(false);
    setRound(value => value + 1);
    const empty = { ...fresh, channelId: header.channelId };
    setHeader(empty);
    setBaseline(empty);
    setError("");
    close();
  }
  function showHistory(number: string) {
    setRecent(number);
    setDialog("history");
  }
  async function refreshLines() {
    setPending(count => count + 1);
    try {
      const latest = new Map<string, Line["item"]>();
      for (let i = 0; i < selected.length; i += 100) {
        const result = await requestData<SaleDesk>(saleLookup("inventoryId", selected.slice(i, i + 100)));
        result.items.forEach(item => latest.set(item.id, item));
      }
      const unavailable = lines.filter(line => !latest.has(line.item.id));
      setLines(current => current.map(line => {
        const item = latest.get(line.item.id);
        if (!item) return line;
        const same = item.ram === line.item.ram && item.storage === line.item.storage;
        return { ...line, item, change: same ? line.change : undefined };
      }));
      setError(unavailable.length ? `已失去销售资格，请移除 ${unavailable.map(row => row.item.sn).join("、")}`
        : "已更新成本与设备信息，请再次核对。原配置有变化的设备需重新改配。");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "读取失败，请重试");
    } finally {
      setPending(count => count - 1);
    }
  }
  function check() {
    if (!channel) return setError("请选择销售渠道。");
    if (!header.number.trim()) return setError("请填写销售订单号。");
    if (!validDate(header.date)) return setError("请填写有效的销售日期。");
    if (incomplete.length) {
      document.getElementById(`${priceId}-${incomplete[0].item.id}`)?.focus();
      return setError(`请核对 ${incomplete.length} 台设备的成交价，可填 0 元，最多两位小数。`);
    }
    setReviewChannel(channel.channelName);
    setDialog("review");
  }

  return <div className="sale-document">
    <div className="sale-intro">
      <h2 className="desk-lead">销售单</h2>
      {latest && <button className="work-tool sale-last" onClick={() => showHistory(latest.id)}>
        最近出库 {latest.recordNo}{latest.status === "cancelled" && " · 已撤销"}
      </button>}
      <button className="work-tool" onClick={() => setDialog("history")}><History size={16} />出库历史</button>
      <IntentLink href={resume("records")} className="work-tool">销售记录<ArrowRight size={15} /></IntentLink>
    </div>
    <div className="desk-fields sale-head">
      <label>销售渠道<Choice value={channel?.channelName || ""} label="销售渠道" options={channels.map(item => item.channelName)}
        placeholder={header.channelId && desk ? "请重选渠道" : "选择销售渠道"}
        onChange={name => updateHeader({ channelId: channels.find(item => item.channelName === name)?.id || "" })} /></label>
      <label>销售订单号<input value={header.number} onChange={event => updateHeader({ number: event.target.value })} placeholder="输入订单号" /></label>
      <label>销售日期<DateField label="销售日期" value={header.date} onChange={date => updateHeader({ date })} /></label>
      <label>物流单号<input value={header.tracking} onChange={event => updateHeader({ tracking: event.target.value })} placeholder="选填" /></label>
      <label>整单备注<input value={header.remark} onChange={event => updateHeader({ remark: event.target.value })} placeholder="选填" /></label>
    </div>
    {desk && !channels.length && <div className="sale-undo">当前没有启用的销售渠道<IntentLink className="work-tool" href={entryHref("channels")}>新增销售渠道</IntentLink></div>}
    <StockPicker key={round} suggestions={seeded ? undefined : desk} warehouses={desk?.warehouses ?? initial.warehouses} selected={selected}
      onPending={delta => setPending(count => count + delta)} add={items => {
        setLines(current => addDevices(current, items));
        setRemoved(undefined);
        setError(items.some(item => selected.includes(item.id)) ? "已在本单的设备保留原售价。" : "");
      }} />
    {removed && <div className="sale-undo" role="status">已移除 {removed.line.item.sn}
      <button className="work-tool" onClick={() => {
        setLines([...lines.slice(0, removed.index), removed.line, ...lines.slice(removed.index)]);
        setRemoved(undefined);
      }}><RotateCcw size={14} />撤销</button>
    </div>}
    {lines.length > 0 && <>
      <div className="sale-line-table" aria-label="出库明细">
        <div className="sale-row sale-row-heading">
          <span>设备 / 出库配置</span><span>SN / 编号</span><span>出库仓 / 成本</span><span>成交价（元）</span><span>设备备注</span><span />
        </div>
        {lines.map((line, index) => {
          const { item, price, note, change } = line;
          return <div className="sale-row" key={item.id}>
            <div className="sale-name"><strong>{item.product}</strong>
              <button type="button" aria-label={`变更配置 ${item.sn}`} onClick={() => setEditing(line)}>
                {change ? `${change.ram} · ${change.storage}` : item.config} <span>{change ? "已改配" : "改配"}</span>
              </button>
            </div>
            <div className="sale-identity"><CopyValue label="SN" value={item.sn} />{item.itemNumber && <small><CopyValue label="设备编号" value={item.itemNumber} /></small>}</div>
            <div className="sale-warehouse">{item.warehouseName}<small>成本 {money(item.purchasePrice)}</small></div>
            <label className="sale-value"><span>成交价（元）</span><input id={`${priceId}-${item.id}`} value={price} inputMode="decimal" aria-label={`成交价 ${item.sn}`}
              aria-invalid={price !== "" && !validPrice(price)} placeholder="0.00" onChange={event => updateLine(line, { price: event.target.value })}
              onKeyDown={event => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                const next = lines[index + 1];
                if (next) document.getElementById(`${priceId}-${next.item.id}`)?.focus();
              }} />
              {price && <small>{validPrice(price) ? `毛利 ${money(lineProfit(line))}` : "请检查价格"}</small>}
            </label>
            <label className="sale-memo"><span>设备备注</span><input value={note} aria-label={`备注 ${item.sn}`} placeholder="选填" onChange={event => updateLine(line, { note: event.target.value })} /></label>
            <button className="icon-button" aria-label={`移除 ${item.sn}`} onClick={() => {
              setRemoved({ line, index });
              setLines(lines.filter(row => row !== line));
              setError("");
            }}><X size={16} /></button>
          </div>;
        })}
      </div>
    </>}
    {lines.length > 0 && <div className="sale-undo"><button className="work-tool" disabled={pending > 0} onClick={refreshLines}>重新读取设备信息</button></div>}
    <footer className="sale-footer">
      {error && <p role="alert" className="sale-warning">{error}</p>}
      <div className="sale-totals" aria-live="polite">
        <strong>{lines.length} 台</strong>
        <span>{incomplete.length ? "已填" : "合计"} <strong>{money(amount)}</strong></span>
        <span>成本 {money(cost)}</span><span>毛利 {incomplete.length ? "—" : money(profit)}</span>
      </div>
      <div className="desk-actions">
        {lines.length > 0 && <button className="work-tool" disabled={pending > 0} onClick={() => setDialog("clear")}><Trash2 size={14} />清空</button>}
        {blanks > 0 && <button className="desk-secondary" onClick={() => setDialog("price")}>批量填价 · {blanks}</button>}
        <button className="button button-primary work-action" disabled={!desk || !lines.length || pending > 0} onClick={check}>核对单据<ArrowRight size={15} /></button>
      </div>
    </footer>
    {editing && <ConfigEditor line={editing} close={() => setEditing(undefined)} apply={change => {
      updateLine(editing, { change });
      setEditing(undefined);
    }} />}
    {dialog === "price" && <BulkPrice count={blanks} close={close} apply={price => {
      setLines(lines.map(line => line.price.trim() ? line : { ...line, price }));
      setError("");
      close();
    }} />}
    {dialog === "clear" && <ActionDialog title="清空销售单" onClose={close} footer={<>
      <button className="desk-secondary" onClick={close}>保留单据</button><button className="button button-primary work-action" onClick={reset}>确认清空</button>
    </>}><p className="trade-scope">将清空 {lines.length} 台设备的售价、备注和配置变更，仅保留销售渠道。</p></ActionDialog>}
    {dialog === "history" && <RecentSales id={recent} close={() => {
      setRecent(undefined);
      close();
    }} />}
    {dialog === "review" && <SaleReview header={header} lines={lines} channelName={reviewChannel} close={close} finish={reset} succeeded={() => setComplete(true)}
      history={number => { reset(); showHistory(number); }} />}
    {/* A history link can open over a paused submission. Only dismiss the linked record. */}
    {history && <RecentSales key={history} id={history} close={() => {
      const next = new URL(window.location.href);
      next.searchParams.delete("history");
      window.history.replaceState(null, "", next);
    }} />}
  </div>;
}
