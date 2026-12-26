"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { entries, groups, warehouseHref, type EntryKey } from "../original-home/home-entries";
import { inventoryTotal, stockCost, warehouseOptions } from "../original-home/inventory-totals";
import { WarehousePicker } from "../original-home/WarehousePicker";
import { InventoryList } from "./InventoryList";
import { updateInventoryFilters } from "./ListTools";
import { Records } from "./Records";
import { DocumentForm } from "./DocumentForm";

// The toolbar and form already link to these destinations.
const inlineLinks: Partial<Record<EntryKey, EntryKey[]>> = {
  inventory: ["analysis"],
  purchase: ["orders"],
  sale: ["records"],
  orders: ["purchase", "pending"],
  pending: ["purchase", "orders"],
};

function SectionLinks({ entry, warehouse }: { entry: EntryKey; warehouse: string }) {
  const group = groups.find(group => group.items.some(key => entry === key))!;
  return (
    <nav className="work-links" aria-label={`${group.title}相关入口`}>
      {group.items.map(key => {
        if (key === entry || inlineLinks[entry]?.includes(key)) return null;
        return <Link key={key} href={warehouseHref(key, warehouse)}>{entries[key].label}</Link>;
      })}
    </nav>
  );
}

export function BusinessPage({ entry }: { entry: EntryKey }) {
  const params = useSearchParams();
  const warehouse = warehouseOptions.find(name => name === params.get("warehouseId")) || "";
  const inventory = entry === "inventory" || entry === "devices" || entry === "history";
  const withTotals = entry === "inventory" || entry === "analysis";
  const form = entry === "purchase" || entry === "sale";

  return (
    <div className="page work-page">
      <header className="work-heading">
        <div className="work-title">
          <h1>{entries[entry].label}</h1>
          {(inventory || withTotals) && <WarehousePicker value={warehouse} onChange={warehouseId => updateInventoryFilters({ warehouseId })} />}
        </div>
        {withTotals ? (
          <dl className="work-totals" aria-live="polite">
            <div><dt>在库设备</dt><dd>{inventoryTotal(warehouse).toLocaleString("zh-CN")} <small>台</small></dd></div>
            <div><dt>在库采购成本</dt><dd><small>¥</small> {stockCost[warehouse]}</dd></div>
          </dl>
        ) : <SectionLinks entry={entry} warehouse={warehouse} />}
      </header>
      <section className="work-sheet" aria-label={entries[entry].label}>
        {inventory ? <InventoryList entry={entry} warehouse={warehouse} />
          : form ? <DocumentForm entry={entry} /> : <Records entry={entry} warehouse={warehouse} />}
      </section>
      <footer className="work-footer">
        <Link href="/original-home">经营总览</Link>
        {withTotals && <SectionLinks entry={entry} warehouse={warehouse} />}
        <span>演示数据</span>
      </footer>
    </div>
  );
}
