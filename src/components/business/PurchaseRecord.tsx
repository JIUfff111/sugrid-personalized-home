import { useRef, useState } from "react";
import { requestData, RequestError } from "@/lib/workspace-api";
import type { PurchaseDetailData } from "@/modules/purchases/read";
import { entryHref } from "../original-home/home-entries";
import { IntentLink } from "../original-home/IntentLink";
import { useSession } from "../original-home/SessionProvider";
import { useWorkspaceData } from "../original-home/use-workspace-data";
import { useWorkPages } from "../original-home/WorkPages";
import { detailAddress } from "../original-home/work-pages";
import { usePageRoute } from "../original-home/page-route";
import { InventoryLabels } from "./InventoryLabels";
import { ListSearch } from "./ListTools";
import { ActionDialog } from "./WorkControls";
import { CopyValue } from "./CopyValue";
import { money } from "./purchase-model";
import { TradeEmpty } from "./trade-controls";

type Item = PurchaseDetailData["items"][number];

export function productName({ brand, model, year }: Pick<Item, "brand" | "model" | "year">) {
  const name = model.toLowerCase().startsWith(brand.toLowerCase()) ? model : `${brand} ${model}`.trim();
  return year && !name.includes(String(year)) ? `${name} ${year}` : name;
}

function configuration(item: Item) {
  const touch = item.touchScreen === null ? "" : item.touchScreen ? "触屏" : "非触屏";
  return [item.cpu, item.ram, item.storage, item.gpu, item.screen, touch, item.color].filter(Boolean).join(" · ");
}

function matches(item: Item, term: string) {
  return [productName(item), item.productType, configuration(item), item.sn, item.itemNumber]
    .some(value => value.toLowerCase().includes(term));
}

function OrderContents({ order, initialSearch }: { order: PurchaseDetailData; initialSearch: string }) {
  const [search, setSearch] = useState(() => {
    const term = initialSearch.trim().toLowerCase();
    return term && order.items.some(item => matches(item, term)) ? initialSearch : "";
  });
  const { canOpen } = useSession();
  const { state } = useWorkPages();
  const term = search.trim().toLowerCase();
  const items = term ? order.items.filter(item => matches(item, term)) : order.items;
  return <>
    <dl className="trade-summary">
      <div><dt>供应商</dt><dd>{order.supplierName}</dd></div>
      <div><dt>供应商订单号</dt><dd><CopyValue label="供应商订单号" value={order.supplierOrderNo} fallback="未填写" /></dd></div>
      <div><dt>采购日期</dt><dd>{order.purchaseDate}</dd></div>
      <div><dt>采购人</dt><dd>{order.purchasedByName}</dd></div>
      <div><dt>入库仓库</dt><dd>{order.warehouseName || "未记录"}</dd></div>
      <div><dt>采购金额</dt><dd>¥{money(order.totalAmount)}</dd></div>
    </dl>
    {order.remark && <p className="trade-scope">整单备注　{order.remark}</p>}
    <div className="trade-detail-bar">
      <h3>{order.isInbounded ? "已入库" : "待入库"} · {order.totalQuantity} 台{term && ` · 命中 ${items.length} 台`}</h3>
      <ListSearch value={search} change={setSearch} placeholder="查找型号、配置、编号或 SN" />
    </div>
    {items.map(item => <div className="trade-line" key={item.id}>
      <span>{productName(item)}<small>{configuration(item)}</small>
        {item.skuRemark && <small>SKU 备注　{item.skuRemark}</small>}
        {item.remark && <small>设备备注　{item.remark}</small>}
      </span>
      <span><CopyValue label="SN" value={item.sn} fallback="待补 SN" /><small><CopyValue label="设备编号" value={item.itemNumber} /></small></span>
      <span>¥{money(item.purchasePrice)}</span>
      {item.inventoryId && canOpen("devices") && <IntentLink href={detailAddress(state.pages, "inventory", item.inventoryId)}>查看设备</IntentLink>}
    </div>)}
    {!order.items.length ? <p className="desk-note" role="status">此单没有设备明细</p>
      : !items.length && <TradeEmpty reset={() => setSearch("")} />}
  </>;
}

function DeleteDraft({ order, onDeleted, back }: {
  order: PurchaseDetailData; onDeleted: (number: string) => void; back: () => void;
}) {
  const { finish, state } = useWorkPages();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const operation = useRef("");
  const draftId = `draft:id:${order.id}`;
  const editing = state.pages.some(page => page.id === draftId && (page.dirty || page.paused));
  async function remove() {
    if (busy || editing) return;
    setBusy(true);
    setError("");
    operation.current ||= crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join("-");
    try {
      const query = new URLSearchParams({ id: order.id });
      await requestData(`/api/purchase-orders?${query}`, {
        method: "DELETE", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ operationId: operation.current, expectedRevision: order.revision }),
      });
      finish(draftId);
      const url = new URL(window.location.href);
      if (url.pathname === "/orders" && url.searchParams.get("recordId") === order.id && !url.searchParams.has("action")) {
        onDeleted(order.purchaseNo);
      }
    } catch (reason) {
      setError(reason instanceof RequestError ? reason.message : "删除结果暂时无法确认，请重试");
      setBusy(false);
    }
  }
  return <ActionDialog title="删除采购草稿" onClose={() => { if (!busy) back(); }} footer={<>
    <button type="button" className="desk-secondary" onClick={back} disabled={busy}>返回详情</button>
    <button type="button" className="desk-secondary trade-delete" onClick={remove} disabled={busy || editing}>
      {busy ? "正在删除…" : error ? "重试删除" : "确认删除"}</button>
  </>}>
    <p className="trade-scope">{order.purchaseNo} · {order.supplierName} · {order.warehouseName} · {order.totalQuantity} 台 · ¥{money(order.totalAmount)}</p>
    <p className="desk-note">删除后，整张草稿将从待入库清单移除。已登记的设备编号仍保留在采购历史中。</p>
    {editing && <p role="alert" className="stock-warning">这张草稿还有未完成的编辑，请先保存或关闭编辑页。</p>}
    {error && <p role="alert" className="stock-warning">{error}</p>}
  </ActionDialog>;
}

export function PurchaseRecord({ id, close, search, onDeleted }: {
  id: string; close: () => void; search: string; onDeleted: (number: string) => void;
}) {
  const { data, loading, error, retry } = useWorkspaceData<PurchaseDetailData>(`/api/purchase-orders?${new URLSearchParams({ id })}`);
  const { receipt } = useWorkPages();
  const { params } = usePageRoute();
  const { canOpen } = useSession();
  const [deleting, setDeleting] = useState<PurchaseDetailData>();
  const [printing, setPrinting] = useState(false);
  const received = params.get("inbound") === "1" && receipt?.orderId === id ? receipt.ids : undefined;
  const ids = received ?? data?.items.map(row => row.inventoryId || "") ?? [];
  const complete = ids.length > 0 && ids.every(Boolean) && new Set(ids).size === ids.length
    && (received || ids.length === data?.totalQuantity);
  const editor = { recordId: id, orderNumber: data?.purchaseNo || "" };
  if (deleting) return <DeleteDraft order={deleting} onDeleted={onDeleted} back={() => { setDeleting(undefined); retry(); }} />;
  if (printing && complete) return <InventoryLabels ids={ids} onClose={() => setPrinting(false)} />;
  const footer = data && !data.isInbounded && !received ? <>
    <button type="button" className="trade-delete" onClick={() => setDeleting(data)}>删除草稿</button>
    <IntentLink className="desk-secondary" href={entryHref("purchase", editor)}>继续编辑草稿</IntentLink>
    <IntentLink className="button button-primary work-action" href={entryHref("purchase", { ...editor, review: "1" })}>核对入库</IntentLink>
  </> : (data || received) && <>
    <button className="desk-secondary" type="button" onClick={close}>返回订单</button>
    {canOpen("devices") && complete && <button className="button button-primary work-action" type="button" onClick={() => setPrinting(true)}>
      打印本单标签 · {ids.length} 张</button>}
  </>;
  return <ActionDialog wide title={data ? `采购单 ${data.purchaseNo}` : "采购单详情"} copyNumber={data?.purchaseNo} onClose={close} footer={footer}>
    {received && <p className="trade-scope" role="status">已成功入库 {received.length} 台</p>}
    {loading && <p role="status">正在读取采购单…</p>}
    {error && <div className="work-empty" role="alert">{error}<button onClick={retry}>重新读取</button></div>}
    {!!data?.isInbounded && canOpen("devices") && !complete && <div className="work-empty" role="alert">
      关联库存不完整，暂时无法整单打印。<button onClick={retry}>重新核对</button>
    </div>}
    {data && <OrderContents order={data} initialSearch={search} />}
  </ActionDialog>;
}
