"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { usePageRoute } from "../original-home/page-route";
import { useSession } from "../original-home/SessionProvider";
import type { EntryKey } from "../original-home/home-entries";
import { warehouseOptions } from "../original-home/inventory-totals";
import { InventoryList } from "./InventoryList";

const TradeDesk = dynamic(() => import("./TradeDesk").then(module => module.TradeDesk));
const ServiceDesk = dynamic(() => import("./ServiceDesk").then(module => module.ServiceDesk));
const SettingsDesk = dynamic(() => import("./SettingsDesk").then(module => module.SettingsDesk));
const Directory = dynamic(() => import("./Directory").then(module => module.Directory));
const Transfers = dynamic(() => import("./Transfers").then(module => module.Transfers));
const Analysis = dynamic(() => import("./Analysis").then(module => module.Analysis));
const InventoryMovements = dynamic(() => import("./InventoryMovements").then(module => module.InventoryMovements));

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

export function PageContent() {
  const { user, testMode } = useSession();
  const { page, params } = usePageRoute();
  const purchasing = page.entry === "orders" || page.entry === "pending";
  const sampleOrder = !params.has("recordId") && (params.has("orderNumber") || params.get("preview") === "1");
  const connected = ["account", "inventory", "devices"].includes(page.entry) || (purchasing && !sampleOrder);
  const preview = !connected && testMode && user?.role === "admin";
  const warehouse = warehouseOptions.find(name => name === params.get("warehouseId")) || "";
  return (
    <div className="page work-page">
      <h1 className="sr-only">{page.title}</h1>
      {preview && <p className="workspace-preview">功能预览 · 此页使用演示数据，操作仅在本次预览中生效</p>}
      <section className="work-sheet" aria-label={page.title}>
        {connected || preview ? <WorkContent entry={page.entry} warehouse={warehouse} />
          : <p className="dashboard-empty" role="status">{page.title}暂未接入业务数据</p>}
      </section>
      <footer className="work-footer">
        {user?.role === "admin" && <Link href="/" scroll={false}>经营总览</Link>}
        {testMode && <span>{preview ? "演示数据" : "测试环境"}</span>}
      </footer>
    </div>
  );
}
