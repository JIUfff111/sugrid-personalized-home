"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  createContext, startTransition, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode,
} from "react";
import { ChevronDown, House, PanelsTopLeft, Search, X } from "lucide-react";
import { ActionDialog } from "../business/WorkControls";
import type { SessionUser } from "@/lib/auth";
import { allowedAddress, entries, landingPage, warehouseHref, workTarget, type EntryKey, type WorkTarget } from "./home-entries";
import { useSession } from "./SessionProvider";
import { usePageRoute } from "./page-route";
import { inventoryChanged } from "./use-workspace-data";
import { requestData } from "@/lib/workspace-api";
import { subscribeToChanges, workspaceRevision } from "./workspace-updates";
import { applyReceipt, bindDraft, nameWorkbooks, pageAddresses, removePages, restorePages, scopeInventory, visiblePages, visitPage, type WorkPage, type Workspace } from "./work-pages";

function readSession(sessionKey: string, user: SessionUser) {
  try {
    const { hrefs, recent } = JSON.parse(sessionStorage.getItem(sessionKey) || "{}");
    if (Array.isArray(hrefs) && Array.isArray(recent)) {
      const saved = restorePages(hrefs.flatMap(href => typeof href === "string" ? workTarget(href) || [] : []), recent);
      return { pages: saved.pages.filter(page => allowedAddress(user, page.href)) };
    }
  } catch { /* Storage is optional, including in private browsing. */ }
  return restorePages([]);
}

type WorkContext = {
  state: Workspace;
  navigate: (href: string) => void;
  pause: () => void;
  resume: (key: EntryKey, warehouse?: string) => string;
  selectWarehouse: (warehouse: string) => void;
  close: (pages: WorkPage[]) => void;
  change: (id: string, dirty: boolean) => void;
  receive: (source: WorkTarget, href: string) => void;
  saved: (href: string, sourceId: string) => void;
  finish: (id: string, href?: string, inventoryIds?: string[]) => void;
  onDiscard: (id: string, release?: () => void) => void;
  receipt?: { orderId: string; ids: string[] };
};

const Context = createContext<WorkContext | null>(null);
export const useWorkPages = () => useContext(Context)!;
export function usePageChanges(dirty: boolean) {
  const { change, state: { current } } = useWorkPages();
  const { page } = usePageRoute();
  // An editor can mount with selected devices before its page is registered.
  useLayoutEffect(() => {
    if (current === page.id) change(page.id, dirty);
  }, [change, current, page.id, dirty]);
}

function protectedPage(page: WorkPage) {
  return page.dirty || page.paused;
}

type BookTitle = { id: string; name: string };

function useBookTitles(workspace: Workspace | undefined, user?: SessionUser) {
  const [names, setNames] = useState<{ scope: string; titles: BookTitle[] }>();
  const scope = JSON.stringify([user?.id, user?.workbookPermissions]);
  const revision = useSyncExternalStore(subscribeToChanges, () => workspaceRevision("/api/workbooks"), () => 0);
  const keys = JSON.stringify(workspace?.pages.filter(page => page.id.startsWith("book:")).map(page => page.id.slice(5)).sort() ?? []);
  useEffect(() => {
    const ids: string[] = JSON.parse(keys);
    if (!ids.length) return;
    const controller = new AbortController();
    const groups: Promise<BookTitle[]>[] = [];
    for (let start = 0; start < ids.length; start += 50) {
      const query = new URLSearchParams(ids.slice(start, start + 50).map(id => ["id", id]));
      groups.push(requestData<BookTitle[]>("/api/workbooks?" + query, { signal: controller.signal }));
    }
    Promise.all(groups).then(rows => {
      if (!controller.signal.aborted) setNames({ scope, titles: rows.flat() });
    }).catch(() => { /* The editor handles unavailable books and retries. */ });
    return () => controller.abort();
  }, [keys, scope, revision]);
  return useMemo(() => nameWorkbooks(workspace ?? { pages: [] }, names?.scope === scope ? names.titles : []), [workspace, scope, names]);
}

export function WorkPagesProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { user, sessionKey } = useSession();
  const [workspace, setWorkspace] = useState<Workspace>();
  const [pending, setPending] = useState<WorkPage[]>([]);
  const [receipt, setReceipt] = useState<WorkContext["receipt"]>();
  const [completedHref, setCompletedHref] = useState("");
  const [homeScope, selectWarehouse] = useState<string>();
  const initial = useRef<Workspace>(undefined);
  const state = useBookTitles(workspace, user);
  const dirty = state.pages.some(protectedPage);
  // An Activity suspends effects while hidden. Release editor resources only
  // when the corresponding work page actually closes, including batch closes.
  const releases = useRef(new Map<string, () => void>());
  const onDiscard = useCallback((id: string, release?: () => void) => {
    if (release) releases.current.set(id, release);
    else releases.current.delete(id);
  }, []);
  useEffect(() => {
    if (!workspace) return;
    for (const [id, release] of releases.current) {
      if (workspace.pages.some(page => page.id === id)) continue;
      releases.current.delete(id);
      release();
    }
  }, [workspace]);
  useEffect(() => {
    const leave = () => releases.current.forEach(release => release());
    window.addEventListener("pagehide", leave);
    return () => window.removeEventListener("pagehide", leave);
  }, []);

  const navigate = useCallback((href: string) => {
    if (!user || !sessionKey) return;
    initial.current ??= readSession(sessionKey, user);
    const restored = initial.current;
    const target = workTarget(href);
    setWorkspace(previous => {
      const current = previous ?? restored;
      const denied = current.pages.filter(page => !allowedAddress(user, page.href));
      return visitPage(denied.length ? removePages(current, denied.map(page => page.id)) : current, target);
    });
    setPending(previous => previous.length ? [] : previous);
    selectWarehouse(undefined);
  }, [sessionKey, user]);

  useEffect(() => {
    if (!workspace || !sessionKey) return;
    try {
      sessionStorage.setItem(sessionKey, JSON.stringify(pageAddresses(workspace.pages)));
    } catch { /* The live work pages still function with storage disabled. */ }
  }, [workspace, sessionKey]);

  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const change = useCallback((id: string, dirty: boolean) => {
    setWorkspace(previous => {
      const item = previous?.pages.find(page => page.id === id);
      if (!previous || !item || item.dirty === dirty) return previous;
      return { ...previous, pages: previous.pages.map(page => page === item ? { ...page, dirty } : page) };
    });
  }, []);

  function pause() {
    setWorkspace(previous => {
      if (!previous?.current) return previous;
      const [current, ...others] = previous.pages;
      return { ...previous, pages: [{ ...current, paused: true }, ...others] };
    });
  }

  function resume(key: EntryKey, warehouse = "") {
    const href = warehouseHref(key, warehouse);
    // workTarget reuses only the matching new-order form. An unrelated
    // supplier, model or warehouse tab must never supply the order header.
    if (key === "purchase") return href;
    const existing = state.pages.find(page => {
      if (page.id === key) return true;
      if (page.entry !== key) return false;
      if (key === "workbook" || page.id === "print-preview") return false;
      return true;
    });
    if (key === "inventory" && existing && homeScope !== undefined) return scopeInventory(existing.href, homeScope);
    return existing?.href ?? href;
  }

  function receive(source: WorkTarget, href: string) {
    const target = workTarget(href);
    if (!target || source.id !== target.id) return;
    startTransition(() => {
      setWorkspace(previous => previous && applyReceipt(previous, source, target));
      const active = workTarget(window.location.pathname + window.location.search);
      if (active?.href === source.href && active.href !== target.href) window.history.replaceState(null, "", target.href);
    });
  }

  function saved(href: string, sourceId: string) {
    const target = workTarget(href);
    if (!target) return;
    inventoryChanged();
    startTransition(() => {
      setWorkspace(previous => previous && bindDraft(previous, target, sourceId));
      const current = workTarget(window.location.pathname + window.location.search);
      if (current?.id === sourceId) window.history.replaceState(null, "", href);
    });
  }

  function discard(pages: WorkPage[], destination?: string) {
    const ids = pages.map(page => page.id);
    const remaining = removePages(state, ids);
    setPending([]);
    startTransition(() => {
      setWorkspace(previous => previous && removePages(previous, ids));
      if (destination || (state.current && !remaining.current)) {
        router.replace(destination || remaining.pages[0]?.href || landingPage(user!), { scroll: false });
      }
    });
  }

  function close(pages: WorkPage[]) {
    if (pages.some(protectedPage)) setPending(pages);
    else discard(pages);
  }

  function finish(id: string, href?: string, inventoryIds?: string[]) {
    const current = workTarget(window.location.pathname + window.location.search);
    if (href && inventoryIds?.length) {
      const orderId = new URL(href, window.location.origin).searchParams.get("recordId");
      if (orderId) setReceipt({ orderId, ids: inventoryIds });
      setCompletedHref(current?.id === id ? "" : href);
    }
    if (inventoryIds || id.startsWith("draft:")) inventoryChanged();
    startTransition(() => {
      setWorkspace(previous => previous && removePages(previous, [id]));
      if (href && current?.id === id) router.replace(href, { scroll: false });
    });
  }

  const unsaved = pending.filter(protectedPage);
  return <Context value={{ state, navigate, resume, selectWarehouse, close, saved, receive, change, finish, pause, onDiscard, receipt }}>
    {children}
    {completedHref && <div className="session-warning" role="status">采购单已入库
      <Link href={completedHref} onNavigate={() => setCompletedHref("")}>查看回执</Link>
      <button type="button" onClick={() => setCompletedHref("")}>关闭</button>
    </div>}
    {unsaved.length > 0 && <ActionDialog title="关闭未完成的工作页？" onClose={() => setPending([])} footer={<>
      <button className="work-discard" onClick={() => discard(pending)}>放弃修改</button>
      <button className="button button-primary work-action" onClick={() => {
        setPending([]);
        if (unsaved[0].id !== state.current) router.push(unsaved[0].href, { scroll: false });
      }}>继续编辑</button>
    </>}>
      <p className="work-warning">「{unsaved.map(page => page.title).join("」、「")}」还有未保存或暂放的内容。放弃后将关闭{pending.length > 1 ? `所选的 ${pending.length} 个工作页` : "此工作页"}。</p>
    </ActionDialog>}
  </Context>;
}

function ClosePage({ page, dismiss }: { page: WorkPage; dismiss?: () => void }) {
  const { close } = useWorkPages();
  return <button type="button" className="work-close" aria-label={`关闭${page.title}`} onClick={() => {
    dismiss?.();
    close([page]);
  }}><X size={15} aria-hidden /></button>;
}

export function WorkPageStrip({ overview, children }: { overview: boolean; children?: ReactNode }) {
  const { state: { pages, current } } = useWorkPages();
  const rail = useRef<HTMLElement>(null);
  const [capacity, setCapacity] = useState(2);
  const visible = visiblePages(pages, capacity);
  useLayoutEffect(() => {
    const container = rail.current;
    if (!container) return;
    function measure(width: number) {
      setCapacity(width < 157 ? 1 : Math.max(2, Math.floor(width / 118)));
    }
    measure(container.clientWidth);
    const observer = new ResizeObserver(([entry]) => measure(entry.contentRect.width));
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const container = rail.current;
    const selected = container?.querySelector<HTMLElement>("[data-current]");
    if (!container || !selected) return;
    // The active item can move when labels, badges or the warehouse picker resize.
    const align = () => {
      const left = selected.offsetLeft;
      const width = selected.offsetWidth;
      container.style.setProperty("--tab-left", `${left}px`);
      container.style.setProperty("--tab-width", `${width}px`);
    };
    align();
    const observer = new ResizeObserver(align);
    for (const item of container.children) observer.observe(item);
    return () => observer.disconnect();
  }, [current, pages, capacity]);

  return <div className="work-bar">
    <WorkPageMenu overview={overview} />
    <nav className="work-rail" aria-label="打开的工作页" ref={rail}>
      {visible.map(page => <div key={page.id} data-current={page.id === current || undefined}>
        <Link scroll={false} prefetch={false} href={page.href} title={page.title}
          aria-current={page.id === current ? "page" : undefined}>{page.title}</Link>
        {protectedPage(page) && <span className="work-unsaved" title={page.dirty ? "未保存" : "已暂放"}>
          <span className="sr-only">{page.dirty ? "未保存" : "已暂放"}</span>
        </span>}
        <ClosePage page={page} />
      </div>)}
    </nav>
    {children}
  </div>;
}

function WorkPageMenu({ overview }: { overview: boolean }) {
  const { user } = useSession();
  const { state: { current, pages }, close } = useWorkPages();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const others = pages.filter(page => page.id !== current);
  const saved = pages.filter(page => !protectedPage(page));
  const term = query.trim().toLowerCase();
  const matches = pages.filter(page => `${page.title} ${entries[page.entry].label}`.toLowerCase().includes(term));

  useEffect(() => {
    if (!open) return;
    function outside(event: Event) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    }
    const hide = () => setOpen(false);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    window.addEventListener("popstate", hide);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      window.removeEventListener("popstate", hide);
    };
  }, [open]);

  function dismiss() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  return <div className="work-switch" ref={root} onKeyDown={event => {
    if (open && event.key === "Escape") dismiss();
  }}>
    <button ref={trigger} type="button" className="work-trigger" aria-expanded={open} aria-label={`工作页 ${pages.length}`}
      onClick={() => { setQuery(""); setOpen(!open); }}><PanelsTopLeft size={17} aria-hidden /><span>工作页</span>{pages.length}<ChevronDown size={14} aria-hidden /></button>
    {open && <nav className="work-menu" aria-label="管理工作页">
      {pages.length > 5 && <label className="work-find"><Search size={16} /><input type="search" value={query}
        onChange={event => setQuery(event.target.value)} placeholder="查找工作页或单号" aria-label="查找工作页或单号" /></label>}
      <div className="work-menu-list">
        {!term && user?.role === "admin" && <div><Link href="/" scroll={false} aria-current={overview ? "page" : undefined} onNavigate={() => setOpen(false)}><House size={16} />经营总览</Link></div>}
        {matches.map(page => {
          const Icon = entries[page.entry].icon;
          return <div key={page.id}>
            <Link href={page.href} prefetch={false} scroll={false} aria-current={current === page.id ? "page" : undefined} onNavigate={() => setOpen(false)}>
              <Icon size={16} /><span title={page.title}>{page.title}</span>{protectedPage(page) && <small>{page.dirty ? "未保存" : "已暂放"}</small>}
            </Link>
            <ClosePage page={page} dismiss={dismiss} />
          </div>;
        })}
        {!matches.length && <p role="status">没有匹配的工作页</p>}
      </div>
      {!term && <footer>
        <button disabled={!others.length} onClick={() => { dismiss(); close(others); }}>关闭其他</button>
        <button disabled={!saved.length} onClick={() => { dismiss(); close(saved); }}>关闭已保存页面</button>
      </footer>}
    </nav>}
  </div>;
}
