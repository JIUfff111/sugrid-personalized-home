"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type AnimationEvent, type ReactNode, type RefObject } from "react";
import { ArrowLeftRight, Boxes, ChevronDown, LayoutDashboard, Menu, PackageCheck, Plus, Search, X, type LucideIcon } from "lucide-react";
import { CompanyEntry, type EntryPhase } from "../logo-motion/CompanyEntry";
import { Horizon, useMotionPreference } from "./Horizon";
import { advanceAfterLogo, advanceAfterMotion, type HorizonTransition } from "./arc-transition-state";
import { warehouseOptions, inventoryTotal } from "./inventory-totals";

// V2 InventoryWorkspace excerpts: navigation, TopBar and Overview's first section.
type ViewKey = "overview" | "inventory" | "receiving" | "flow";

const navigation: Array<{ key: ViewKey; label: string; icon: LucideIcon }> = [
  { key: "overview", label: "经营总览", icon: LayoutDashboard },
  { key: "inventory", label: "在库清单", icon: Boxes },
  { key: "receiving", label: "采购入库", icon: PackageCheck },
  { key: "flow", label: "库存流转", icon: ArrowLeftRight },
];

const viewMeta: Record<ViewKey, { title: string; hint: string }> = {
  overview: { title: "经营总览", hint: "库存、质检和入库进度" },
  inventory: { title: "在库清单", hint: "逐台核对库存设备与状态" },
  receiving: { title: "采购入库", hint: "采购单点收与质检进度" },
  flow: { title: "库存流转", hint: "按时间查看入库、调拨、预留、售后与出库" },
};

function TopBar({
  view,
  onChangeView,
  searchTerm,
  onSearchChange,
  searchRef, motion, onToggleMotion, brand, ready,
}: {
  brand: ReactNode;
  ready: boolean;
  motion: boolean;
  onToggleMotion: () => void;
  view: ViewKey;
  onChangeView: (view: ViewKey) => void;
  searchTerm: string;
  onSearchChange: (value: string) => void;
  searchRef: RefObject<HTMLInputElement | null>;
}) {
  const [navOpen, setNavOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const mobileSearchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (searchOpen) mobileSearchRef.current?.focus();
  }, [searchOpen]);

  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setNavOpen(false);
        setSearchOpen(false);
      }
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, []);

  const select = (nextView: ViewKey) => {
    onChangeView(nextView);
    setNavOpen(false);
  };

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <div className="brand">{brand}</div>

        <nav className="topnav" aria-label="主导航" inert={!ready}>
          {navigation.map((entry) => {
            const Icon = entry.icon;
            const active = view === entry.key;
            return (
              <button
                type="button"
                className={`topnav-item${active ? " is-current" : ""}`}
                key={entry.key}
                disabled
                aria-current={active ? "page" : undefined}
                aria-disabled={active ? undefined : true}
                onClick={() => select(entry.key)}
              >
                <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
                {entry.label}
              </button>
            );
          })}
        </nav>

        <div className="topbar-tools" inert={!ready}>
          <label className="global-search">
            <Search size={17} strokeWidth={1.75} aria-hidden="true" />
            <input
              ref={searchRef}
              value={searchTerm}
              onChange={(event) => onSearchChange(event.target.value)}
              placeholder="搜型号、编号或 SN"
              aria-label="搜索型号、序列号或编号"
            />
            {searchTerm ? (
              <button className="search-clear" type="button" aria-label="清空搜索" onClick={() => onSearchChange("")}>
                <X size={15} strokeWidth={1.75} />
              </button>
            ) : (
              <kbd>Ctrl K</kbd>
            )}
          </label>
          {view === "overview" && <button className="light-toggle" type="button" aria-pressed={motion}
            aria-label="鼠标跟光" title={motion ? "关闭鼠标跟光" : "开启鼠标跟光"} onClick={onToggleMotion}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="1.6"/>
              <circle cx="17.7" cy="5.7" r="2.8" fill="currentColor"/>
              <path d="M7 13a5 5 0 0 0 5 4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/>
              {!motion && <path d="M3 3l18 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/>}
            </svg>
          </button>}
          <span className="demo-tag">演示数据</span>
          <span className="mobile-current">{viewMeta[view].title}</span>
          <button
            className="icon-button mobile-search-button"
            type="button"
            aria-label="搜索库存"
            aria-expanded={searchOpen || Boolean(searchTerm)}
            onClick={() => {
              setSearchOpen((open) => !open);
              setNavOpen(false);
            }}
          >
            <Search size={19} strokeWidth={1.75} />
          </button>
          <button
            className="icon-button mobile-menu-button"
            type="button"
            aria-label="打开导航"
            aria-expanded={navOpen}
            onClick={() => {
              setNavOpen((open) => !open);
              setSearchOpen(false);
            }}
          >
            {navOpen ? <X size={20} strokeWidth={1.75} /> : <Menu size={20} strokeWidth={1.75} />}
          </button>
        </div>
      </div>

      <div className={`mobile-search-row${searchOpen || searchTerm ? " is-open" : ""}`} inert={!ready}>
        <label className="global-search">
          <Search size={17} strokeWidth={1.75} aria-hidden="true" />
          <input
            ref={mobileSearchRef}
            value={searchTerm}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="搜型号、编号或 SN"
            aria-label="搜索型号、序列号或编号"
          />
          {searchTerm && (
            <button className="search-clear" type="button" aria-label="清空搜索" onClick={() => onSearchChange("")}>
              <X size={15} strokeWidth={1.75} />
            </button>
          )}
        </label>
      </div>

      <nav className={`mobile-nav${navOpen ? " is-open" : ""}`} aria-label="主导航" inert={!ready}>
        {navigation.map((entry) => {
          const Icon = entry.icon;
          const active = view === entry.key;
          return (
            <button
              type="button"
              className={`topnav-item${active ? " is-current" : ""}`}
              key={entry.key}
              disabled
              aria-current={active ? "page" : undefined}
              aria-disabled={active ? undefined : true}
              onClick={() => select(entry.key)}
            >
              <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
              {entry.label}
            </button>
          );
        })}
      </nav>

      {navOpen && <button className="mobile-scrim" type="button" aria-label="关闭导航" onClick={() => setNavOpen(false)} />}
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
  const [searchTerm, onSearchChange] = useState("");
  const [warehouse, onWarehouse] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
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
      if (searchRef.current?.getClientRects().length) searchRef.current.focus();
      else document.querySelector<HTMLButtonElement>(".mobile-search-button")?.click();
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [ready]);

  return (
    <div className="app" data-entry={phase} data-arc={arc}
      data-force-motion={forceTransitionMotion ? "true" : undefined}
      ref={surface} onAnimationEnd={advanceArc}>
      <Horizon compact={false} motion={ready && motion} surfaceRef={surface} transition={arc} />
      <span className="arc-reveal-timeline" aria-hidden="true" />
      <TopBar view="overview" onChangeView={() => {}} searchTerm={searchTerm} onSearchChange={onSearchChange}
        searchRef={searchRef} motion={motion} onToggleMotion={() => setMotionOverride(!motion)}
        ready={ready}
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
          <label className="scope">
            <select aria-label="选择库存仓库" value={warehouse} onChange={(event) => onWarehouse(event.target.value)}>
              <option value="">全部仓库</option>
              {warehouseOptions.map(name => <option key={name}>{name}</option>)}
            </select>
            <ChevronDown size={15} strokeWidth={2} aria-hidden="true"/>
          </label>
        </div>
        <div className="total" aria-live="polite"><strong>{total.toLocaleString("zh-CN")}</strong><span>台</span></div>
        <button className="button button-primary" type="button" disabled>
          <Plus size={19} aria-hidden="true"/> 登记新设备
        </button>
      </section>
      </main>
    </div>
  );
}
