import dynamic from "next/dynamic";
import { ArrowRight, ArrowUpRight, ChartNoAxesCombined, ChevronLeft, ChevronRight, Columns3, FileDown, Tags, X } from "lucide-react";
import { startTransition, Suspense, useRef, useState } from "react";
import type { InventoryData } from "@/modules/inventory/read";
import { usePageRoute } from "../original-home/page-route";
import { IntentLink } from "../original-home/IntentLink";
import { entryHref } from "../original-home/home-entries";
import { useSession } from "../original-home/SessionProvider";
import { usePageChanges, useWorkPages } from "../original-home/WorkPages";
import { detailAddress } from "../original-home/work-pages";
import { useWarehouses, useWorkspaceData } from "../original-home/use-workspace-data";
import { updateInventoryFilters } from "./ListTools";
import { ActionDialog, Choice, DialogFlow } from "./WorkControls";
import { InventoryFilters, resetInventory } from "./InventoryFilters";
import {
  changeSelection, hasInventoryFilters, inventoryCapability, inventoryHref, inventoryRequest, inventoryScope,
  placeKeys, places, reportParams, type Place,
} from "./inventory-view";
import { StockTable } from "./StockTable";
import { CopyValue, DeviceNumbers } from "./CopyValue";
import { InventoryLabels } from "./InventoryLabels";
import { hasInventoryChanges, inventoryPermissions, type InventoryOperation } from "./inventory-operations";
import "./inventory-operations.css";

const InventoryExport = dynamic(() => import("./InventoryExport").then(module => module.InventoryExport));
const InventoryEdit = dynamic(() => import("./InventoryEdit").then(module => module.InventoryEdit));
const InventoryStatus = dynamic(() => import("./InventoryStatus").then(module => module.InventoryStatus));
const StatusDirectory = dynamic(() => import("./InventoryStatus").then(module => module.StatusDirectory));
const NewTransfer = dynamic(() => import("./TransferForm").then(module => module.NewTransfer));

type Start = (operation: InventoryOperation) => void;

const primary: Place[] = ["current_stock", "all", "renting", "sold"];
const other = placeKeys.filter(key => !primary.includes(key));
const sizes = [20, 50, 100];
const emptyFilters = { models: [], customStatuses: [] };
const money = (amount: number) => `¥${amount.toLocaleString("zh-CN", { maximumFractionDigits: 2 })}`;

function Places({ status, counts, select }: { status: Place; counts?: Record<string, number>; select: (key: Place) => void }) {
  const count = (key: Place) => counts?.[key] ?? "—";
  const label = (key: Place) => `${places[key]} · ${count(key)}`;
  const options = other.filter(key => key !== "external" || status === key || counts?.[key]);
  return <div className="work-tabs stock-places" role="group" aria-label="设备去向" data-other={other.includes(status)}>
    {primary.map(key => <button type="button" key={key} aria-pressed={status === key} onClick={() => select(key)}>
      {key === "current_stock" ? "当前在库" : places[key]}<small>{count(key)}</small>
    </button>)}
    <Choice label="其他去向" options={options.map(label)} value={other.includes(status) ? label(status) : ""}
      placeholder="其他去向" onChange={value => select(options.find(key => label(key) === value)!)} />
  </div>;
}

function QueryError({ error, retry }: { error: string; retry: () => void }) {
  return <div className="work-empty inventory-empty" role="alert"><strong>{error}</strong><button onClick={retry}>重新读取</button></div>;
}

function BatchActions({ ids, start }: { ids: string[]; start: Start }) {
  const { user } = useSession();
  const rights = inventoryPermissions(user);
  return <div className="desk-actions device-actions">
    {rights.admin && <button onClick={() => start({ kind: "status", ids })}>登记状态</button>}
    {rights.admin && <button onClick={() => start({ kind: "undo", ids })}>撤销登记</button>}
    {rights.transfer && <button onClick={() => start({ kind: "transfer", ids })}>调拨所选</button>}
  </div>;
}

function DeviceDetails({ id, close, start, covered }: { id: string; close: () => void; start: Start; covered: boolean }) {
  const { user, canOpen } = useSession();
  const { state } = useWorkPages();
  const [printing, setPrinting] = useState(false);
  const query = new URLSearchParams({ status: "all", inventoryId: id });
  const { data, loading, error, retry } = useWorkspaceData<InventoryData>(`/api/inventory?${query}`);
  const item = data?.items.find(row => row.id === id);
  const title = item?.model || "设备详情";
  const canPrint = item && user && user.role !== "viewer";
  const rights = inventoryPermissions(user);
  const operational = item && !item.reservation && ["in_stock", "custom"].includes(item.status);
  const open = (kind: InventoryOperation["kind"]) => start({ kind, ids: [id] });
  if (covered) return null;
  if (printing && canPrint) return <InventoryLabels ids={[item.id]} onClose={() => setPrinting(false)} />;
  return <ActionDialog title={title} wide loading={loading} onClose={close} footer={canPrint && <>
    <button type="button" className="desk-secondary" onClick={close}>返回清单</button>
    <button type="button" className="button button-primary work-action" onClick={() => setPrinting(true)}>打印此设备标签</button>
  </>}>
    {error ? <QueryError error={error} retry={retry} /> : !data ? <p role="status">正在读取设备…</p>
      : !item ? <p role="status">此设备不存在或已超出可查看范围。</p> : <>
        <div className="desk-caption">
          <strong><CopyValue label="SN" value={item.sn} /></strong>
          {item.code && <small>编号 <CopyValue label="设备编号" value={item.code} /></small>}
          <small>{item.spec}</small>
        </div>
        <dl className="desk-summary stock-facts">
          <div><dt>归属仓</dt><dd>{item.warehouse || "待核实"}</dd></div>
          <div><dt>去向 / 状态</dt><dd>{[item.destination, item.customStatusName].filter(Boolean).join(" · ")}</dd></div>
          <div><dt>业务资格</dt><dd>{inventoryCapability(item)}{item.reservation && <> · <CopyValue label="占用单号" value={item.reservation} /></>}</dd></div>
          <div><dt>首次入库</dt><dd>{item.inbound.date || "待核实"}{item.inboundDays !== null && ` · ${item.inboundDays} 天`}</dd></div>
          <div><dt>连续在仓</dt><dd>{item.days === null ? "—" : `${item.days} 天`}</dd></div>
          {data.canViewAmount && item.cost !== undefined && <div><dt>采购成本</dt><dd>{money(item.cost)}</dd></div>}
          <div><dt>供应商</dt><dd>{item.inbound.supplier || "—"}</dd></div>
          <div><dt>采购单号</dt><dd>{item.purchaseOrderId && canOpen("orders")
            ? <><IntentLink className="profile-link" href={detailAddress(state.pages, "orders", item.purchaseOrderId)}>{item.inbound.purchaseNo}</IntentLink>
              <CopyValue iconOnly label="采购单号" value={item.inbound.purchaseNo} /></>
            : <CopyValue label="采购单号" value={item.inbound.purchaseNo} fallback="—" />}</dd></div>
          {item.dueDate && <div><dt>租赁到期</dt><dd>{item.dueDate}{item.overdue && " · 已逾期"}</dd></div>}
          {item.remarks && <div><dt>备注</dt><dd>{item.remarks}</dd></div>}
          {item.skuNote && <div><dt>SKU 备注</dt><dd>{item.skuNote}</dd></div>}
        </dl>
        <div className="desk-actions device-actions">
          {rights.admin && item.business.includes("sales") && <IntentLink href={entryHref("sale", { inventoryId: id, sn: item.sn })}>销售出库<ArrowUpRight size={14} /></IntentLink>}
          {rights.admin && item.business.includes("rentals") && <IntentLink href={entryHref("rental", { inventoryId: id, action: "new" })}>租赁出库<ArrowUpRight size={14} /></IntentLink>}
          {rights.admin && item.rentalId && <IntentLink href={entryHref("rental", { rentalId: item.rentalId, view: "machines" })}>查看租赁记录<ArrowUpRight size={14} /></IntentLink>}
          {rights.admin && item.status === "sold" && <IntentLink href={entryHref("service", { inventoryId: id, action: "new" })}>登记售后<ArrowUpRight size={14} /></IntentLink>}
          {rights.admin && item.serviceId && <IntentLink href={entryHref("service", { recordId: item.serviceId })}>查看售后单 {item.reservation}<ArrowUpRight size={14} /></IntentLink>}
          {rights.admin && item.business.includes("supplierReturns") && <IntentLink href={entryHref("returns", { inventoryId: id })}>供应商退货<ArrowUpRight size={14} /></IntentLink>}
          {rights.admin && ["returning", "returned"].includes(item.status) && <IntentLink href={entryHref("returns", { search: item.sn })}>查看退货单<ArrowUpRight size={14} /></IntentLink>}
          {rights.transfer && item.business.includes("transfers") && <button onClick={() => open("transfer")}>发起调拨</button>}
          {rights.transfer && item.reservationType === "transfer" && <IntentLink href={entryHref("transfer", { transferNo: item.reservation })}>
            调拨单 {item.reservation}<ArrowUpRight size={14} />
          </IntentLink>}
          {rights.admin && operational && <button onClick={() => open("status")}>{item.customStatusId ? "转状态 / 恢复在库" : "登记状态"}</button>}
          {rights.admin && operational && <button onClick={() => open("undo")}>撤销登记</button>}
          {rights.edit && <button onClick={() => open("edit")}>编辑资料</button>}
          {rights.asset && operational && item.status === "in_stock" && <button onClick={() => open("asset")}>资产变更</button>}
          <button onClick={() => open("history")}>修改记录</button>
        </div>
        <div className="desk-caption"><h3 className="desk-lead">流转履历</h3>
          {canOpen("history") && <IntentLink className="profile-link" href={entryHref("history", { machineId: item.id })}>全部流转<ArrowUpRight size={14} /></IntentLink>}
        </div>
        {data.events.length ? <ol className="device-timeline" aria-label="最近 50 条设备流转履历">
          {data.events.map(event => <li key={event.id}>
            <time>{event.time}</time><strong>{event.action}</strong><span>{event.location}</span><span>{event.actor}</span>
          </li>)}
        </ol> : <p className="desk-note">暂无流转记录</p>}
      </>}
  </ActionDialog>;
}

// Re-read selected IDs across all authorized warehouses in bounded batches, including off-page selections.
function SelectionReview({ ids, remove, close, start, covered }: {
  ids: string[]; remove: (ids: string[]) => void; close: () => void; start: Start; covered: boolean;
}) {
  const [printing, setPrinting] = useState(false);
  const [page, setPage] = useState(1);
  const size = 25;
  const pages = Math.ceil(ids.length / size);
  const current = Math.min(page, pages);
  const batch = ids.slice((current - 1) * size, current * size);
  const query = new URLSearchParams({ status: "all", pageSize: String(size) });
  for (const id of batch) query.append("ids", id);
  const { data, error, retry } = useWorkspaceData<InventoryData>(`/api/inventory?${query}`);
  const items = new Map(data?.items.map(row => [row.id, row]));
  if (covered) return null;
  if (printing) return <InventoryLabels ids={ids} onClose={() => setPrinting(false)} />;
  return <ActionDialog title={`已选设备 · ${ids.length} 台`} onClose={close} footer={<>
    <button className="desk-secondary" onClick={() => remove(ids)}>清空选择</button>
    <button className="desk-secondary" onClick={close}>返回清单</button>
    <button className="button button-primary work-action" onClick={() => setPrinting(true)}>打印标签 · {ids.length} 张</button>
  </>}>
    <div className="stock-selection-actions inventory-selection-tools"><BatchActions ids={ids} start={start} /></div>
    {error ? <QueryError error={error} retry={retry} /> : !data ? <p role="status">正在核对已选设备…</p>
      : batch.map(id => {
        const row = items.get(id);
        const label = row?.code || row?.sn || "不可用设备";
        return <div className="stock-selection-line" key={id}>
          {row ? <>
            <span>{row.model}<small><DeviceNumbers sn={row.sn} code={row.code} /></small></span>
            <span>{row.warehouse}<small>{row.reservation || row.customStatusName || row.destination}</small></span>
          </> : <span>此设备不存在或已超出可查看范围。</span>}
          <button className="icon-button" aria-label={`移除 ${label}`} onClick={() => remove([id])}><X size={15} /></button>
        </div>;
      })}
    {pages > 1 && <div className="stock-pages">
      <button className="icon-button" aria-label="上一组" disabled={current === 1} onClick={() => setPage(current - 1)}><ChevronLeft size={16} /></button>
      <span>{current} / {pages}</span>
      <button className="icon-button" aria-label="下一组" disabled={current === pages} onClick={() => setPage(current + 1)}><ChevronRight size={16} /></button>
    </div>}
  </ActionDialog>;
}

export function InventoryList() {
  const route = usePageRoute();
  const { change } = useWorkPages();
  const params = new URLSearchParams(route.params);
  const scope = inventoryScope(params);
  if (!params.has("status")) params.set("status", scope.status);
  const { user, canOpen } = useSession();
  const warehouses = useWarehouses();
  const warehouse = warehouses.find(row => row.id === scope.active.warehouseId)?.name || "全部仓库";
  const [panel, setPanel] = useState<"selection" | "settings" | "export">();
  const [selection, setSelection] = useState<string[]>([]);
  const [operation, setOperation] = useState<InventoryOperation>();
  // Keep the current step interactive until the requested module is available.
  const switchStep: Start = next => startTransition(() => setOperation(next));
  usePageChanges(hasInventoryChanges(operation));
  const table = useRef<HTMLDivElement>(null);
  const close = () => setPanel(undefined);
  const dismiss = () => setOperation(undefined);
  function closeReview() {
    // A first visit can still be loading an operation when the user backs out.
    dismiss();
    close();
    if (params.has("inventoryId")) window.history.replaceState(null, "", inventoryHref(params));
  }
  const done = (ids?: string[]) => {
    setOperation(current => current && { ...current, completed: true });
    // A response can arrive while this Activity is hidden and its effects are suspended.
    change(route.page.id, false);
    if (!ids) return;
    select(ids, false);
    if (selection.every(id => ids.includes(id))) close();
  };
  const { data, loading, error, retry } = useWorkspaceData<InventoryData>(inventoryRequest(scope, params));
  const otherMatches = useWorkspaceData<InventoryData>(data?.total === 0 && scope.status !== "all"
    ? inventoryRequest({ ...scope, status: "all" }) : null).data?.total ?? 0;
  const visible = data?.items ?? [];
  const matchedCost = data?.canViewAmount && data.matchedCost !== undefined ? money(data.matchedCost) : "";
  const order = params.get("order") ?? "";
  const sortKey = order.startsWith("cost") ? "cost" : order.startsWith("date") ? "date" : undefined;
  const ascending = order.endsWith("asc");
  const page = data?.page ?? 1;
  const pages = data?.totalPages || 1;
  const pageIds = visible.map(row => row.id);
  const hidden = selection.filter(id => !pageIds.includes(id)).length;
  const detail = params.get("inventoryId");
  const reviewing = panel === "selection" && selection.length > 0;

  function changePlace(status: Place) {
    window.history.replaceState(null, "", inventoryHref(new URLSearchParams(window.location.search), { status }));
  }
  function select(ids: string[], include: boolean) {
    setSelection(current => changeSelection(current, ids, include));
  }
  function turnPage(next: number) {
    updateInventoryFilters({ page: String(next) });
    table.current?.scrollIntoView({ block: "start" });
  }
  return <div ref={table} className="inventory-list">
    <div className="work-toolbar inventory-top">
      <Places counts={data?.stats.places} status={scope.status} select={changePlace} />
      <div className="inventory-tools">
        {canOpen("analysis") && <IntentLink className="work-tool" href={inventoryHref(params, { analysis: true })}><ChartNoAxesCombined size={16} />库存分析</IntentLink>}
        {user && user.role !== "viewer" && <button className="work-tool" disabled={!data?.total && !selection.length} onClick={() => setPanel("export")}><FileDown size={16} />导出</button>}
        {inventoryPermissions(user).admin && <button className="work-tool" onClick={() => setOperation({ kind: "directory", ids: [] })}><Tags size={16} />状态管理</button>}
        <button className="work-tool" onClick={() => setPanel("settings")}><Columns3 size={16} />表格设置</button>
      </div>
    </div>
    <InventoryFilters scope={scope} filters={data?.filters ?? emptyFilters} />
    <div className="stock-bar">
      <div className="stock-result" aria-live="polite">
        <span>匹配 <strong>{data?.total ?? "—"} 台</strong></span>
        {matchedCost && <span>采购成本 <strong>{matchedCost}</strong></span>}
      </div>
      {user?.role !== "viewer" && selection.length > 0 && <div className="batch-tools">
        <button className="stock-picked" onClick={() => setPanel("selection")} aria-haspopup="dialog">
          <span aria-live="polite">已选 {selection.length} 台{data && hidden > 0 && ` · ${hidden} 台不在本页`}</span>
          <span className="stock-batch-label">核对设备</span><ChevronRight size={15} />
        </button>
        <button className="stock-clear" onClick={() => setSelection([])}>清空选择</button>
        <BatchActions ids={selection} start={setOperation} />
      </div>}
    </div>
    <StockTable rows={visible} selected={selection} onSelect={id => select([id], !selection.includes(id))}
      onSelectAll={include => select(pageIds, include)} sort={{ key: sortKey, ascending }}
      sortBy={key => updateInventoryFilters({ order: `${key}-${sortKey === key && !ascending ? "asc" : "desc"}` })}
      settingsOpen={panel === "settings"} closeSettings={close}
      onOpen={row => window.history.pushState(null, "", inventoryHref(params, { inventoryId: row.id }))} />
    {loading && <div className="work-empty inventory-empty" role="status">正在读取清单…</div>}
    {error && <QueryError error={error} retry={retry} />}
    {data?.total === 0 && <div className="work-empty inventory-empty" role="status">
      <strong>没有符合条件的设备（{places[scope.status]}）</strong>
      {otherMatches > 0 && <button onClick={() => changePlace("all")}>查看其他去向的 {otherMatches} 台设备<ArrowRight size={15} /></button>}
      {hasInventoryFilters(scope) && <button onClick={resetInventory}>清除筛选</button>}
    </div>}
    {data && <div className="stock-pages">
      <span>共 {data.total} 台{matchedCost && <span className="stock-matched-cost"> · 采购成本 {matchedCost}</span>}</span>
      <Choice label="每页条数" value={`每页 ${data.pageSize} 台`} options={sizes.map(value => `每页 ${value} 台`)} onChange={value => updateInventoryFilters({ pageSize: value.split(" ")[1] })} />
      <button className="icon-button" aria-label="上一页" disabled={page <= 1} onClick={() => turnPage(page - 1)}><ChevronLeft size={16} /></button>
      <span>{page} / {pages}</span>
      <button className="icon-button" aria-label="下一页" disabled={page >= pages} onClick={() => turnPage(page + 1)}><ChevronRight size={16} /></button>
    </div>}
    {panel === "export" && <InventoryExport total={data?.total ?? 0} ids={selection} close={close}
      label={`${warehouse} · ${places[scope.status]}`} query={reportParams(scope, params).toString()} />}
    {(detail || reviewing || operation) && <DialogFlow>
      <Suspense fallback={<ActionDialog title="库存操作" wide loading onClose={dismiss}><p role="status">正在加载…</p></ActionDialog>}>
        {detail && <DeviceDetails key={detail} id={detail} start={switchStep} covered={!!operation} close={closeReview} />}
        {!detail && reviewing && <SelectionReview ids={selection} start={switchStep} covered={!!operation} close={closeReview} remove={ids => {
          select(ids, false);
          if (ids.length === selection.length) closeReview();
        }} />}
        {operation?.kind === "directory" && <StatusDirectory close={dismiss} onEditing={editing => {
          setOperation(current => current && { ...current, editing });
          if (!editing) change(route.page.id, false);
        }} />}
        {(operation?.kind === "edit" || operation?.kind === "asset" || operation?.kind === "history") &&
          <InventoryEdit id={operation.ids[0]} mode={operation.kind} close={dismiss} done={done} />}
        {(operation?.kind === "status" || operation?.kind === "undo") &&
          <InventoryStatus ids={operation.ids} undo={operation.kind === "undo"} close={dismiss} done={done} />}
        {operation?.kind === "transfer" && <NewTransfer initial={operation.ids} close={dismiss} done={done} onOpenReceipt={closeReview} />}
      </Suspense>
    </DialogFlow>}
  </div>;
}
