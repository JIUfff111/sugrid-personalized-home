"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useContext } from "react";
import { useSearchParams } from "next/navigation";
import { PageRoute, WorkPageStrip } from "../original-home/WorkPages";
import { entries, groups, warehouseHref, type EntryKey } from "../original-home/home-entries";
import { warehouseOptions } from "../original-home/inventory-totals";
import { useInventoryPreview } from "./use-inventory-preview";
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
const InventoryMovements = dynamic(() => import("./InventoryMovements").then(module => module.InventoryMovements));

function StockWarehousePicker({ value }: { value: string }) {
  const rows = useInventoryPreview();
  const count = (warehouse: string) => rows.filter(item => item.destination === "在库" && (!warehouse || item.warehouse === warehouse)).length;
  return <WarehousePicker value={value} count={count} onChange={warehouseId => updateInventoryFilters({ warehouseId })} />;
}

// The toolbar and form already link to these destinations.
const inlineLinks: Partial<Record<EntryKey, EntryKey[]>> = {
  inventory: ["analysis", "devices"],
  devices: ["analysis", "inventory"],
  analysis: ["inventory", "devices"],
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
    case "inventory": case "devices": return <InventoryList />;
    case "history": return <InventoryMovements warehouse={warehouse} />;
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
  return <PageContent entry={entry} params={params} />;
}

export function PageContent({ entry, params }: { entry: EntryKey; params: Pick<URLSearchParams, "get"> }) {
  const route = useContext(PageRoute);
  const warehouse = warehouseOptions.find(name => name === params.get("warehouseId")) || "";
  const inventory = entry === "inventory" || entry === "devices" || entry === "history";
  const title = route?.page.title ?? entries[entry].label;

  return (
    <div className="page work-page">
      <header className="work-heading">
        <div className="work-title">
          {route ? <WorkPageStrip title={title} /> : <h1>{title}</h1>}
          {(inventory || entry === "analysis") && <StockWarehousePicker value={warehouse} />}
        </div>
        <SectionLinks entry={entry} warehouse={warehouse} />
      </header>
      <section className="work-sheet" aria-label={title}>
        <WorkContent entry={entry} warehouse={warehouse} />
      </section>
      <footer className="work-footer">
        <Link href="/original-home" scroll={false}>经营总览</Link>
        <span>演示数据</span>
      </footer>
    </div>
  );
}
