"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Activity, Suspense, useCallback, useEffect, useRef, useState, type AnimationEvent, type ReactNode } from "react";
import { LayoutGrid, Menu, Plus, Search } from "lucide-react";
import { CompanyEntry, type EntryPhase } from "../logo-motion/CompanyEntry";
import { Horizon, useMotionPreference } from "./Horizon";
import { mastAppearance } from "./mast-appearance";
import { advanceAfterLogo, advanceAfterMotion, type HorizonTransition } from "./arc-transition-state";
import type { DashboardData, WarehouseOption } from "@/modules/dashboard/overview";
import type { AlertsData } from "@/modules/dashboard/alerts";
import { entryHref, landingPage, resolveEntry, type EntryKey, type OverlayKey, type OpenEntry } from "./home-entries";
import { useSession } from "./SessionProvider";
import { useWarehouses, useWorkspaceData, WarehouseContext } from "./use-workspace-data";
import { LogoutDialog } from "./LogoutDialog";
import type { Period } from "./BusinessOverview";
import { WarehousePicker } from "./WarehousePicker";
import { HomeWorkspace } from "./HomeWorkspace";
import { EntryDialog } from "./EntryDialog";
import { WorkPageStrip, useWorkPages } from "./WorkPages";
import { WorkTools } from "../business/WorkTools";
import { PagePosition, WorkPanels } from "./WorkPanels";

const navigation = [
  { key: "inventory", label: "在库清单" },
  { key: "orders", label: "采购入库" },
  { key: "history", label: "库存流转" },
] as const;

function NavLinks({ current, warehouse, ready = true }: { current?: EntryKey; warehouse: string; ready?: boolean }) {
  const { resume } = useWorkPages();
  const { canOpen } = useSession();
  return navigation.filter(({ key }) => canOpen(key)).map(({ key, label }) => {
    const active = key === current;
    return <Link key={key} href={resume(key, warehouse)} prefetch={ready && !active} scroll={false}
      className={`topnav-item${active ? " is-current" : ""}`} aria-current={active ? "page" : undefined}>{label}</Link>;
  });
}

function BusinessNav() {
  const { resume } = useWorkPages();
  const { canOpen } = useSession();
  const path = usePathname();
  const params = useSearchParams();
  const currentWarehouse = useWarehouses().find(item => item.id === params.get("warehouseId"));
  const page = resolveEntry(path, params);
  const routes = [
    { key: "inventory", label: "在库清单", related: ["devices", "analysis", "transfer"] },
    { key: "orders", label: "采购入库", related: ["purchase", "pending", "returns"] },
    { key: "sale", label: "销售出库", related: ["records", "channels"] },
    { key: "rental", label: "租赁管理", related: [] },
    { key: "service", label: "售后处理", related: ["serviceStock"] },
    { key: "history", label: "库存流转", related: [] },
  ] as const;
  return routes.filter(({ key }) => canOpen(key)).map(({ key, label, related }) => {
    const active = key === page || related.some(entry => entry === page);
    return <Link key={key} href={resume(key, currentWarehouse?.id)} prefetch={false} scroll={false}
      className={`topnav-item${active ? " is-current" : ""}`} aria-current={active ? "page" : undefined}>{label}</Link>;
  });
}

function TopBar({ brand, ready, motion, onToggleMotion, open, business, warehouse }: {
  brand: ReactNode;
  business: boolean;
  warehouse: string;
  ready: boolean;
  motion: boolean;
  onToggleMotion: () => void;
  open: OpenEntry;
}) {
  const bar = useRef<HTMLElement>(null);
  const glass = useRef<HTMLDivElement>(null);
  const { state: { pages, current } } = useWorkPages();
  const { user, testMode } = useSession();
  const showPages = ready && (business || pages.length > 0);
  useEffect(() => {
    const header = bar.current;
    const layer = glass.current;
    if (!ready || !header || !layer) return;

    let light = header.hasAttribute("data-mast-light");
    let previous = -1;
    const updateMast = () => {
      const next = mastAppearance(window.scrollY, light, business);
      if (previous === next.opacity) return;
      light = next.light;
      header.toggleAttribute("data-scrolled", next.opacity > 0);
      header.toggleAttribute("data-mast-light", light);
      layer.style.setProperty("--mast-tint", String(next.opacity));
      previous = next.opacity;
    };
    updateMast();
    window.addEventListener("scroll", updateMast, { passive: true });
    return () => window.removeEventListener("scroll", updateMast);
  }, [ready, business]);

  return (
    <header className="topbar" ref={bar} data-workspace={showPages || undefined}>
      <div className="topbar-glass" ref={glass} aria-hidden="true" />
      <div className="topbar-inner">
        <div className="brand">{brand}{business && user && <Link href={landingPage(user)} scroll={false} aria-label="返回工作台" />}</div>
        <nav className="topnav" aria-label="主导航" inert={!ready}>
          {business ? <>
            {user?.role === "admin" && <Link href="/" scroll={false} className="topnav-item">经营总览</Link>}
            <Suspense fallback={<NavLinks warehouse="" ready={false} />}><BusinessNav /></Suspense>
          </> : <>
            <button type="button" className="topnav-item is-current" aria-current="page"
              onClick={() => window.scrollTo({ top: 0, behavior: motion ? "smooth" : "instant" })}>经营总览</button>
            <NavLinks warehouse={warehouse} ready={ready} />
          </>}
        </nav>
        <div className="topbar-tools" inert={!ready}>
          {user?.canViewInventory && <button className="global-search" type="button" aria-label="搜索库存" aria-keyshortcuts="Control+k Meta+k"
            aria-haspopup="dialog" onClick={() => open("search")}>
            <Search size={17} strokeWidth={1.75} aria-hidden="true" />
            <span>搜型号、编号或 SN</span><kbd>Ctrl K</kbd>
          </button>}
          {business ? <button type="button" className="icon-button business-apps" aria-haspopup="dialog"
            aria-label="全部应用" title="全部应用" onClick={() => open("apps")}><LayoutGrid size={20} /></button>
          : <button className="light-toggle" type="button" aria-pressed={motion}
            aria-label="鼠标跟光" title={motion ? "关闭鼠标跟光" : "开启鼠标跟光"} onClick={onToggleMotion}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="1.6"/>
              <circle cx="17.7" cy="5.7" r="2.8" fill="currentColor"/>
              <path d="M7 13a5 5 0 0 0 5 4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/>
              {!motion && <path d="M3 3l18 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/>}
            </svg>
          </button>}
          {testMode && <span className="demo-tag">测试环境</span>}
          {!business && <span className="mobile-current">经营总览</span>}
          {user?.canViewInventory && <button className="icon-button mobile-search-button" type="button" aria-label="搜索库存"
            aria-haspopup="dialog" onClick={() => open("search")}><Search size={19} strokeWidth={1.75} /></button>}
          <button className="icon-button mobile-menu-button" type="button" aria-label="打开导航"
            aria-haspopup="dialog" onClick={() => open("apps")}><Menu size={20} strokeWidth={1.75} /></button>
        </div>
      </div>
      {showPages && <WorkPageStrip overview={!business}>
        {business && current && <WorkTools key={current} page={pages[0]} />}
      </WorkPageStrip>}
    </header>
  );
}

export default function OriginalHomeRow({ children }: { children: ReactNode }) {
  const { resume, selectWarehouse } = useWorkPages();
  const { user, target, canOpen } = useSession();
  const pathname = usePathname();
  const router = useRouter();
  const signIn = pathname === "/login" || pathname === "/register";
  const business = !signIn && pathname !== "/";
  const [phase, setPhase] = useState<EntryPhase>(signIn ? "login" : "home");
  const [arcPhase, setArcPhase] = useState<HorizonTransition>(signIn ? "waiting" : "direct");
  const surface = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // The logo owns the stage through sc-dock. A direct visit skips the entire entrance.
  const arc = phase === "home" ? arcPhase : "waiting";
  const ready = arc === "direct" || arc === "complete";
  // The approved login handoff is a visible product interaction. Keep its full
  // sequence intact even when the browser has reduced-motion enabled, then let
  // the settled homepage follow the browser preference again.
  const forceTransitionMotion = phase !== "home" || (arc !== "direct" && arc !== "complete");

  function advanceArc(event: AnimationEvent) {
    setArcPhase(current => advanceAfterMotion(current, event.animationName));
  }

  const advanceLogo = useCallback((nextPhase: EntryPhase) => {
    setArcPhase(current => nextPhase === "home" && target.split("?")[0] !== "/" ? "direct" : advanceAfterLogo(current, nextPhase));
    setPhase(nextPhase);
  }, [target]);

  useEffect(() => {
    if (!signIn || !user || ready) return;
    // A cancelled CSS animation (e.g. browser page restoration) must not trap a signed-in user.
    const fallback = window.setTimeout(() => {
      setPhase("home");
      setArcPhase("direct");
    }, 14_000);
    return () => window.clearTimeout(fallback);
  }, [signIn, user, ready]);

  const systemMotion = useMotionPreference();
  const [motionOverride, setMotionOverride] = useState<boolean | null>(null);
  const motion = motionOverride ?? systemMotion;
  const [warehouse, onWarehouse] = useState("");
  const [period, setPeriod] = useState<Period>("thisMonth");
  const admin = user?.role === "admin";
  const directory = useWorkspaceData<WarehouseOption[]>(admin || user?.canViewInventory ? "/api/warehouses" : null);
  const warehouses = directory.data ?? [];
  const scope = new URLSearchParams({ period });
  if (warehouse) scope.set("warehouseId", warehouse);
  const dashboard = useWorkspaceData<DashboardData>(admin && !business ? `/api/dashboard?${scope}` : null);
  const reminders = useWorkspaceData<AlertsData>(admin && !business ? "/api/alerts" : null);
  const stock = dashboard.data;
  const count = (id: string) => id ? stock?.warehouseStock.find(row => row.warehouseId === id)?.count : stock?.allWarehouseStock;
  const [panel, setPanel] = useState<{ key: OverlayKey; warehouse: string; switching?: boolean } | null>(null);
  const switchPage = useCallback(() => {
    setPanel({ key: "apps", warehouse: new URLSearchParams(window.location.search).get("warehouseId") || "", switching: true });
  }, []);
  const open: OpenEntry = (key, orderId) => {
    if (key === "apps" || key === "search" || key === "alerts") {
      const scope = business ? new URLSearchParams(window.location.search).get("warehouseId") : warehouse;
      setPanel({ key, warehouse: scope || "" });
      return;
    }
    if (!canOpen(key)) return;
    const href = key === "pending" ? entryHref(key, { recordId: orderId || "" })
      : key === "returns" ? entryHref(key, { status: "returning" }) : resume(key, warehouse);
    router.push(href, { scroll: false });
  };

  useEffect(() => {
    if (!ready || !signIn || !user) return;
    heading.current?.focus({ preventScroll: true });
    router.replace(target, { scroll: false });
  }, [signIn, ready, router, target, user]);

  useEffect(() => {
    if (!ready) return;
    const handleShortcut = (event: KeyboardEvent) => {
      if (!user?.canViewInventory || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k" || document.querySelector(".desk-dialog[open]")) return;
      event.preventDefault();
      if (panel?.key === "search") surface.current?.querySelector<HTMLInputElement>('dialog[open][data-panel="search"] input')?.focus();
      else setPanel({ key: "search", warehouse: business ? new URLSearchParams(window.location.search).get("warehouseId") || "" : warehouse });
    };
    const closePanel = () => setPanel(null);
    window.addEventListener("keydown", handleShortcut);
    window.addEventListener("popstate", closePanel);
    return () => {
      window.removeEventListener("keydown", handleShortcut);
      window.removeEventListener("popstate", closePanel);
    };
  }, [panel, ready, user, business, warehouse]);

  return (
    <WarehouseContext value={warehouses}><div className="app" data-entry={phase} data-arc={business ? "direct" : arc} data-business={business || undefined}
      data-force-motion={forceTransitionMotion ? "true" : undefined}
      ref={surface} onAnimationEnd={advanceArc}>
      {!business && <Horizon motion={ready && motion} transition={arc} />}
      <span className="arc-reveal-timeline" aria-hidden="true" />
      <TopBar open={open} business={business} warehouse={warehouse} motion={motion} onToggleMotion={() => setMotionOverride(!motion)} ready={ready}
        brand={<>
          <CompanyEntry register={pathname === "/register"} forceMotion={forceTransitionMotion} phase={phase} onPhase={advanceLogo} />
          <span className="product-name" aria-hidden={!ready}>溯格<small>SUGRID</small></span>
        </>}
      />
      <main inert={!ready}>
        {admin && <Activity mode={business ? "hidden" : "visible"}><PagePosition>
          <section className="hero" aria-label="库存概况">
            <div className="scope-line">
              <h1 ref={heading} tabIndex={-1}>在库设备</h1>
              {user.canViewInventory && <WarehousePicker warehouses={warehouses} count={count} value={warehouse} onChange={value => { onWarehouse(value); selectWarehouse(value); }} />}
            </div>
            {user.canViewInventory ? <div className="total" aria-live="polite" aria-busy={dashboard.loading}>
              <strong>{stock?.stats.inStock.toLocaleString("zh-CN") ?? "—"}</strong><span>台</span>
            </div> : <p className="total">当前账号无库存查看权限</p>}
            <button className="button button-primary" type="button" onClick={() => open("purchase")}>
              <Plus size={19} aria-hidden="true" />登记新设备
            </button>
          </section>
          <HomeWorkspace open={open} data={stock} alertCount={reminders.data?.items.length} period={period} setPeriod={setPeriod}
            error={dashboard.error || directory.error} retry={() => { dashboard.retry(); directory.retry(); }} />
        </PagePosition></Activity>}
        {!signIn && <Suspense fallback={null}><WorkPanels switchPage={switchPage} /></Suspense>}
        {children}
      </main>
      {panel && <EntryDialog key={panel.key} current={panel.key} switching={panel.switching} warehouse={panel.warehouse} reminders={reminders} onClose={() => setPanel(null)} />}
      {ready && user && <LogoutDialog />}
    </div></WarehouseContext>
  );
}
