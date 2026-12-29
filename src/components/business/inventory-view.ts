import type { Device } from "../original-home/inventory-totals";

export const places = {
  all: "全部档案", current_stock: "在库", renting: "出租中", sold: "已售", external: "外部保管",
  in_transit: "调拨在途", after_sale: "售后暂存", returning: "退供中", returned: "已退供", unverified: "待核实",
};
export type Place = keyof typeof places;
export const placeKeys = Object.keys(places) as Place[];
export const businessLabels: Record<string, string> = {
  sales: "可销售", rentals: "可出租", transfers: "可调拨", supplierReturns: "可退供", paused: "暂停业务",
};

export function inventoryCapability(item: { reservation: string; reservationType?: string; business: string[] }) {
  if (item.reservation) return item.reservationType === "transfer" ? "调拨占用" : "换货预留";
  if (item.business.includes("paused")) return "全部暂停";
  return item.business.map(key => businessLabels[key]).join("、") || "暂不可办";
}
export const conditions = {
  warehouseId: "仓库", productType: "产品类型", brand: "品牌", model: "型号", inboundFrom: "首次入库起", inboundTo: "首次入库止",
  cpu: "处理器", ram: "内存", storage: "硬盘或容量", gpu: "显卡", screen: "屏幕", color: "颜色", touchScreen: "触屏",
  snContains: "SN 包含", itemNumberContains: "编号包含", remarks: "备注",
};
export type Field = keyof typeof conditions;
export const fields = Object.keys(conditions) as Field[];
export type InventoryChange = Partial<Record<Field | "search" | "business" | "configSearch" | "dimension" | "metric" | "group" | "page" | "pageSize" | "order" | "movementType" | "actor" | "actorId" | "machineId" | "reportPage" | "dateFrom" | "dateTo", string>> & {
  customStatusId?: string[]; sn?: string[];
};

export function scanLines(text: string) {
  return text.toUpperCase().split(/[\t\n\r,，;；、]+/).map(value => value.trim()).filter(Boolean);
}

export function scanTokens(text: string) {
  return Array.from(new Set(scanLines(text)));
}

type LookupItem = Pick<Device, "sn" | "code" | "warehouse"> & { warehouseId?: string };

function serialIndex(records: LookupItem[], warehouse: string) {
  const index = new Map<string, string>();
  for (const item of records) {
    if (warehouse && (item.warehouseId ?? item.warehouse) !== warehouse) continue;
    const sn = item.sn.toUpperCase();
    if (item.code) index.set(item.code.toUpperCase(), sn);
    index.set(sn, sn);
  }
  return index;
}

// Older links can identify the same device by either code or SN. Keep prior queries across warehouse changes.
export function mergeSerials(records: LookupItem[], previous: string[], added: string[]) {
  const index = serialIndex(records, "");
  const merged = new Set(previous.map(token => index.get(token) ?? token));
  for (const sn of added) merged.add(sn);
  return [...merged];
}

export function lookupBatch(records: LookupItem[], text: string, warehouse: string) {
  const lines = scanLines(text);
  const tokens = new Set(lines);
  const matches = new Set<string>();
  const missing: string[] = [];
  if (lines.length <= 100) {
    const index = serialIndex(records, warehouse);
    for (const token of tokens) {
      const sn = index.get(token);
      if (sn) matches.add(sn);
      else missing.push(token);
    }
  }
  return { count: lines.length, serials: [...matches], missing, duplicates: lines.length - tokens.size };
}

export function inventoryScope(params: URLSearchParams, all = false) {
  const serials = scanTokens(params.getAll("sn").join("\n"));
  const active = Object.fromEntries(fields.map(key => [key, params.get(key) || ""])) as Record<Field, string>;
  if (active.productType === "笔记本" || active.productType === "平板") active.productType += "电脑";
  const legacy = params.get("destination");
  const status = placeKeys.find(key => legacy ? places[key] === legacy : key === params.get("status"))
    ?? (all || serials.length || params.has("inventoryId") ? "all" : "current_stock");
  return { status, active, serials, custom: Array.from(new Set(params.getAll("customStatusId"))), business: params.get("business"), search: serials.length ? "" : params.get("search") || "",
    config: params.get("configSearch") || "" };
}
export type InventoryScope = ReturnType<typeof inventoryScope>;

// Only list filters participate in a query. A detail link must leave the underlying list intact.
export function inventoryParams(scope: InventoryScope, pagination?: URLSearchParams) {
  const query = new URLSearchParams({ status: scope.status });
  for (const field of fields) if (scope.active[field]) query.set(field, scope.active[field]);
  for (const sn of scope.serials) query.append("sn", sn);
  for (const id of scope.custom) query.append("customStatusId", id);
  if (scope.search) {
    query.set("searchMode", "machine");
    query.set("search", scope.search);
  }
  if (scope.config) query.set("configSearch", scope.config);
  if (scope.business) query.set("business", scope.business);
  for (const name of ["order", "pageSize", "page"]) {
    const value = pagination?.get(name);
    if (value) query.set(name, value);
  }
  return query;
}

export function inventoryRequest(scope: InventoryScope, pagination?: URLSearchParams) {
  return `/api/inventory?${inventoryParams(scope, pagination)}`;
}

export function reportParams(scope: InventoryScope, params: URLSearchParams) {
  const query = inventoryParams(scope);
  const order = params.get("order");
  if (order) query.set("order", order);
  return query;
}

export function batchRequest(text: string, warehouseId: string) {
  const lines = scanLines(text);
  if (!lines.length || lines.length > 100) return null;
  const query = new URLSearchParams({ status: "all", pageSize: "100" });
  if (warehouseId) query.set("warehouseId", warehouseId);
  for (const value of new Set(lines)) query.append("sn", value);
  return `/api/inventory?${query}`;
}

export function changeSelection(selected: string[], ids: string[], include: boolean) {
  if (include) return [...new Set([...selected, ...ids])];
  const removed = new Set(ids);
  return selected.filter(id => !removed.has(id));
}

export function hasInventoryFilters(scope: InventoryScope) {
  return !!(scope.search || scope.config || scope.business || scope.custom.length || scope.serials.length
    || fields.some(key => scope.active[key]));
}

const normalize = (term: string) => term.trim().toLowerCase().replace(/\s+/g, "");

export function matchDevices(records: Device[], scope: InventoryScope) {
  const { status, active, search, serials, custom, config, business } = scope;
  const terms = config.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const exact = new Set(serials);
  return records.filter(item => {
    if (status !== "all" && places[status] !== item.destination) return false;
    if (custom.length && !custom.includes(item.customStatusId)) return false;
    if (business && !item.business.includes(business)) return false;
    if (active.warehouseId && active.warehouseId !== item.warehouse) return false;
    if (active.brand && active.brand !== item.brand || active.model && active.model !== item.model) return false;
    if (active.inboundFrom && item.inbound.date < active.inboundFrom || active.inboundTo && item.inbound.date > active.inboundTo) return false;
    if (exact.size && !exact.has(item.code.toUpperCase()) && !exact.has(item.sn.toUpperCase())) return false;
    if (search && ![item.sn, item.code].some(value => normalize(value).includes(normalize(search)))) return false;
    if (active.snContains && !normalize(item.sn).includes(normalize(active.snContains))) return false;
    if (active.itemNumberContains && !normalize(item.code).includes(normalize(active.itemNumberContains))) return false;
    const attributes = ["productType", "cpu", "ram", "storage", "gpu", "screen", "color", "touchScreen", "remarks"] as const;
    for (const key of attributes) {
      const value = key === "productType" ? item.type : item[key];
      if (active[key] && !normalize(value).includes(normalize(active[key]))) return false;
    }
    const description = [item.type, item.brand, item.model, item.spec, item.year, item.cpu, item.ram, item.storage, item.gpu,
      item.screen, item.color, item.inbound.supplier, item.inbound.purchaseNo, item.from, item.remarks, item.skuNote || ""].map(normalize);
    return terms.every(term => description.some(value => value.includes(term)));
  });
}

// The list, report and machine detail all share a single URL scope, including repeated SN and custom status fields.
export function inventoryHref(params: URLSearchParams, options: { status?: Place; inventoryId?: string; analysis?: boolean; history?: boolean } = {}) {
  const next = new URLSearchParams(params);
  for (const key of ["inventoryId", "dimension", "metric", "group", "reportPage", "tab", "view"]) next.delete(key);
  if (options.status) {
    next.set("status", options.status);
    next.delete("destination");
    next.delete("page");
  }
  if (options.inventoryId) next.set("inventoryId", options.inventoryId);
  if (options.history) next.set("tab", "history");
  return `${options.analysis ? "/inventory/analysis" : "/inventory"}?${next}`;
}
