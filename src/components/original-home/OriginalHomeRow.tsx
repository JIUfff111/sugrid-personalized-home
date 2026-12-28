"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Activity, Suspense, useCallback, useEffect, useRef, useState, type AnimationEvent, type ReactNode } from "react";
import { LayoutGrid, Menu, Plus, Search } from "lucide-react";
import { CompanyEntry, type EntryPhase } from "../logo-motion/CompanyEntry";
import { Horizon, useMotionPreference } from "./Horizon";
import { advanceAfterLogo, advanceAfterMotion, type HorizonTransition } from "./arc-transition-state";
import { inventoryTotal } from "./inventory-totals";
import { entryHref, resolveEntry, type EntryKey, type OverlayKey, type OpenEntry } from "./home-entries";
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
  return navigation.map(({ key, label }) => {
    const active = key === current;
    return <Link key={key} href={resume(key, warehouse)} prefetch={ready && !active} scroll={false}
      className={`topnav-item${active ? " is-current" : ""}`} aria-current={active ? "page" : undefined}>{label}</Link>;
  });
}

function BusinessNav() {
  const { resume } = useWorkPages();
  const path = usePathname();
  const params = useSearchParams();
  const page = resolveEntry(path, params);
  const routes = [
    { key: "inventory", label: "在库清单", related: ["devices", "analysis", "transfer"] },
    { key: "orders", label: "采购入库", related: ["purchase", "pending", "returns"] },
    { key: "sale", label: "销售出库", related: ["records", "channels"] },
    { key: "rental", label: "租赁管理", related: [] },
    { key: "service", label: "售后处理", related: ["serviceStock"] },
    { key: "history", label: "库存流转", related: [] },
  ] as const;
  return routes.map(({ key, label, related }) => {
    const active = key === page || related.some(entry => entry === page);
    return <Link key={key} href={resume(key, params.get("warehouseId") || "")} prefetch={false} scroll={false}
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
  const showPages = ready && (business || pages.length > 0);
  useEffect(() => {
    const header = bar.current;
    const layer = glass.current;
    if (!ready || !header || !layer) return;

    const fadeStart = 12;
    const fadeEnd = 200;
    let previous = -1;
    const updateMast = () => {
      const scroll = Math.min(fadeEnd, Math.max(fadeStart, window.scrollY));
      if (previous === scroll) return;
      // Obscure passing text before it reaches the logo. Fade the tint over the longer range.
      header.toggleAttribute("data-scrolled", scroll > fadeStart);
      layer.style.opacity = String((scroll - fadeStart) / (fadeEnd - fadeStart));
      // Keep an overlap so small reversals don't restart the ink transition.
      if (scroll >= 100) header.toggleAttribute("data-mast-light", true);
      else if (scroll <= 82) header.toggleAttribute("data-mast-light", false);
      previous = scroll;
    };
    updateMast();
    window.addEventListener("scroll", updateMast, { passive: true });
    return () => window.removeEventListener("scroll", updateMast);
  }, [ready]);

  return (
    <header className="topbar" ref={bar} data-workspace={showPages || undefined}>
      <div className="topbar-glass" ref={glass} aria-hidden="true" />
      <div className="topbar-inner">
        <div className="brand">{brand}{business && <Link href="/original-home" scroll={false} aria-label="返回经营总览" />}</div>
        <nav className="topnav" aria-label="主导航" inert={!ready}>
          {business ? <>
            <Link href="/original-home" scroll={false} className="topnav-item">经营总览</Link>
            <Suspense fallback={<NavLinks warehouse="" ready={false} />}><BusinessNav /></Suspense>
          </> : <>
            <button type="button" className="topnav-item is-current" aria-current="page"
              onClick={() => window.scrollTo({ top: 0, behavior: motion ? "smooth" : "instant" })}>经营总览</button>
            <NavLinks warehouse={warehouse} ready={ready} />
          </>}
        </nav>
        <div className="topbar-tools" inert={!ready}>
          <button className="global-search" type="button" aria-label="搜索库存" aria-keyshortcuts="Control+k Meta+k"
            aria-haspopup="dialog" onClick={() => open("search")}>
            <Search size={17} strokeWidth={1.75} aria-hidden="true" />
            <span>搜型号、编号或 SN</span><kbd>Ctrl K</kbd>
          </button>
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
          <span className="demo-tag">演示数据</span>
          {!business && <span className="mobile-current">经营总览</span>}
          <button className="icon-button mobile-search-button" type="button" aria-label="搜索库存"
            aria-haspopup="dialog" onClick={() => open("search")}><Search size={19} strokeWidth={1.75} /></button>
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
  const pathname = usePathname();
  const router = useRouter();
  const signIn = pathname === "/" || pathname === "/login" || pathname === "/register";
  const business = !signIn && pathname !== "/original-home";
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
    setArcPhase(current => advanceAfterLogo(current, nextPhase));
    setPhase(nextPhase);
  }, []);

  const systemMotion = useMotionPreference();
  const [motionOverride, setMotionOverride] = useState<boolean | null>(null);
  const motion = motionOverride ?? systemMotion;
  const [warehouse, onWarehouse] = useState("");
  const [panel, setPanel] = useState<{ key: OverlayKey; warehouse: string; switching?: boolean } | null>(null);
  const switchPage = useCallback(() => {
    setPanel({ key: "apps", warehouse: new URLSearchParams(window.location.search).get("warehouseId") || "", switching: true });
  }, []);
  const open: OpenEntry = (key, orderNumber) => {
    if (key === "apps" || key === "search" || key === "alerts") {
      const scope = business ? new URLSearchParams(window.location.search).get("warehouseId") : warehouse;
      setPanel({ key, warehouse: scope || "" });
      return;
    }
    router.push(orderNumber ? entryHref(key, { orderNumber }) : resume(key, warehouse), { scroll: false });
  };
  const total = inventoryTotal(warehouse);

  useEffect(() => {
    if (!ready || !signIn) return;
    heading.current?.focus({ preventScroll: true });
    router.replace("/original-home", { scroll: false });
  }, [signIn, ready, router]);

  useEffect(() => {
    if (!ready) return;
    const handleShortcut = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k" || document.querySelector(".desk-dialog[open]")) return;
      event.preventDefault();
      if (panel?.key === "search") surface.current?.querySelector<HTMLInputElement>('dialog[open][data-panel="search"] input')?.focus();
      else setPanel({ key: "search", warehouse: "" });
    };
    const closePanel = () => setPanel(null);
    window.addEventListener("keydown", handleShortcut);
    window.addEventListener("popstate", closePanel);
    return () => {
      window.removeEventListener("keydown", handleShortcut);
      window.removeEventListener("popstate", closePanel);
    };
  }, [panel, ready]);

  return (
    <div className="app" data-entry={phase} data-arc={business ? "direct" : arc} data-business={business || undefined}
      data-force-motion={forceTransitionMotion ? "true" : undefined}
      ref={surface} onAnimationEnd={advanceArc}>
      <Horizon compact={business} motion={ready && motion} transition={business ? "direct" : arc} />
      <span className="arc-reveal-timeline" aria-hidden="true" />
      <TopBar open={open} business={business} warehouse={warehouse} motion={motion} onToggleMotion={() => setMotionOverride(!motion)} ready={ready}
        brand={<>
          <CompanyEntry register={pathname === "/register"} forceMotion={forceTransitionMotion} phase={phase} onPhase={advanceLogo} />
          <span className="product-name" aria-hidden={!ready}>溯格<small>SUGRID</small></span>
        </>}
      />
      <main inert={!ready}>
        <Activity mode={business ? "hidden" : "visible"}><PagePosition>
          <section className="hero" aria-label="库存概况">
            <div className="scope-line">
              <h1 ref={heading} tabIndex={-1}>在库设备</h1>
              <WarehousePicker value={warehouse} onChange={value => { onWarehouse(value); selectWarehouse(value); }} />
            </div>
            <div className="total" aria-live="polite"><strong>{total.toLocaleString("zh-CN")}</strong><span>台</span></div>
            <button className="button button-primary" type="button" onClick={() => open("purchase")}>
              <Plus size={19} aria-hidden="true" />登记新设备
            </button>
          </section>
          <HomeWorkspace open={open} />
        </PagePosition></Activity>
        <Suspense fallback={null}><WorkPanels switchPage={switchPage} /></Suspense>
        {children}
      </main>
      {panel && <EntryDialog key={panel.key} current={panel.key} switching={panel.switching} warehouse={panel.warehouse} onClose={() => setPanel(null)} />}
    </div>
  );
}
