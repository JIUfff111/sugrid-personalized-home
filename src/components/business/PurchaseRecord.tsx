import { useState } from "react";
import type { PurchaseDetailData } from "@/modules/purchases/read";
import { entryHref } from "../original-home/home-entries";
import { IntentLink } from "../original-home/IntentLink";
import { useSession } from "../original-home/SessionProvider";
import { useWorkspaceData } from "../original-home/use-workspace-data";
import { ListSearch } from "./ListTools";
import { ActionDialog } from "./WorkControls";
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
  const term = search.trim().toLowerCase();
  const items = term ? order.items.filter(item => matches(item, term)) : order.items;
  return <>
    <dl className="trade-summary">
      <div><dt>供应商</dt><dd>{order.supplierName}</dd></div>
      <div><dt>供应商订单号</dt><dd>{order.supplierOrderNo || "未填写"}</dd></div>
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
      <span>{item.sn || "待补 SN"}<small>{item.itemNumber}</small></span>
      <span>¥{money(item.purchasePrice)}</span>
      {item.inventoryId && canOpen("devices") && <IntentLink href={entryHref("devices", { inventoryId: item.inventoryId })}>查看设备</IntentLink>}
    </div>)}
    {!order.items.length ? <p className="desk-note" role="status">此单没有设备明细</p>
      : !items.length && <TradeEmpty reset={() => setSearch("")} />}
  </>;
}

export function PurchaseRecord({ id, close, search }: { id: string; close: () => void; search: string }) {
  const { data, loading, error, retry } = useWorkspaceData<PurchaseDetailData>(`/api/purchase-orders?${new URLSearchParams({ id })}`);
  return <ActionDialog wide title={data ? `采购单 ${data.purchaseNo}` : "采购单详情"} onClose={close}>
    {loading && <p role="status">正在读取采购单…</p>}
    {error && <div className="work-empty" role="alert">{error}<button onClick={retry}>重新读取</button></div>}
    {data && <OrderContents order={data} initialSearch={search} />}
  </ActionDialog>;
}
