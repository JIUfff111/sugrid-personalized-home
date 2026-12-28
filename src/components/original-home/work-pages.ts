import type { WorkTarget } from "./home-entries";

// Keep the menu in most-recent order and the heading in opening order.
export type WorkPage = WorkTarget & { position: number; mounted: boolean; dirty: boolean; paused?: boolean };
export type Workspace = { pages: WorkPage[]; current?: string };

export function restorePages(targets: WorkTarget[], recent: number[] = []): Workspace {
  const pages: WorkPage[] = [];
  for (const target of targets) {
    if (pages.some(page => page.id === target.id)) continue;
    pages.push({ ...target, position: pages.length, mounted: false, dirty: false });
  }
  const order = new Map(recent.map((position, index) => [position, index]));
  pages.sort((a, b) => (order.get(a.position) ?? pages.length) - (order.get(b.position) ?? pages.length));
  return { pages };
}

export function pageAddresses(pages: WorkPage[]) {
  const ordered = pages.toSorted((a, b) => a.position - b.position);
  return { hrefs: ordered.map(page => page.href), recent: pages.map(page => ordered.indexOf(page)) };
}

// Detail and review dialogs belong to a navigation action. Returning via the
// tab resumes the list/editor. Browser Back can still replay the original URL.
function resumePage(page: WorkPage) {
  if (page.paused) return page;
  const [path, query] = page.href.split("?");
  const params = new URLSearchParams(query);
  if (page.id === "orders") {
    if (params.has("orderNumber")) params.set("status", "pending");
    params.delete("orderNumber");
    params.delete("recordId");
    params.delete("previewNumber");
  } else if (page.id === "inventory") {
    if (params.has("inventoryId") && !params.has("status")) params.set("status", "all");
    params.delete("inventoryId");
  } else if (page.entry === "purchase") {
    params.delete("review");
  } else if (page.entry === "sale") {
    params.delete("history");
  } else if (page.entry === "history") {
    params.delete("inventoryId");
  }
  const href = params.size ? `${path}?${params}` : path;
  return page.href === href ? page : { ...page, href };
}

export function visitPage(state: Workspace, target?: WorkTarget): Workspace {
  const { current, pages } = state;
  if (current === target?.id && (!target || pages[0]?.href === target.href)) return state;
  const others = pages.filter(page => page.id !== target?.id).map(page => page.id === current ? resumePage(page) : page);
  if (!target) return { pages: others };
  const existing = pages.find(page => page.id === target.id);
  const position = existing?.position ?? Math.max(-1, ...pages.map(page => page.position)) + 1;
  const active = { ...target, position, mounted: true, dirty: existing?.dirty ?? false };
  return { pages: [active, ...others], current: target.id };
}

export function bindDraft(state: Workspace, target: WorkTarget): Workspace {
  const [editor, ...others] = state.pages;
  if (!state.current?.startsWith("purchase") || !target.id.startsWith("draft:")) return state;
  const saved = { ...editor, ...target, dirty: false };
  return { pages: [saved, ...others.filter(page => page.id !== target.id)], current: target.id };
}

export function scopeInventory(href: string, warehouse: string) {
  const [path, query] = href.split("?");
  const params = new URLSearchParams(query);
  if ((params.get("warehouseId") || "") === warehouse) return href;
  if (warehouse) params.set("warehouseId", warehouse);
  else params.delete("warehouseId");
  params.delete("model");
  params.delete("page");
  return params.size ? `${path}?${params}` : path;
}

export function removePages(state: Workspace, ids: string[]): Workspace {
  const pages = state.pages.filter(page => !ids.includes(page.id));
  return { pages, current: state.current && ids.includes(state.current) ? undefined : state.current };
}

// Select complete labels in recent-use order, then keep their original positions.
export function visiblePages(pages: WorkPage[], capacity: number) {
  return pages.slice(0, Math.max(1, capacity)).sort((a, b) => a.position - b.position);
}
