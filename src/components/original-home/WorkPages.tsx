"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  createContext, startTransition, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode,
} from "react";
import { ChevronDown, PanelsTopLeft, X } from "lucide-react";
import { ActionDialog } from "../business/WorkControls";
import { warehouseHref, workTarget, type EntryKey, type WorkTarget } from "./home-entries";
import { bindDraft, pageAddresses, removePages, restorePages, scopeInventory, visitPage, type WorkPage, type Workspace } from "./work-pages";

const sessionKey = "sugrid.work-pages.v1";
const home = "/original-home";

function readSession() {
  try {
    const { hrefs, recent } = JSON.parse(sessionStorage.getItem(sessionKey) || "{}");
    if (Array.isArray(hrefs) && Array.isArray(recent)) {
      return restorePages(hrefs.flatMap(href => typeof href === "string" ? workTarget(href) || [] : []), recent);
    }
  } catch { /* Storage is optional, including in private browsing. */ }
  return restorePages([]);
}

type WorkContext = {
  state: Workspace;
  navigate: (href: string) => void;
  resume: (key: EntryKey, warehouse?: string) => string;
  selectWarehouse: (warehouse: string) => void;
  close: (pages: WorkPage[]) => void;
  change: (id: string, dirty: boolean) => void;
  saved: (href: string) => void;
  finish: (id: string, href?: string) => void;
};

const Context = createContext<WorkContext | null>(null);
export const useWorkPages = () => useContext(Context)!;
export const PageRoute = createContext<{ page: WorkTarget; params: URLSearchParams } | null>(null);

export function WorkPagesProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [workspace, setWorkspace] = useState<Workspace>();
  const [pending, setPending] = useState<WorkPage[]>([]);
  const [homeScope, selectWarehouse] = useState<string>();
  const initial = useRef<Workspace>(undefined);
  const state = workspace ?? { pages: [] };
  const dirty = state.pages.some(page => page.dirty);

  const navigate = useCallback((href: string) => {
    initial.current ??= readSession();
    const restored = initial.current;
    const target = workTarget(href);
    setWorkspace(previous => visitPage(previous ?? restored, target));
    setPending(previous => previous.length ? [] : previous);
    selectWarehouse(undefined);
  }, []);

  useEffect(() => {
    if (!workspace) return;
    try {
      sessionStorage.setItem(sessionKey, JSON.stringify(pageAddresses(workspace.pages)));
    } catch { /* The live work pages still function with storage disabled. */ }
  }, [workspace]);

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
      if (!previous || !previous.pages.some(page => page.id === id && page.dirty !== dirty)) return previous;
      return { ...previous, pages: previous.pages.map(page => page.id === id ? { ...page, dirty } : page) };
    });
  }, []);

  function resume(key: EntryKey, warehouse = "") {
    const href = warehouseHref(key, warehouse);
    const existing = state.pages.find(page => page.id === key);
    if (key === "inventory" && existing && homeScope !== undefined) return scopeInventory(existing.href, homeScope);
    if (key === "purchase") {
      if (homeScope !== undefined) return href;
      return existing?.href ?? state.pages.find(page => page.id.startsWith("purchase:"))?.href ?? href;
    }
    return existing?.href ?? href;
  }

  function saved(href: string) {
    const target = workTarget(href);
    if (!target) return;
    startTransition(() => {
      setWorkspace(previous => previous && bindDraft(previous, target));
      window.history.replaceState(null, "", href);
    });
  }

  function discard(pages: WorkPage[], destination?: string) {
    const ids = pages.map(page => page.id);
    const remaining = removePages(state, ids);
    setPending([]);
    startTransition(() => {
      setWorkspace(previous => previous && removePages(previous, ids));
      if (destination || (state.current && !remaining.current)) {
        router.replace(destination || remaining.pages[0]?.href || home, { scroll: false });
      }
    });
  }

  function close(pages: WorkPage[]) {
    if (pages.some(page => page.dirty)) setPending(pages);
    else discard(pages);
  }

  function finish(id: string, href?: string) {
    discard(state.pages.filter(page => page.id === id), href);
  }

  const unsaved = pending.filter(page => page.dirty);
  return <Context value={{ state, navigate, resume, selectWarehouse, close, saved, change, finish }}>
    {children}
    {unsaved.length > 0 && <ActionDialog title="采购单有未保存的修改" onClose={() => setPending([])} footer={<>
      <button className="work-discard" onClick={() => discard(pending)}>放弃修改</button>
      <button className="button button-primary work-action" onClick={() => {
        setPending([]);
        if (unsaved[0].id !== state.current) router.push(unsaved[0].href, { scroll: false });
      }}>继续编辑</button>
    </>}>
      <p className="work-warning">「{unsaved.map(page => page.title).join("」、「")}」中的修改尚未保存。放弃后将关闭{pending.length > 1 ? `所选的 ${pending.length} 个工作页` : "这张采购单"}。</p>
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

export function WorkPageStrip({ title }: { title: string }) {
  const { state: { pages, current } } = useWorkPages();
  const route = useContext(PageRoute);
  const rail = useRef<HTMLElement>(null);
  const active = route?.page.id === current && !!current;
  useLayoutEffect(() => {
    const container = rail.current;
    const item = container?.querySelector<HTMLElement>("[data-current]");
    if (!container || !item) return;
    const left = item.offsetLeft;
    const right = left + item.offsetWidth;
    if (left < container.scrollLeft) container.scrollLeft = left;
    else if (right > container.scrollLeft + container.clientWidth) container.scrollLeft = right - container.clientWidth;
  }, [current, pages.length]);
  if (!active) return <h1>{title}</h1>;
  return <nav className="work-rail" aria-label="打开的工作页" ref={rail}>
    {pages.toSorted((a, b) => a.position - b.position).map(page => <div key={page.id}
      data-current={page.id === current || undefined} data-previous={page === pages[1] || undefined}>
      {page.id === current ? <h1 title={page.title}>{page.title}</h1> :
        <Link scroll={false} prefetch={false} href={page.href} title={page.title}>{page.title}</Link>}
      {page.dirty && <span className="work-unsaved" title="未保存"><span className="sr-only">未保存</span></span>}
      <ClosePage page={page} />
    </div>)}
  </nav>;
}

export function WorkPageMenu({ overview }: { overview: boolean }) {
  const { state: { current, pages }, close } = useWorkPages();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const others = pages.filter(page => page.id !== current);
  const saved = pages.filter(page => !page.dirty);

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
      onClick={() => setOpen(!open)}><PanelsTopLeft size={17} aria-hidden /><span>工作页</span>{pages.length}<ChevronDown size={14} aria-hidden /></button>
    {open && <nav className="work-menu" aria-label="管理工作页">
      <div className="work-menu-list">
        <div><Link href={home} scroll={false} aria-current={overview ? "page" : undefined} onNavigate={() => setOpen(false)}>经营总览</Link></div>
        {pages.map(page => <div key={page.id}>
          <Link href={page.href} prefetch={false} scroll={false} aria-current={current === page.id ? "page" : undefined} onNavigate={() => setOpen(false)}>
            <span>{page.title}</span>{page.dirty && <small>未保存</small>}
          </Link>
          <ClosePage page={page} dismiss={dismiss} />
        </div>)}
      </div>
      {pages.length > 0 && <footer>
        <button disabled={!others.length} onClick={() => { dismiss(); close(others); }}>关闭其他</button>
        <button disabled={!saved.length} onClick={() => { dismiss(); close(saved); }}>关闭已保存页面</button>
      </footer>}
    </nav>}
  </div>;
}
