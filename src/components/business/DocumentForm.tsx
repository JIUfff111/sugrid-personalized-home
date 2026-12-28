import { ArrowRight, History, RotateCcw, Trash2, X } from "lucide-react";
import { usePageRoute } from "../original-home/page-route";
import { useId, useState } from "react";
import { usePageChanges, useWorkPages } from "../original-home/WorkPages";
import { entryHref } from "../original-home/home-entries";
import { IntentLink } from "../original-home/IntentLink";
import type { Device } from "../original-home/inventory-totals";
import { DateField } from "./DateField";
import { RecentSales } from "./SalesRecords";
import { ActionDialog, Choice } from "./WorkControls";
import { channels } from "./directory-data";
import { beijingDate, validDate } from "./business-time";
import { money, type SaleLine as Line, type SaleHeader as Header } from "./sale-data";
import { SalePicker, useSaleStock } from "./sale-picker";
import { confirmSale, useSalePreview } from "./use-sale-preview";

const newLine = (item: Device): Line => ({ item, price: "", note: "" });
const validPrice = (value: string) => /^\d+(?:\.\d{1,2})?$/.test(value.trim()) && Number.isFinite(Number(value));

function ConfigEditor({ line, close, apply }: { line: Line; close: () => void; apply: (change?: Line["change"]) => void }) {
  const { ram: originalRam, storage: originalStorage } = line.item;
  const [ram, setRam] = useState(line.change?.ram ?? originalRam);
  const [storage, setStorage] = useState(line.change?.storage ?? originalStorage);
  const changed = ram.trim() !== originalRam || storage.trim() !== originalStorage;
  return <ActionDialog title="出库前变更配置" onClose={close} footer={<>
    {line.change && <button className="trade-delete" onClick={() => apply()}>恢复原配置</button>}
    <button className="desk-secondary" onClick={close}>取消</button>
    <button className="button button-primary work-action" disabled={!storage.trim() || !ram.trim()}
      onClick={() => apply(changed ? { ram: ram.trim(), storage: storage.trim() } : undefined)}>应用配置</button>
  </>}>
    <p className="trade-scope">{line.item.model} · {line.item.sn}</p>
    <p className="trade-scope">原配置　{line.item.spec}</p>
    <div className="desk-fields">
      <label>新内存<input value={ram} maxLength={64} placeholder="如 16 GB" onChange={event => setRam(event.target.value)} /></label>
      <label>新硬盘<input value={storage} maxLength={64} placeholder="如 1 TB" onChange={event => setStorage(event.target.value)} /></label>
    </div>
  </ActionDialog>;
}

function SaleReview({ header, lines, amount, cost, close, finish, history }: {
  header: Header; lines: Line[]; amount: number; cost: number; close: () => void; finish: () => void; history: (number: string) => void;
}) {
  const [confirmed, setConfirmed] = useState("");
  const [error, setError] = useState("");
  function confirm() {
    const order = confirmSale(header, lines);
    if (!order) return setError("设备状态或配置发生变化，整单未出库。请返回重新核对设备。");
    setConfirmed(order.number);
  }
  return <ActionDialog wide title={confirmed ? `已出库 · ${confirmed}` : "核对销售单"} onClose={confirmed ? finish : close} footer={confirmed ? <>
    <button className="desk-secondary" onClick={() => history(confirmed)}>出库历史</button>
    <IntentLink className="desk-secondary" href={entryHref("records", { search: confirmed, view: "orders" })} onNavigate={finish}>查看销售记录</IntentLink>
    <button className="button button-primary work-action" onClick={finish}>开下一单</button>
  </> : <>
    <button className="desk-secondary" onClick={close}>继续编辑</button>
    <button className="button button-primary work-action" onClick={confirm}>确认出库预览</button>
  </>}>
    {error && <p className="sale-warning" role="alert">{error}</p>}
    <dl className="trade-summary">
      <div><dt>销售渠道</dt><dd>{header.channel}</dd></div><div><dt>订单号</dt><dd>{header.number}</dd></div>
      <div><dt>销售日期</dt><dd>{header.date}</dd></div><div><dt>成交金额</dt><dd>{money(amount)}</dd></div>
      <div><dt>出库成本</dt><dd>{money(cost)}</dd></div><div><dt>预计毛利</dt><dd>{money(amount - cost)}</dd></div>
    </dl>
    <h3 className="trade-scope">出库 {lines.length} 台 · {header.tracking || "未填写物流单号"}</h3>
    {header.remark && <p className="desk-note">{header.remark}</p>}
    {lines.map(({ item, price, note, change }) => <div key={item.code} className="trade-line sale-detail-line">
      <span>{item.model} · {item.code}<small>{item.sn} · {item.warehouse}</small><small>{item.spec}</small>
        {change && <small>出库前变更为　内存 {change.ram} · 硬盘 {change.storage}</small>}
        {note && <small>备注　{note}</small>}
      </span>
      <span>{money(Number(price))}<small>成本 {money(item.cost)}</small><small>毛利 {money(Number(price) - item.cost)}</small></span>
    </div>)}
    {confirmed && <p className="desk-note" role="status">本次演示单已加入出库历史和销售记录，刷新页面后清除。</p>}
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
  const { resume } = useWorkPages();
  const priceId = useId();
  const inventory = useSaleStock();
  const [latest] = useSalePreview();
  const initial = [...new Set([params.get("inventoryId") || "", ...(params.get("ids") || "").split(",")].filter(Boolean))];
  const fresh = { channel: channels.find(name => name === params.get("channel")) || "", date: beijingDate(), number: "", tracking: "", remark: "" };
  const [header, setHeader] = useState<Header>(fresh);
  const [baseline, setBaseline] = useState<Header>(fresh);
  const [lines, setLines] = useState<Line[]>(() => inventory.stock.filter(item => initial.includes(item.code) && !inventory.sold.has(item.code)).map(newLine));
  const [removed, setRemoved] = useState<{ line: Line; index: number }>();
  const [editing, setEditing] = useState<Line>();
  const [error, setError] = useState(() => initial.filter(code => !lines.some(line => line.item.code === code)).map(code => {
    const number = inventory.sold.get(code);
    return number ? `${code} 已出库 · ${number}` : `${code} 未找到或不在可售范围`;
  }).join("，"));
  const [dialog, setDialog] = useState<"history" | "clear" | "review" | "price">();
  const [recent, setRecent] = useState<string>();
  const history = params.get("history");
  usePageChanges(lines.length > 0 || Object.keys(baseline).some(key => header[key as keyof Header] !== baseline[key as keyof Header]));
  const selected = lines.map(line => line.item.code);
  const cost = lines.reduce((sum, line) => sum + line.item.cost, 0);
  const amount = lines.reduce((sum, line) => sum + (validPrice(line.price) ? Math.round(Number(line.price) * 100) : 0), 0) / 100;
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
    const empty = { ...fresh, channel: header.channel };
    setHeader(empty);
    setBaseline(empty);
    setError("");
    close();
  }
  function showHistory(number: string) {
    setRecent(number);
    setDialog("history");
  }
  function check() {
    if (!header.channel) return setError("请选择销售渠道。");
    if (!header.number.trim()) return setError("请填写销售订单号。");
    if (!validDate(header.date)) return setError("请填写有效的销售日期。");
    if (incomplete.length) {
      document.getElementById(`${priceId}-${incomplete[0].item.code}`)?.focus();
      return setError(`请核对 ${incomplete.length} 台设备的成交价，可填 0 元，最多两位小数。`);
    }
    setDialog("review");
  }

  return <div className="sale-document">
    <div className="sale-intro">
      <h2 className="desk-lead">销售单</h2>
      {latest && <button className="work-tool sale-last" onClick={() => showHistory(latest.number)}>
        最近出库 {latest.number}{latest.status === "已撤销" && " · 已撤销"}
      </button>}
      <button className="work-tool" onClick={() => setDialog("history")}><History size={16} />出库历史</button>
      <IntentLink href={resume("records")} className="work-tool">销售记录<ArrowRight size={15} /></IntentLink>
    </div>
    <div className="desk-fields sale-head">
      <label>销售渠道<Choice value={header.channel} label="销售渠道" options={channels} onChange={channel => updateHeader({ channel })} /></label>
      <label>销售订单号<input value={header.number} onChange={event => updateHeader({ number: event.target.value })} placeholder="输入订单号" /></label>
      <label>销售日期<DateField label="销售日期" value={header.date} onChange={date => updateHeader({ date })} /></label>
      <label>物流单号<input value={header.tracking} onChange={event => updateHeader({ tracking: event.target.value })} placeholder="选填" /></label>
      <label>整单备注<input value={header.remark} onChange={event => updateHeader({ remark: event.target.value })} placeholder="选填" /></label>
    </div>
    <SalePicker inventory={inventory} selected={selected} add={items => {
      setLines([...lines, ...items.filter(item => !selected.includes(item.code)).map(newLine)]);
      setRemoved(undefined);
      setError("");
    }} />
    {removed && <div className="sale-undo" role="status">已移除 {removed.line.item.code}
      <button className="work-tool" onClick={() => {
        setLines([...lines.slice(0, removed.index), removed.line, ...lines.slice(removed.index)]);
        setRemoved(undefined);
      }}><RotateCcw size={14} />撤销</button>
    </div>}
    {lines.length > 0 && <>
      <div className="sale-line-table" aria-label="出库明细">
        <div className="sale-row sale-row-heading">
          <span>设备 / 出库配置</span><span>编号 / SN</span><span>出库仓 / 成本</span><span>成交价（元）</span><span>设备备注</span><span />
        </div>
        {lines.map((line, index) => {
          const { item, price, note, change } = line;
          return <div className="sale-row" key={item.code}>
            <div className="sale-name"><strong>{item.model}</strong>
              <button type="button" aria-label={`变更配置 ${item.code}`} onClick={() => setEditing(line)}>
                {change ? `${change.ram} · ${change.storage}` : item.spec} <span>{change ? "已改配" : "改配"}</span>
              </button>
            </div>
            <div className="sale-identity">{item.code}<small>{item.sn}</small></div>
            <div className="sale-warehouse">{item.warehouse}<small>成本 {money(item.cost)}</small></div>
            <label className="sale-value"><span>成交价（元）</span><input id={`${priceId}-${item.code}`} value={price} inputMode="decimal" aria-label={`成交价 ${item.code}`}
              aria-invalid={price !== "" && !validPrice(price)} placeholder="0.00" onChange={event => updateLine(line, { price: event.target.value })}
              onKeyDown={event => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                const next = lines[index + 1];
                if (next) document.getElementById(`${priceId}-${next.item.code}`)?.focus();
              }} />
              {price && <small>{validPrice(price) ? `毛利 ${money(Number(price) - item.cost)}` : "请检查价格"}</small>}
            </label>
            <label className="sale-memo"><span>设备备注</span><input value={note} aria-label={`备注 ${item.code}`} placeholder="选填" onChange={event => updateLine(line, { note: event.target.value })} /></label>
            <button className="icon-button" aria-label={`移除 ${item.code}`} onClick={() => {
              setRemoved({ line, index });
              setLines(lines.filter(row => row !== line));
              setError("");
            }}><X size={16} /></button>
          </div>;
        })}
      </div>
    </>}
    <footer className="sale-footer">
      {error && <p role="alert" className="sale-warning">{error}</p>}
      <div className="sale-totals" aria-live="polite">
        <strong>{lines.length} 台</strong>
        <span>{incomplete.length ? "已填" : "合计"} <strong>{money(amount)}</strong></span>
        <span>成本 {money(cost)}</span><span>毛利 {incomplete.length ? "—" : money(amount - cost)}</span>
      </div>
      <div className="desk-actions">
        {lines.length > 0 && <button className="work-tool" onClick={() => setDialog("clear")}><Trash2 size={14} />清空</button>}
        {blanks > 0 && <button className="desk-secondary" onClick={() => setDialog("price")}>批量填价 · {blanks}</button>}
        <button className="button button-primary work-action" disabled={!lines.length} onClick={check}>核对单据<ArrowRight size={15} /></button>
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
    {(history || dialog === "history") && <RecentSales key={history} number={history || recent} close={() => {
      if (history) window.history.replaceState(null, "", entryHref("sale"));
      setRecent(undefined);
      close();
    }} />}
    {dialog === "review" && <SaleReview header={header} lines={lines} cost={cost} amount={amount} close={close} finish={reset}
      history={number => { reset(); showHistory(number); }} />}
  </div>;
}
