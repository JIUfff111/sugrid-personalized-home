import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { ChevronRight, X } from "lucide-react";
import { entries, entryHref, purchaseOrders } from "../original-home/home-entries";
import { IntentLink } from "../original-home/IntentLink";
import { registers } from "./register-samples";
import { ListSearch, NewOrder } from "./ListTools";

export function Records({ entry, warehouse }: { entry: keyof typeof registers; warehouse: string }) {
  const params = useSearchParams();
  const [search, setSearch] = useState("");
  const register = registers[entry];
  const purchasing = entry === "orders" || entry === "pending";
  const number = entry === "pending" ? params.get("orderNumber") : null;
  const selected = purchaseOrders.find(order => order.number === number);
  const scoped = entry === "analysis" && warehouse;
  const term = search.trim().toLowerCase();
  const rows = register.rows.filter(({ title, note, value, status }) =>
    (!scoped || title === warehouse) && [title, note, value, status].some(field => field.toLowerCase().includes(term)));

  return (
    <>
      <div className="work-toolbar">
        {purchasing ? <nav className="work-tabs" aria-label="采购状态">
          <Link href={entryHref("orders")} aria-current={entry === "orders" ? "page" : undefined}>全部订单</Link>
          <Link href={entryHref("pending")} aria-current={entry === "pending" ? "page" : undefined}>待入库</Link>
        </nav> : <span className="register-count" aria-live="polite">共 {rows.length} 条记录</span>}
        <ListSearch value={search} change={setSearch} placeholder={purchasing ? "筛选供应商或单号" : `搜索${entries[entry].label}`} />
        {purchasing && <NewOrder />}
      </div>
      {number && <section className="device-profile" aria-label="采购单详情">
        <Link className="icon-button" href={entryHref("pending")} scroll={false} replace aria-label="关闭采购单详情"><X size={18} /></Link>
        {selected ? <>
          <h2>{selected.supplier} <small>{selected.number}</small></h2>
          <dl>
            <div><dt>采购日期</dt><dd>{selected.date}</dd></div>
            <div><dt>待入库</dt><dd>{selected.quantity} 台</dd></div>
            <div><dt>采购金额</dt><dd>¥{selected.amount}</dd></div>
          </dl>
        </> : <p role="status">未找到这张采购单。</p>}
      </section>}
      <table className="work-table record-list">
        <thead><tr>{register.headers.map(header => <th key={header} scope="col">{header}</th>)}</tr></thead>
        <tbody>
          {rows.map(row => {
            const active = !!selected && row.href === entryHref("pending", { orderNumber: selected.number });
            return (
              <tr key={row.title + row.note} data-selected={active}>
                <td>
                  <strong>{row.href ? <IntentLink href={active ? entryHref("pending") : row.href}>{row.title}</IntentLink> : row.title}</strong>
                  {row.note && <small>{row.note}</small>}
                  <small className="narrow-value">{row.value}</small>
                </td>
                <td>{row.value}</td>
                <td>{row.status}{row.href && <ChevronRight size={15} aria-hidden="true" />}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!rows.length && <div className="work-empty" role="status">没有符合条件的记录
        <button type="button" onClick={() => setSearch("")}>清空筛选</button>
      </div>}
    </>
  );
}
