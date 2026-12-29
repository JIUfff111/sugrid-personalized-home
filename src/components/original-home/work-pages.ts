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

// Fetch titles after the current account is authorised. Session storage holds only addresses.
export function nameWorkbooks(state: Workspace, titles: { id: string; name: string }[]): Workspace {
  if (!titles.length) return state;
  const names = new Map(titles.map(row => ["book:" + row.id, row.name]));
  return { ...state, pages: state.pages.map(page => {
    const title = names.get(page.id);
    return title && title !== page.title ? { ...page, title } : page;
  }) };
}

export function pageAddresses(pages: WorkPage[]) {
  const ordered = pages.toSorted((a, b) => a.position - b.position);
  return { hrefs: ordered.map(page => page.href), recent: pages.map(page => ordered.indexOf(page)) };
}

// Following a document link opens a detail over the user's existing list.
// Closing that detail should reveal the same filters, page and ordering.
export function detailAddress(pages: WorkPage[], list: "inventory" | "orders", id: string) {
  const saved = pages.find(page => page.id === list);
  const fallback = list === "inventory" ? "/inventory?status=all" : "/orders";
  const [path, query] = (saved?.href || fallback).split("?");
  const params = new URLSearchParams(query);
  if (list === "inventory") {
    if (!params.has("status")) params.set("status", saved?.entry === "inventory" ? "current_stock" : "all");
    params.set("inventoryId", id);
  } else {
    params.delete("inbound");
    params.delete("orderNumber");
    params.set("recordId", id);
  }
  return `${path}?${params}`;
}

// Detail and review dialogs belong to a navigation action. Returning via the
// tab resumes the list/editor. Browser Back can still replay the original URL.
function resumePage(page: WorkPage) {
  if (page.paused || page.dirty && ["service", "serviceStock", "rental"].includes(page.entry)) return page;
  const [path, query] = page.href.split("?");
  const params = new URLSearchParams(query);
  if (page.id === "orders") {
    if (params.has("orderNumber")) params.set("status", "pending");
    params.delete("orderNumber");
    params.delete("recordId");
    params.delete("inbound");
    params.delete("previewNumber");
  } else if (page.id === "inventory") {
    if (params.has("inventoryId") && !params.has("status")) params.set("status", "all");
    params.delete("inventoryId");
  } else if (page.entry === "purchase") {
    params.delete("review");
  } else if (page.entry === "sale") {
    params.delete("history");
  } else if (page.entry === "records" || page.entry === "returns") {
    params.delete("recordId");
    if (page.entry === "returns" && !page.dirty) params.delete("inventoryId");
  } else if (page.entry === "rental") {
    params.delete("rentalId");
    params.delete("orderKey");
    params.delete("panel");
  } else if (page.entry === "service" || page.entry === "serviceStock") {
    params.delete("recordId");
    params.delete("panel");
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

// A response may arrive after the operator switched pages, closed the editor,
// or started a different document. Only the initiating address may be updated.
export function applyReceipt(state: Workspace, source: WorkTarget, target: WorkTarget): Workspace {
  if (target.id !== source.id) return state;
  const editor = state.pages.find(page => page.id === source.id && page.href === source.href);
  if (!editor) return state;
  const saved = { ...editor, ...target, dirty: false, paused: false };
  return { ...state, pages: state.pages.map(page => page === editor ? saved : page) };
}

export function bindDraft(state: Workspace, target: WorkTarget, source = state.current): Workspace {
  const editor = state.pages.find(page => page.id === source);
  if (editor?.entry !== "purchase" || !target.id.startsWith("draft:")) return state;
  if (source !== target.id && !source?.startsWith("purchase")) return state;
  if (state.pages.some(page => page !== editor && page.id === target.id)) return removePages(state, [editor.id]);
  const saved = { ...editor, ...target, dirty: false, paused: false };
  return {
    pages: state.pages.map(page => page === editor ? saved : page),
    current: state.current === source ? target.id : state.current,
  };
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
