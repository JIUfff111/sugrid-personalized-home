"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type AnimationEvent, type ReactNode } from "react";
import { Menu, Plus, Search } from "lucide-react";
import { CompanyEntry, type EntryPhase } from "../logo-motion/CompanyEntry";
import { Horizon, useMotionPreference } from "./Horizon";
import { advanceAfterLogo, advanceAfterMotion, type HorizonTransition } from "./arc-transition-state";
import { inventoryTotal } from "./inventory-totals";
import { type HomeAction, type OpenEntry } from "./home-entries";
import { WarehousePicker } from "./WarehousePicker";
import { HomeWorkspace } from "./HomeWorkspace";
import { EntryDialog } from "./EntryDialog";

function TopBar({ brand, ready, motion, onToggleMotion, open }: {
  brand: ReactNode;
  ready: boolean;
  motion: boolean;
  onToggleMotion: () => void;
  open: OpenEntry;
}) {
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <div className="brand">{brand}</div>
        <nav className="topnav" aria-label="主导航" inert={!ready}>
          <button type="button" className="topnav-item is-current" aria-current="page"
            onClick={() => window.scrollTo({ top: 0, behavior: motion ? "smooth" : "instant" })}>经营总览</button>
          <button type="button" className="topnav-item" onClick={() => open("inventory")}>在库清单</button>
          <button type="button" className="topnav-item" onClick={() => open("orders")}>采购入库</button>
          <button type="button" className="topnav-item" onClick={() => open("history")}>库存流转</button>
        </nav>
        <div className="topbar-tools" inert={!ready}>
          <button className="global-search" type="button" aria-label="搜索库存" aria-keyshortcuts="Control+k Meta+k"
            aria-haspopup="dialog" onClick={() => open("search")}>
            <Search size={17} strokeWidth={1.75} aria-hidden="true" />
            <span>搜型号、编号或 SN</span><kbd>Ctrl K</kbd>
          </button>
          <button className="light-toggle" type="button" aria-pressed={motion}
            aria-label="鼠标跟光" title={motion ? "关闭鼠标跟光" : "开启鼠标跟光"} onClick={onToggleMotion}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="1.6"/>
              <circle cx="17.7" cy="5.7" r="2.8" fill="currentColor"/>
              <path d="M7 13a5 5 0 0 0 5 4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/>
              {!motion && <path d="M3 3l18 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/>}
            </svg>
          </button>
          <span className="demo-tag">演示数据</span>
          <span className="mobile-current">经营总览</span>
          <button className="icon-button mobile-search-button" type="button" aria-label="搜索库存"
            aria-haspopup="dialog" onClick={() => open("search")}><Search size={19} strokeWidth={1.75} /></button>
          <button className="icon-button mobile-menu-button" type="button" aria-label="打开导航"
            aria-haspopup="dialog" onClick={() => open("apps")}><Menu size={20} strokeWidth={1.75} /></button>
        </div>
      </div>
    </header>
  );
}

export default function OriginalHomeRow() {
  const pathname = usePathname();
  const router = useRouter();
  const [phase, setPhase] = useState<EntryPhase>(() => pathname === "/original-home" ? "home" : "login");
  const [arcPhase, setArcPhase] = useState<HorizonTransition>(() => pathname === "/original-home" ? "direct" : "waiting");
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

  const systemMotion = useMotionPreference();
  const [motionOverride, setMotionOverride] = useState<boolean | null>(null);
  const motion = motionOverride ?? systemMotion;
  const [warehouse, onWarehouse] = useState("");
  const [panel, setPanel] = useState<{ key: HomeAction; orderNumber?: string } | null>(null);
  const open: OpenEntry = (key, orderNumber) => setPanel({ key, orderNumber });
  const total = inventoryTotal(warehouse);

  useEffect(() => {
    if (!ready || pathname !== "/") return;
    heading.current?.focus({ preventScroll: true });
    router.replace("/original-home", { scroll: false });
  }, [pathname, ready, router]);

  useEffect(() => {
    if (!ready) return;
    const handleShortcut = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k") return;
      event.preventDefault();
      if (panel?.key === "search") surface.current?.querySelector<HTMLInputElement>("dialog input")?.focus();
      else setPanel({ key: "search" });
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [panel, ready]);

  return (
    <div className="app" data-entry={phase} data-arc={arc}
      data-force-motion={forceTransitionMotion ? "true" : undefined}
      ref={surface} onAnimationEnd={advanceArc}>
      <Horizon compact={false} motion={ready && motion} surfaceRef={surface} transition={arc} />
      <span className="arc-reveal-timeline" aria-hidden="true" />
      <TopBar open={open} motion={motion} onToggleMotion={() => setMotionOverride(!motion)} ready={ready}
        brand={<>
          <CompanyEntry forceMotion={forceTransitionMotion} phase={phase} onPhase={nextPhase => {
            setArcPhase(current => advanceAfterLogo(current, nextPhase));
            setPhase(nextPhase);
          }} />
          <span className="product-name" aria-hidden={!ready}>溯格<small>SUGRID</small></span>
        </>}
      />
      <main inert={!ready}>
        <section className="hero" aria-label="库存概况">
          <div className="scope-line">
            <h1 ref={heading} tabIndex={-1}>在库设备</h1>
            <WarehousePicker value={warehouse} onChange={onWarehouse} />
          </div>
          <div className="total" aria-live="polite"><strong>{total.toLocaleString("zh-CN")}</strong><span>台</span></div>
          <button className="button button-primary" type="button" onClick={() => open("purchase")}>
            <Plus size={19} aria-hidden="true" />登记新设备
          </button>
        </section>
        <HomeWorkspace open={open} />
      </main>
      {panel && <EntryDialog key={panel.key} initial={panel.key} orderNumber={panel.orderNumber}
        warehouse={warehouse} onClose={() => setPanel(null)} />}
    </div>
  );
}
