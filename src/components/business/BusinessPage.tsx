"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { usePageRoute } from "../original-home/page-route";
import { useSession } from "../original-home/SessionProvider";
import type { EntryKey } from "../original-home/home-entries";
import { InventoryList } from "./InventoryList";

const TradeDesk = dynamic(() => import("./TradeDesk").then(module => module.TradeDesk));
const ServiceDesk = dynamic(() => import("./ServiceDesk").then(module => module.ServiceDesk));
const SettingsDesk = dynamic(() => import("./SettingsDesk").then(module => module.SettingsDesk));
const Directory = dynamic(() => import("./Directory").then(module => module.Directory));
const Transfers = dynamic(() => import("./Transfers").then(module => module.Transfers));
const Analysis = dynamic(() => import("./Analysis").then(module => module.Analysis));
const InventoryMovements = dynamic(() => import("./InventoryMovements").then(module => module.InventoryMovements));

function WorkContent({ entry }: { entry: EntryKey }) {
  switch (entry) {
    case "inventory": case "devices": return <InventoryList />;
    case "history": return <InventoryMovements />;
    case "analysis": return <Analysis />;
    case "transfer": return <Transfers />;
    case "orders": case "pending": case "purchase": case "sale": case "records": case "returns": return <TradeDesk entry={entry} />;
    case "rental": case "service": case "serviceStock": return <ServiceDesk entry={entry} />;
    case "warehouses": case "suppliers": case "sku": case "channels": return <Directory entry={entry} />;
    case "account": case "users": case "print": case "data": case "workbook": return <SettingsDesk entry={entry} />;
  }
}

export function PageContent() {
  const { user, testMode } = useSession();
  const { page } = usePageRoute();
  return (
    <div className="page work-page">
      <h1 className="sr-only">{page.title}</h1>
      <section className="work-sheet" aria-label={page.title}>
        <WorkContent entry={page.entry} />
      </section>
      <footer className="work-footer">
        {user?.role === "admin" && <Link href="/" scroll={false}>经营总览</Link>}
        {testMode && <span>测试环境</span>}
      </footer>
    </div>
  );
}
