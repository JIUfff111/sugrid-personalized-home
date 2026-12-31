import { ArrowLeft, ClipboardPaste, Plus, RefreshCw, ScanLine, Tags, Trash2, Undo2, X } from "lucide-react";
import { useRef, useState, type ClipboardEvent } from "react";
import type { PurchaseCatalog } from "@/modules/catalog/read";
import type { PurchaseDetailData } from "@/modules/purchases/read";
import type { PurchaseReceipt } from "@/modules/purchases/write";
import { RequestError, requestData } from "@/lib/workspace-api";
import { entryHref } from "../original-home/home-entries";
import { usePageRoute } from "../original-home/page-route";
import { useSession } from "../original-home/SessionProvider";
import { useWorkspaceData } from "../original-home/use-workspace-data";
import { usePageChanges, useWorkPages } from "../original-home/WorkPages";
import { IntentLink } from "../original-home/IntentLink";
import { DateField } from "./DateField";
import { beijingDate } from "./business-time";
import { EditProduct, NewSupplier, PasteDevices, SetPrice } from "./purchase-editors";
import {
  blankLine, draftProblem, initialPurchase, purchaseRequest, reviewHeader, rowErrors, savedDraft, validReceipt,
  type CatalogModel, type PurchaseEdit, type PurchaseError, type PurchaseMode,
} from "./purchase-entry";
import { displayPrice, purchaseTotal, reviewLines, specText, type PurchaseLine } from "./purchase-model";
import { productName } from "./PurchaseRecord";
import { ActionDialog, Choice } from "./WorkControls";
import { CopyValue } from "./CopyValue";
import "./purchase-entry.css";

type Panel = "product" | "paste" | "price" | "delete" | "restore" | "review" | "confirm" | "issues" | "draftIssues" | "supplier" | "reload";
type Seed = { catalog: PurchaseCatalog; edit: PurchaseEdit; userId: string };
const ordersPath = "/api/purchase-orders";
const detailPath = (id: string) => `${ordersPath}?id=${encodeURIComponent(id)}`;

function lineName(row: PurchaseLine) {
  return productName({ model: row.model, brand: row.brand || "", year: row.year ? Number(row.year) : null });
}

function IdChoice({ label, options, value, change }: {
  label: string; options: { id: string; name: string }[]; value: string; change: (id: string) => void;
}) {
  const names = new Map<string, number>();
  for (const option of options) names.set(option.name, (names.get(option.name) ?? 0) + 1);
  const labels = options.map(row => names.get(row.name) === 1 ? row.name : `${row.name} · ${row.id}`);
  const selected = options.findIndex(item => item.id === value);
  return <Choice label={label} options={labels} value={labels[selected] || ""}
    placeholder={value ? "原选项不可用" : options.length ? `选择${label}` : `暂无${label}`}
    onChange={name => change(options[labels.indexOf(name)].id)} />;
}

export function PurchaseForm() {
  const { params } = usePageRoute();
  const { user } = useSession();
  // A tab can be hidden or rebound to the saved order. Only an explicit reload may replace live input.
  const [seed, setSeed] = useState<Seed>();
  const id = params.get("recordId");
  const sample = params.get("preview") === "1" || params.has("previewNumber");
  const missingId = !id && (params.has("orderNumber") || params.has("recordId") || params.has("review"));
  const catalog = useWorkspaceData<PurchaseCatalog>(seed || missingId || sample ? null : "/api/purchase-catalog");
  const detail = useWorkspaceData<PurchaseDetailData>(!seed && !sample && id ? detailPath(id) : null);
  if (sample) return <div className="work-empty" role="status">演示单据仅供查看。
    <IntentLink href={entryHref("orders")} className="profile-link">返回采购订单</IntentLink>
  </div>;
  if (seed) return <PurchaseEditor seed={seed} />;
  if (missingId) return <div className="work-empty" role="alert">缺少采购单标识，请从采购订单重新打开草稿。
    <IntentLink href={entryHref("orders")} className="profile-link">返回采购订单</IntentLink>
  </div>;
  if (catalog.loading || detail.loading || !user) return <div className="work-empty" role="status">正在读取采购资料…</div>;
  const failure = catalog.error || detail.error || (id && detail.data && draftProblem(detail.data, id));
  if (failure || !catalog.data || (id && !detail.data)) return <div className="work-empty" role="alert">
    {failure || "采购资料读取失败"}
    {id && detail.data?.isInbounded ? <IntentLink className="profile-link" href={entryHref("orders", { status: "received", recordId: id })}>查看采购单</IntentLink>
      : <button type="button" onClick={() => { catalog.retry(); detail.retry(); }}>重新读取</button>}
    <IntentLink href={entryHref("orders")} className="profile-link">返回采购订单</IntentLink>
  </div>;
  setSeed({ catalog: catalog.data, edit: initialPurchase(catalog.data, params, user.id, beijingDate(), detail.data), userId: user.id });
  return null;
}

function PurchaseEditor({ seed }: { seed: Seed }) {
  const { params, page } = usePageRoute();
  const { saved: bindDraft, finish, resume } = useWorkPages();
  const [catalog, setCatalog] = useState(seed.catalog);
  const [refreshing, setRefreshing] = useState(false);
  const [catalogStatus, setCatalogStatus] = useState("");
  const [baseline, setBaseline] = useState(seed.edit);
  const [header, setHeader] = useState(baseline.header);
  const [rows, setRows] = useState(baseline.rows);
  const { order } = baseline;
  const supplierName = catalog.suppliers.find(row => row.id === header.supplier)?.name;
  const warehouseName = catalog.warehouses.find(row => row.id === header.warehouse)?.name;
  const buyers = catalog.buyers.map(row => ({ id: row.id, name: row.name === row.username ? row.name : `${row.name} · ${row.username}` }));
  const buyerName = buyers.find(row => row.id === header.buyer)?.name;
  const models = catalog.models;
  const addModel = (model: CatalogModel) => setCatalog(current => ({ ...current, models: [model, ...current.models] }));
  const next = useRef(rows.length);
  const submitting = useRef(false);
  const [pending, setPending] = useState<ReturnType<typeof purchaseRequest>>();
  const [received, setReceived] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [conflict, setConflict] = useState(false);
  const [remoteErrors, setRemoteErrors] = useState<PurchaseError[]>([]);
  const locked = !!pending || refreshing;
  const desk = useRef<HTMLDivElement>(null);
  const scan = useRef<HTMLInputElement>(null);
  const [scanned, setScanned] = useState("");
  const headerIssues = reviewHeader(header, catalog, scanned);
  const [panel, setPanel] = useState<Panel>();
  const [editingDialog, setEditingDialog] = useState(false);
  const [showNote, setShowNote] = useState(!!header.note);
  const [pasted, setPasted] = useState("");
  const [checked, setChecked] = useState<number[]>([]);
  const [editing, setEditing] = useState<number[]>([]);
  const [undo, setUndo] = useState<PurchaseLine[]>();
  const [inspected, setInspected] = useState(!!order);
  const dirty = editingDialog || !!scanned || (header !== baseline.header && JSON.stringify(header) !== JSON.stringify(baseline.header))
    || (rows !== baseline.rows && JSON.stringify(rows) !== JSON.stringify(baseline.rows));
  const justSaved = !!order && !dirty && !conflict;
  usePageChanges(!received && (dirty || !!pending || busy || conflict));
  const issues = reviewLines(rows, panel === "draftIssues" ? "draft" : "inbound");
  for (const error of remoteErrors) {
    const index = rows.findIndex(row => row.id === error.id);
    if (index !== -1) issues[index][error.field] = error.message;
  }
  const flagged = rows.filter((_, index) => Object.keys(issues[index]).length > 0);
  const total = purchaseTotal(rows);
  const reviewRequested = params.get("review") === "1" && !!order;
  const [requested, setRequested] = useState(false);
  if (reviewRequested !== requested) {
    setRequested(reviewRequested);
    if (reviewRequested && !panel && !pending) setPanel(flagged.length || headerIssues.length ? "issues" : "review");
    if (!reviewRequested && (panel === "review" || panel === "issues" || panel === "confirm")) setPanel(undefined);
  }
  const close = () => {
    setPanel(undefined);
    setEditingDialog(false);
    if (reviewRequested && order && window.location.pathname + window.location.search === page.href) {
      window.history.replaceState(null, "", entryHref("purchase", { recordId: order.id, orderNumber: order.purchaseNo }));
    }
  };
  const pristine = rows.length === 1 && ![rows[0].model, rows[0].sn, rows[0].price, rows[0].code, rows[0].note].some(Boolean);
  const count = pristine ? 0 : rows.length;
  const unconfigured = rows.filter(row => !row.model.trim()).map(row => row.id);

  function focusRow(id: number, field: string) {
    requestAnimationFrame(() => {
      const element = desk.current?.querySelector<HTMLElement>(`[data-line="${id}"] [data-field="${field}"]`);
      element?.scrollIntoView({ block: "nearest" });
      element?.focus({ preventScroll: true });
    });
  }

  function edit(id: number, change: Partial<PurchaseLine>) {
    setRows(current => current.map(row => row.id === id ? { ...row, ...change } : row));
    setRemoteErrors(current => current.filter(error => error.id !== id || !(error.field in change)));
    setUndo(undefined);
  }

  function replace(updated: PurchaseLine[]) {
    setRemoteErrors(current => current.filter(error => {
      const before = rows.find(row => row.id === error.id);
      const after = updated.find(row => row.id === error.id);
      return after && before && (error.field === "model" ? after === before : after[error.field] === before[error.field]);
    }));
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

  function restore(draft: PurchaseEdit) {
    setBaseline(draft);
    setHeader(draft.header);
    setRows(draft.rows);
    setScanned("");
    setShowNote(!!draft.header.note);
    setUndo(undefined);
    setChecked([]);
    setRemoteErrors([]);
    setMessage("");
    setInspected(false);
    close();
  }

  async function refreshCatalog() {
    if (locked || busy) return;
    setRefreshing(true);
    setCatalogStatus("");
    try {
      const current = await requestData<PurchaseCatalog>("/api/purchase-catalog", { signal: AbortSignal.timeout(15000) });
      setCatalog(current);
      setCatalogStatus("采购资料已更新");
    } catch (reason) {
      setCatalogStatus(reason instanceof Error ? reason.message : "更新采购资料失败，请重试");
    } finally {
      setRefreshing(false);
    }
  }

  async function reload() {
    if (!order || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const [latest, directory] = await Promise.all([
        requestData<PurchaseDetailData>(detailPath(order.id)), requestData<PurchaseCatalog>("/api/purchase-catalog"),
      ]);
      const problem = draftProblem(latest, order.id);
      if (problem) return setMessage(problem);
      const draft = initialPurchase(directory, params, seed.userId, beijingDate(), latest);
      next.current = draft.rows.length;
      setCatalog(directory);
      setConflict(false);
      restore(draft);
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "读取失败，请重试");
    } finally {
      setBusy(false);
    }
  }

  async function submit(request: ReturnType<typeof purchaseRequest>) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setPending(request);
    setMessage("");
    setPanel(undefined);
    const { method, body, mode } = request;
    const edit = { header, rows, order };
    try {
      const receipt = await requestData<PurchaseReceipt>(ordersPath, {
        method, body, headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(30000),
      });
      if (!validReceipt(receipt, mode, edit)) {
        setMessage("回执不完整，请重试原请求核实结果。");
        return;
      }
      setRemoteErrors([]);
      setUndo(undefined);
      if (mode === "inbound") {
        const href = entryHref("orders", { status: "received", recordId: receipt.id, inbound: "1" });
        setReceived(href);
        finish(page.id, href, receipt.inventoryIds);
        return;
      }
      const saved = savedDraft(edit, receipt);
      bindDraft(entryHref("purchase", { recordId: receipt.id, orderNumber: receipt.purchaseNo }), page.id);
      setRows(saved.rows);
      setBaseline(saved);
      setPending(undefined);
    } catch (reason) {
      if (!(reason instanceof RequestError) || reason.status < 400 || reason.status >= 500 || reason.status === 408) {
        setMessage("尚未收到完整回执，请重试原请求核实结果。");
        return;
      }
      setPending(undefined);
      const details = reason.details;
      setConflict(!!details && typeof details === "object" && "kind" in details && details.kind === "revision_conflict");
      setRemoteErrors(rowErrors(rows, details, reason.message));
      setMessage(reason.message);
      setPanel(mode === "draft" ? "draftIssues" : "issues");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  function check(mode: PurchaseMode) {
    setInspected(true);
    setMessage("");
    const invalid = reviewLines(rows, mode).some(issue => Object.keys(issue).length);
    if (!invalid && !headerIssues.length) return true;
    setPanel(mode === "draft" ? "draftIssues" : "issues");
    return false;
  }

  function save(mode: PurchaseMode) {
    if (busy || pending || conflict || !check(mode)) return;
    // LAN installs can run over HTTP, where randomUUID is unavailable.
    const operationId = crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join("-");
    void submit(purchaseRequest({ header, rows, order }, mode, operationId));
  }

  function review() {
    if (check("inbound")) setPanel("review");
  }

  if (received) return <div className="work-empty" role="status">整单已入库。
    <IntentLink href={received} className="profile-link">查看已入库单据</IntentLink>
  </div>;
  return <div className="purchase-form" ref={desk}
    onInputCapture={event => {
      const target = event.target as HTMLElement;
      if (target.closest("dialog") && !target.closest(".model-browser")) setEditingDialog(true);
    }}>
    <div className="purchase-head desk-fields" inert={locked}>
      <div className="purchase-supplier">
        <div>供应商<button type="button" onClick={() => setPanel("supplier")} aria-label="新增供应商"><Plus size={13} />新增</button></div>
        <IdChoice label="供应商" options={catalog.suppliers} value={header.supplier} change={supplier => setHeader({ ...header, supplier })} />
      </div>
      <label>入库仓库<IdChoice label="入库仓库" options={catalog.warehouses} value={header.warehouse} change={warehouse => setHeader({ ...header, warehouse })} /></label>
      <label>采购日期<DateField label="采购日期" value={header.date} onChange={date => setHeader({ ...header, date })} /></label>
      <label>供应商订单号<input value={header.external} onChange={event => setHeader({ ...header, external: event.target.value })} placeholder="供货单号（选填）" /></label>
      <label>采购人<IdChoice label="采购人" options={buyers} value={header.buyer} change={buyer => setHeader({ ...header, buyer })} /></label>
      {showNote && <label className="desk-wide">整单备注<input value={header.note} onChange={event => setHeader({ ...header, note: event.target.value })} /></label>}
    </div>
    {!warehouseName && <p className="purchase-alert" role="alert">{catalog.warehouses.length ? "所选仓库不可用，请重新选择入库仓库。" : "暂无启用的入库仓库。"}</p>}
    {conflict && <div className="purchase-alert" role="alert">这张采购单已有变动，已保留当前输入。
      <button type="button" className="profile-link" onClick={() => setPanel("reload")}>重新读取草稿</button>
    </div>}
    <div className="purchase-tools" inert={locked}>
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
        <button type="button" onClick={() => selectProduct(unconfigured)}><Tags size={16} />
          {unconfigured.length > 1 ? `补齐型号 · ${unconfigured.length} 台` : "选择型号"}
        </button>
        <button type="button" onClick={() => openPaste()}><ClipboardPaste size={16} />批量录入</button>
        <button type="button" onClick={() => {
          const row = blankLine(next.current++, rows.at(-1));
          replace([...rows, row]);
          focusRow(row.id, "sn");
        }}><Plus size={16} />添加一行</button>
        <button type="button" aria-expanded={showNote} onClick={() => setShowNote(!showNote)}>{showNote ? "收起备注" : "整单备注"}</button>
      </>}
      {undo && <button onClick={() => { setRows(undo); setChecked([]); setUndo(undefined); setRemoteErrors([]); }}><Undo2 size={15} />撤销</button>}
    </div>
    <table className="purchase-grid" inert={locked}>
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
              title={[row.type, lineName(row), spec, row.skuNote, row.note].filter(Boolean).join(" · ")} onClick={() => selectProduct([row.id])}>
              <span>{row.model ? lineName(row) : "选择型号与配置"}</span><small>{spec || row.type}{row.note && ` · ${row.note}`}</small>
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
      {order && <IntentLink href={entryHref("orders", { recordId: order.id })}>查看采购单 · {order.purchaseNo}</IntentLink>}
      {order && dirty && !locked && !conflict && <button type="button" onClick={() => setPanel("restore")}>恢复草稿</button>}
      <button type="button" disabled={locked || busy} onClick={refreshCatalog} title="刷新供应商、仓库、采购人和 SKU 目录">
        <RefreshCw size={14} />{refreshing ? "正在刷新…" : "刷新采购资料"}
      </button>
      {catalogStatus && <span role="status">{catalogStatus}</span>}
    </div>
    <footer className="purchase-footer">
      <div className="purchase-total"><span>共 {count} 台</span><strong>¥{total}</strong></div>
      {pending ? <>
        <span className="purchase-progress" role="status">{busy ? pending.mode === "inbound" ? "正在整单入库…" : "正在保存草稿…" : message}</span>
        {!busy && !!message && <button type="button" className="button button-primary work-action" onClick={() => submit(pending)}>重试原请求</button>}
      </> : conflict ? <button type="button" className="desk-secondary" onClick={() => setPanel("reload")}>重新读取草稿</button> : <>
        {(!pristine || inspected) && flagged.length > 0 && <button type="button" className="purchase-issues" onClick={() => {
          setMessage(""); setPanel("issues");
        }}>{flagged.length} 行待检查</button>}
        <button type="button" className="desk-secondary" onClick={() => save("draft")} disabled={justSaved || refreshing}>{justSaved ? "草稿已保存" : "保存草稿"}</button>
        <button type="button" className="button button-primary work-action" onClick={review} disabled={refreshing}>核对单据</button>
      </>}
    </footer>
    {panel === "supplier" && <NewSupplier close={close} choose={supplier => {
      setCatalog(current => ({ ...current, suppliers: [...current.suppliers, supplier] }));
      setHeader({ ...header, supplier: supplier.id });
      close();
    }} />}
    {panel === "product" && <EditProduct models={models} rows={rows} addModel={addModel} line={rows.find(row => editing.includes(row.id))} count={editing.length} close={close} changed={() => setEditingDialog(true)}
      apply={(product, note) => {
        if (editing.length) {
          replace(rows.map(row => editing.includes(row.id) ? { ...product, id: row.id, itemId: row.itemId, sn: row.sn, code: row.code,
            price: row.price, originalPrice: row.originalPrice, note: note ?? row.note } : row));
          focusRow(editing[0], "sn");
        } else {
          const row = { ...blankLine(next.current++), ...product };
          replace([...rows, row]);
          focusRow(row.id, "sn");
        }
      }} />}
    {panel === "paste" && <PasteDevices models={models} rows={rows} addModel={addModel} preset={rows[0]} input={pasted} close={close} changed={() => setEditingDialog(true)} add={items => {
      const batch = items.map(item => ({ ...item, id: next.current++ }));
      const useFirst = rows.length === 1 && !rows[0].itemId && !rows[0].sn && !rows[0].code;
      replace(useFirst ? batch : [...rows, ...batch]);
    }} />}
    {panel === "price" && <SetPrice count={checked.length} close={close}
      apply={price => replace(rows.map(row => checked.includes(row.id) ? { ...row, price } : row))} />}
    {panel === "delete" && <ActionDialog title="移除所选设备" onClose={close} footer={<>
      <button className="desk-secondary" onClick={close}>取消</button>
      <button className="button button-primary work-action" onClick={() => replace(rows.filter(row => !checked.includes(row.id)))}>移除 {checked.length} 台</button>
    </>}><p>将从本单移除 {checked.length} 行设备明细，操作后可撤销。</p></ActionDialog>}
    {panel === "restore" && order && <ActionDialog title="恢复草稿" onClose={close} footer={<>
      <button className="desk-secondary" onClick={close}>取消</button>
      <button className="button button-primary work-action" onClick={() => restore(baseline)}>恢复草稿</button>
    </>}><p>用上次保存的 {baseline.rows.length} 行明细和采购信息替换当前内容。</p></ActionDialog>}
    {panel === "reload" && order && <ActionDialog title="重新读取草稿" onClose={() => { if (!busy) close(); }} footer={<>
      <button className="desk-secondary" disabled={busy} onClick={close}>保留当前输入</button>
      <button className="button button-primary work-action" disabled={busy} onClick={reload}>{busy ? "正在读取…" : "读取最新草稿"}</button>
    </>}>
      <p>读取成功后，将用 {order.purchaseNo} 最新保存的内容替换本页修改。</p>
      {message && <p role="alert" className="stock-warning">{message}</p>}
    </ActionDialog>}
    {(panel === "issues" || panel === "draftIssues") && <ActionDialog title={panel === "draftIssues" ? "保存前请检查草稿" : "检查采购单"}
      onClose={close} footer={<>
        <button className="desk-secondary" onClick={close}>返回编辑</button>
        {conflict && <button type="button" className="button button-primary work-action" onClick={() => { setMessage(""); setPanel("reload"); }}>重新读取草稿</button>}
      </>}>
      {message && <p role="alert" className="stock-warning">{message}</p>}
      {headerIssues.map(item => <button key={item.label} className="purchase-problem" onClick={() => {
        if (item.label === "连续扫描 SN") setChecked([]);
        close();
        requestAnimationFrame(() => {
          const field = item.label === "供应商" && !catalog.suppliers.length ? "新增供应商" : item.label;
          desk.current?.querySelector<HTMLElement>(`[aria-label="${field}"]`)?.focus();
        });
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
        <div><dt>供应商</dt><dd>{supplierName}</dd></div><div><dt>供应商订单号</dt><dd><CopyValue label="供应商订单号" value={header.external} fallback="未填写" /></dd></div>
        <div><dt>入库仓库</dt><dd>{warehouseName}</dd></div><div><dt>采购人</dt><dd>{buyerName}</dd></div>
        <div><dt>采购日期</dt><dd>{header.date}</dd></div><div><dt>采购金额 · {count} 台</dt><dd>¥{total}</dd></div>
      </dl>
      {header.note && <p className="trade-scope">{header.note}</p>}
      {rows.map(row => <div className="trade-line" key={row.id}>
        <span>{lineName(row)}<small>{specText(row)}</small>{row.skuNote && <small>SKU 备注　{row.skuNote}</small>}
          {row.note && <small>设备备注　{row.note}</small>}
        </span>
        <span><CopyValue label="SN" value={row.sn} /><small><CopyValue label="设备编号" value={row.code} /></small></span><span>¥{displayPrice(row)}</span>
      </div>)}
    </ActionDialog>}
    {panel === "confirm" && <ActionDialog title="确认整单入库" onClose={close} footer={<>
      <button className="desk-secondary" onClick={() => setPanel("review")}>返回核对</button>
      <button className="button button-primary work-action" onClick={() => save("inbound")}>确认入库</button>
    </>}>
      <p className="trade-scope">{supplierName} · {warehouseName}，共 {count} 台，采购金额 ¥{total}。</p>
      <p className="desk-note">设备将按采购日期 {header.date} 入库。入库后可从采购订单查看明细和打印标签。</p>
    </ActionDialog>}
  </div>;
}
