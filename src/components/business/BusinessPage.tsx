"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { entries, groups, warehouseHref, type EntryKey } from "../original-home/home-entries";
import { inventoryTotal, stockCost, warehouseOptions } from "../original-home/inventory-totals";
import { WarehousePicker } from "../original-home/WarehousePicker";
import { InventoryList } from "./InventoryList";
import { updateInventoryFilters } from "./ListTools";
import { IntentLink } from "../original-home/IntentLink";

const TradeDesk = dynamic(() => import("./TradeDesk").then(module => module.TradeDesk));
const ServiceDesk = dynamic(() => import("./ServiceDesk").then(module => module.ServiceDesk));
const SettingsDesk = dynamic(() => import("./SettingsDesk").then(module => module.SettingsDesk));
const Directory = dynamic(() => import("./Directory").then(module => module.Directory));
const Transfers = dynamic(() => import("./Transfers").then(module => module.Transfers));
const Analysis = dynamic(() => import("./Analysis").then(module => module.Analysis));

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
        return <IntentLink key={key} href={warehouseHref(key, warehouse)}>{entries[key].label}</IntentLink>;
      })}
    </nav>
  );
}

function WorkContent({ entry, warehouse }: { entry: EntryKey; warehouse: string }) {
  switch (entry) {
    case "inventory": case "devices": case "history": return <InventoryList entry={entry} warehouse={warehouse} />;
    case "analysis": return <Analysis warehouse={warehouse} />;
    case "transfer": return <Transfers />;
    case "orders": case "pending": case "purchase": case "sale": case "records": case "returns": return <TradeDesk entry={entry} />;
    case "rental": case "service": case "serviceStock": return <ServiceDesk entry={entry} />;
    case "warehouses": case "suppliers": case "sku": case "channels": return <Directory entry={entry} />;
    case "account": case "users": case "print": case "data": case "workbook": return <SettingsDesk entry={entry} />;
  }
}

export function BusinessPage({ entry }: { entry: EntryKey }) {
  const params = useSearchParams();
  const warehouse = warehouseOptions.find(name => name === params.get("warehouseId")) || "";
  const inventory = entry === "inventory" || entry === "devices" || entry === "history";
  const withTotals = entry === "inventory" || entry === "analysis";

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
        <WorkContent entry={entry} warehouse={warehouse} />
      </section>
      <footer className="work-footer">
        <Link href="/original-home">经营总览</Link>
        {withTotals && <SectionLinks entry={entry} warehouse={warehouse} />}
        <span>演示数据</span>
      </footer>
    </div>
  );
}
