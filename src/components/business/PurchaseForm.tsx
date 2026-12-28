import { ArrowLeft, ClipboardPaste, Plus, ScanLine, Tags, Trash2, Undo2, X } from "lucide-react";
import { useRef, useState, type ClipboardEvent } from "react";
import { entryHref } from "../original-home/home-entries";
import { usePageRoute } from "../original-home/page-route";
import { useSession } from "../original-home/SessionProvider";
import { useWarehouses } from "../original-home/use-workspace-data";
import { usePageChanges, useWorkPages } from "../original-home/WorkPages";
import { IntentLink } from "../original-home/IntentLink";
import { warehouseOptions } from "../original-home/inventory-totals";
import { DateField } from "./DateField";
import { beijingDate, validDate } from "./business-time";
import { suppliers } from "./directory-data";
import { EditProduct, PasteDevices, SetPrice } from "./purchase-editors";
import {
  blankProduct, cents, fromDraft, money, purchaseTotal, reviewLines, specText,
  type PurchaseHeader as Header, type PurchaseLine,
} from "./purchase-model";
import { purchaseCatalog, savePurchase, usePurchaseOrders } from "./use-purchase-preview";
import { ActionDialog, Choice } from "./WorkControls";

type Draft = { header: Header; rows: PurchaseLine[] };
type Panel = "product" | "paste" | "price" | "delete" | "restore" | "review" | "confirm" | "issues" | "draftIssues";

function blankLine(id: number, last?: PurchaseLine): PurchaseLine {
  return { ...(last || blankProduct), id, sn: "", code: "", note: "", price: last?.price || "" };
}

function reviewHeader(header: Header) {
  return [
    { label: "供应商", message: !header.supplier && "请选择供应商" },
    { label: "采购日期", message: !validDate(header.date) && (header.date ? "请填写有效的采购日期（YYYY-MM-DD）" : "请填写采购日期") },
    { label: "采购人", message: !header.buyer.trim() && "请填写采购人" },
  ].filter(item => item.message);
}

export function PurchaseForm() {
  const { params, page } = usePageRoute();
  const { user } = useSession();
  const warehouses = useWarehouses();
  const selected = warehouses.find(row => row.id === params.get("warehouseId"));
  const { saved: bindDraft, finish, resume } = useWorkPages();
  const ledger = usePurchaseOrders();
  const modelLibrary = purchaseCatalog.useSnapshot();
  const number = params.get("orderNumber");
  const order = ledger.find(row => row.number === number);
  const [header, setHeader] = useState<Header>(() => ({
    supplier: order?.supplier || suppliers.find(value => value === params.get("supplier")) || "",
    external: order?.external || "",
    warehouse: order?.warehouse || selected?.name || warehouseOptions.find(value => value === params.get("warehouseId")) || warehouses[0]?.name || warehouseOptions[0],
    buyer: order?.buyer || user?.realName || user?.username || "",
    date: order?.date || beijingDate(),
    note: order?.note || "",
  }));
  const [rows, setRows] = useState<PurchaseLine[]>(() => {
    if (order?.draft) return order.items.map(fromDraft);
    const sku = params.get("manualSkuId");
    const manual = sku && Object.hasOwn(modelLibrary, sku) ? modelLibrary[sku] : undefined;
    return [{ ...blankLine(0), ...manual }];
  });
  const next = useRef(rows.length);
  const desk = useRef<HTMLDivElement>(null);
  const scan = useRef<HTMLInputElement>(null);
  const [scanned, setScanned] = useState("");
  const headerIssues = reviewHeader(header);
  const [panel, setPanel] = useState<Panel>();
  const [editingDialog, setEditingDialog] = useState(false);
  const [showNote, setShowNote] = useState(!!header.note);
  const [pasted, setPasted] = useState("");
  const [checked, setChecked] = useState<number[]>([]);
  const [editing, setEditing] = useState<number[]>([]);
  const [saved, setSaved] = useState<Draft | undefined>(() => order?.preview ? { header, rows } : undefined);
  const [original] = useState<Draft>(() => ({ header, rows }));
  const [undo, setUndo] = useState<PurchaseLine[]>();
  const [inspected, setInspected] = useState(!!order);
  const baseline = saved ?? original;
  const dirty = editingDialog || !!scanned || (header !== baseline.header && JSON.stringify(header) !== JSON.stringify(baseline.header))
    || (rows !== baseline.rows && JSON.stringify(rows) !== JSON.stringify(baseline.rows));
  const justSaved = !!saved && !dirty;
  usePageChanges(dirty);
  const issues = reviewLines(rows, order?.number, panel === "draftIssues" ? "draft" : "inbound", ledger);
  const flagged = rows.filter((_, index) => Object.keys(issues[index]).length > 0);
  const total = purchaseTotal(rows);
  const reviewRequested = params.get("review") === "1" && !!order?.draft;
  const [requested, setRequested] = useState(false);
  if (reviewRequested !== requested) {
    setRequested(reviewRequested);
    if (!reviewRequested) setPanel(undefined);
    else if (!editingDialog) setPanel(flagged.length || headerIssues.length ? "issues" : "review");
  }
  const close = () => {
    setPanel(undefined);
    setEditingDialog(false);
    if (reviewRequested && number) window.history.replaceState(null, "", entryHref("purchase", { orderNumber: number }));
  };
  const pristine = rows.length === 1 && ![rows[0].model, rows[0].sn, rows[0].price, rows[0].code, rows[0].note].some(Boolean);
  const count = pristine ? 0 : rows.length;

  function focusRow(id: number, field: string) {
    requestAnimationFrame(() => {
      const element = desk.current?.querySelector<HTMLElement>(`[data-line="${id}"] [data-field="${field}"]`);
      element?.scrollIntoView({ block: "nearest" });
      element?.focus({ preventScroll: true });
    });
  }

  function edit(id: number, change: Partial<PurchaseLine>) {
    setRows(current => current.map(row => row.id === id ? { ...row, ...change } : row));
    setUndo(undefined);
  }

  function replace(updated: PurchaseLine[]) {
    setUndo(rows);
    setRows(updated.length ? updated : [blankLine(next.current++)]);
    setChecked([]);
    close();
  }

  function selectProduct(ids: number[]) {
    setEditing(ids);
    setPanel("product");
  }

  function openPaste(text = "") {
    setPasted(text);
    setEditingDialog(!!text);
    setPanel("paste");
  }

  function paste(event: ClipboardEvent<HTMLInputElement>) {
    const text = event.clipboardData.getData("text/plain");
    if (!/[\n\r\t]/.test(text.trim())) return;
    event.preventDefault();
    openPaste(text);
  }

  function appendScan(sn: string) {
    if (!sn) return;
    const available = rows.find(item => !item.sn.trim());
    const target = available?.id ?? next.current++;
    if (available) edit(available.id, { sn });
    else replace([...rows, { ...blankLine(target, rows.at(-1)), sn }]);
    requestAnimationFrame(() => desk.current?.querySelector(`[data-line="${target}"]`)?.scrollIntoView({ block: "nearest" }));
    setScanned("");
  }

  function save(mode: "draft" | "inbound") {
    const record = headerIssues.length ? undefined : savePurchase(header, rows, mode, order);
    if (!record) {
      setInspected(true);
      setPanel(mode === "draft" ? "draftIssues" : "issues");
      return;
    }
    if (record.draft) {
      setSaved({ header, rows });
      if (!number) bindDraft(entryHref("purchase", { orderNumber: record.number }));
    } else {
      finish(page.id, entryHref("orders", { status: "received", preview: "1", previewNumber: record.number }));
    }
  }

  function review() {
    setInspected(true);
    setPanel(flagged.length || headerIssues.length ? "issues" : "review");
  }

  if (number && !order) return <div className="work-empty" role="status">
    这张采购单无法继续编辑。<IntentLink href={entryHref("orders")} className="profile-link">返回采购订单</IntentLink>
  </div>;
  if (order && !order.draft) return <div className="work-empty" role="status">
    {order.number} 已入库。<IntentLink href={entryHref("orders", { status: "received", preview: "1", previewNumber: order.number })}>查看采购单</IntentLink>
  </div>;

  return <div className="purchase-form" ref={desk}
    onInputCapture={event => {
      if ((event.target as HTMLElement).closest("dialog")) setEditingDialog(true);
    }}>
    <div className="purchase-head desk-fields">
      <label>供应商<Choice label="供应商" options={suppliers} value={header.supplier} onChange={supplier => setHeader({ ...header, supplier })} /></label>
      <label>入库仓库<Choice label="入库仓库" options={Array.from(new Set([header.warehouse, ...warehouses.map(row => row.name), ...warehouseOptions]))} value={header.warehouse} onChange={warehouse => setHeader({ ...header, warehouse })} /></label>
      <label>采购日期<DateField label="采购日期" value={header.date} onChange={date => setHeader({ ...header, date })} /></label>
      <label>供应商订单号<input value={header.external} onChange={event => setHeader({ ...header, external: event.target.value })} placeholder="供货单号（选填）" /></label>
      <label>采购人<input aria-label="采购人" value={header.buyer} onChange={event => setHeader({ ...header, buyer: event.target.value })} /></label>
      {showNote && <label className="desk-wide">整单备注<input value={header.note} onChange={event => setHeader({ ...header, note: event.target.value })} /></label>}
    </div>
    <div className="purchase-tools">
      {checked.length ? <>
        <span>已选 {checked.length} 台</span>
        <button onClick={() => selectProduct(checked)}>修改型号</button>
        <button onClick={() => setPanel("price")}>批量改价</button>
        <button onClick={() => setPanel("delete")}><Trash2 size={15} />移除所选</button>
        <button onClick={() => setChecked([])}>取消选择</button>
      </> : <>
        <div className="purchase-scan">
          <ScanLine size={17} aria-hidden />
          <input ref={scan} aria-label="连续扫描 SN" placeholder="扫描 SN，回车连续录入" autoComplete="off" onPaste={paste}
            value={scanned} onChange={event => setScanned(event.target.value)}
            onKeyDown={event => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) appendScan(event.currentTarget.value.trim());
            }} />
        </div>
        <button type="button" onClick={() => selectProduct(pristine ? [rows[0].id] : [])}><Tags size={16} />选择型号</button>
        <button type="button" onClick={() => openPaste()}><ClipboardPaste size={16} />批量录入</button>
        <button type="button" onClick={() => {
          const row = blankLine(next.current++, rows.at(-1));
          replace([...rows, row]);
          focusRow(row.id, "sn");
        }}><Plus size={16} />添加一行</button>
        <button type="button" aria-expanded={showNote} onClick={() => setShowNote(!showNote)}>{showNote ? "收起备注" : "整单备注"}</button>
      </>}
      {undo && <button onClick={() => { setRows(undo); setChecked([]); setUndo(undefined); }}><Undo2 size={15} />撤销</button>}
    </div>
    <table className="purchase-grid">
      <thead><tr>
        <th><input type="checkbox" className="desk-check" aria-label="全选设备" checked={checked.length === rows.length}
          onChange={event => setChecked(event.target.checked ? rows.map(row => row.id) : [])} /></th>
        <th>型号 / 配置</th><th>序列号 SN</th><th>设备编号</th><th>采购价（元）</th><th><span className="sr-only">移除</span></th>
      </tr></thead>
      <tbody>{rows.map((row, index) => {
        const picked = checked.includes(row.id);
        const error = issues[index];
        const spec = specText(row);
        const label = `第 ${index + 1} 行`;
        return <tr key={row.id} data-line={row.id} data-selected={picked}>
          <td><label className="purchase-index"><input className="desk-check" type="checkbox" aria-label={`选择${label}`} checked={picked}
            onChange={() => setChecked(picked ? checked.filter(id => id !== row.id) : [...checked, row.id])} />{index + 1}</label></td>
          <td>
            <button className="purchase-product" data-field="model" data-invalid={inspected && !!error.model}
              title={[row.type, row.model, spec, row.note].filter(Boolean).join(" · ")} onClick={() => selectProduct([row.id])}>
              <span>{row.model || "选择型号与配置"}</span><small>{spec || row.type}{row.note && ` · ${row.note}`}</small>
            </button>
          </td>
          <td><input value={row.sn} data-field="sn" aria-label={`${label}序列号 SN`} placeholder="扫描或输入 SN" autoComplete="off"
            aria-invalid={!!error.sn && (inspected || !!row.sn)} onPaste={paste} onChange={event => edit(row.id, { sn: event.target.value })}
            onKeyDown={event => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              const available = rows.slice(index + 1).find(item => !item.sn);
              if (available) focusRow(available.id, "sn");
              else {
                setChecked([]);
                requestAnimationFrame(() => scan.current?.focus());
              }
            }} /></td>
          <td><input value={row.code} data-field="code" aria-label={`${label}设备编号`} placeholder="编号（选填）" aria-invalid={!!error.code}
            onChange={event => edit(row.id, { code: event.target.value })} /></td>
          <td><input value={row.price} data-field="price" aria-label={`${label}采购价（元）`} placeholder={row.type === "显卡" ? "可留空" : "0.00"}
            inputMode="decimal" aria-invalid={inspected && !!error.price} onChange={event => edit(row.id, { price: event.target.value })} /></td>
          <td><button className="purchase-remove" aria-label={`移除${label}`} onClick={() => replace(rows.filter(item => item.id !== row.id))}><X size={16} /></button></td>
        </tr>;
      })}</tbody>
    </table>
    <div className="purchase-tail">
      <IntentLink href={resume("orders")} scroll={false}><ArrowLeft size={15} />采购订单</IntentLink>
      {order && <IntentLink href={entryHref("pending", { orderNumber: order.number })}>待入库 · {order.number}</IntentLink>}
      {saved && <button type="button" onClick={() => setPanel("restore")}>恢复草稿</button>}
      {justSaved && <span role="status">草稿已保留在本次预览中，刷新后重置</span>}
    </div>
    <footer className="purchase-footer">
      <div className="purchase-total"><span>共 {count} 台</span><strong>¥{total}</strong></div>
      {(!pristine || inspected) && flagged.length > 0 && <button type="button" className="purchase-issues" onClick={review}>{flagged.length} 行待检查</button>}
      <button type="button" className="desk-secondary" onClick={() => save("draft")} disabled={justSaved}>{justSaved ? "草稿已暂存" : "保存草稿"}</button>
      <button type="button" className="button button-primary work-action" onClick={review}>核对单据</button>
    </footer>
    {panel === "product" && <EditProduct line={rows.find(row => editing.includes(row.id))} count={editing.length} close={close} changed={() => setEditingDialog(true)}
      apply={(product, note) => {
        if (editing.length) {
          replace(rows.map(row => editing.includes(row.id) ? { ...product, id: row.id, sn: row.sn, code: row.code,
            price: row.price, note: note ?? row.note } : row));
          focusRow(editing[0], "sn");
        } else {
          const row = { ...blankLine(next.current++), ...product };
          replace([...rows, row]);
          focusRow(row.id, "sn");
        }
      }} />}
    {panel === "paste" && <PasteDevices preset={rows[0]} input={pasted} close={close} changed={() => setEditingDialog(true)} add={items => {
      const batch = items.map(item => ({ ...item, id: next.current++ }));
      const useFirst = rows.length === 1 && !rows[0].sn && !rows[0].code;
      replace(useFirst ? batch : [...rows, ...batch]);
    }} />}
    {panel === "price" && <SetPrice count={checked.length} close={close}
      apply={price => replace(rows.map(row => checked.includes(row.id) ? { ...row, price } : row))} />}
    {panel === "delete" && <ActionDialog title="移除所选设备" onClose={close} footer={<>
      <button className="desk-secondary" onClick={close}>取消</button>
      <button className="button button-primary work-action" onClick={() => replace(rows.filter(row => !checked.includes(row.id)))}>移除 {checked.length} 台</button>
    </>}><p>将从本单移除 {checked.length} 行设备明细，操作后可撤销。</p></ActionDialog>}
    {panel === "restore" && saved && <ActionDialog title="恢复草稿" onClose={close} footer={<>
      <button className="desk-secondary" onClick={close}>取消</button>
      <button className="button button-primary work-action" onClick={() => {
        setRows(saved.rows); setHeader(saved.header); setScanned(""); setUndo(undefined); setChecked([]); setInspected(false); close();
      }}>恢复草稿</button>
    </>}><p>用上次保存的 {saved.rows.length} 行明细和采购信息替换当前内容。</p></ActionDialog>}
    {(panel === "issues" || panel === "draftIssues") && <ActionDialog title={panel === "draftIssues" ? "保存前请检查草稿" : "检查采购单"}
      onClose={close} footer={<button className="desk-secondary" onClick={close}>返回编辑</button>}>
      {headerIssues.map(item => <button key={item.label} className="purchase-problem" onClick={() => {
        close();
        requestAnimationFrame(() => desk.current?.querySelector<HTMLElement>(`[aria-label="${item.label}"]`)?.focus());
      }}>{item.message}</button>)}
      {issues.map((item, index) => Object.keys(item).length > 0 && <button key={rows[index].id} className="purchase-problem" onClick={() => {
        close();
        focusRow(rows[index].id, Object.keys(item)[0]);
      }}>第 {index + 1} 行　{Object.values(item).join("、")}</button>)}
    </ActionDialog>}
    {panel === "review" && <ActionDialog title="核对采购单" wide onClose={close} footer={<>
      <button type="button" className="desk-secondary" onClick={close}>继续编辑</button>
      <button type="button" className="button button-primary work-action" onClick={() => setPanel("confirm")}>整单入库</button>
    </>}>
      <dl className="trade-summary">
        <div><dt>供应商</dt><dd>{header.supplier}</dd></div><div><dt>供应商订单号</dt><dd>{header.external || "未填写"}</dd></div>
        <div><dt>入库仓库</dt><dd>{header.warehouse}</dd></div><div><dt>采购人</dt><dd>{header.buyer}</dd></div>
        <div><dt>采购日期</dt><dd>{header.date}</dd></div><div><dt>采购金额 · {count} 台</dt><dd>¥{total}</dd></div>
      </dl>
      {header.note && <p className="trade-scope">{header.note}</p>}
      {rows.map(row => <div className="trade-line" key={row.id}>
        <span>{row.model}<small>{specText(row)}</small>{row.note && <small>{row.note}</small>}</span>
        <span>{row.sn}<small>{row.code}</small></span><span>¥{money(cents(row) / 100)}</span>
      </div>)}
    </ActionDialog>}
    {panel === "confirm" && <ActionDialog title="确认整单入库" onClose={close} footer={<>
      <button className="desk-secondary" onClick={() => setPanel("review")}>返回核对</button>
      <button className="button button-primary work-action" onClick={() => save("inbound")}>确认演示入库</button>
    </>}>
      <p className="trade-scope">{header.supplier} · {header.warehouse}，共 {count} 台，采购金额 ¥{total}。</p>
      <p className="desk-note">确认后可在已入库订单中查看明细和本单标签。本次预览数据在刷新后重置。</p>
    </ActionDialog>}
  </div>;
}
