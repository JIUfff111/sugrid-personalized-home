import { destinations } from "./position";

export class InventoryQueryError extends Error {}

const operations = new Map([
  ["sales", "sales"], ["sale", "sales"], ["rentals", "rentals"], ["rental", "rentals"],
  ["transfer", "transfers"], ["transfers", "transfers"], ["supplier-return", "supplierReturns"],
  ["supplierReturns", "supplierReturns"], ["paused", "paused"],
]);
const contains = {
  productType: "type", cpu: "cpu", ram: "ram", gpu: "gpu", storage: "storage", screen: "screen",
  color: "color", snContains: "sn", itemNumberContains: "code",
};
const specifications = ["type", "brand", "model", "year", "cpu", "ram", "gpu", "storage", "screen", "color",
  "supplier", "purchaseNo", "saleOrderNo", "remarks", "skuNote"];

function pageNumber(input: string | null, fallback: number) {
  const value = Number(input);
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

function orderBy(order: string | null, canViewAmount: boolean) {
  if (order === "date-asc") return "firstDate, id";
  if (order === "date-desc") return "firstDate DESC, id";
  if (canViewAmount && order === "cost-asc") return "cost, id";
  if (canViewAmount && order === "cost-desc") return "cost DESC, id";
  return "CASE status WHEN 'in_stock' THEN 0 WHEN 'returning' THEN 1 ELSE 2 END, createdAt DESC, id";
}

export function inventoryQuery(params: URLSearchParams, canViewAmount: boolean) {
  const conditions: string[] = [];
  const values: string[] = [];
  function add(sql: string, ...args: string[]) {
    conditions.push(sql);
    values.push(...args);
  }
  function read(name: string, limit = 200) {
    const value = params.get(name)?.trim() || "";
    if (value.length > limit) throw new InventoryQueryError(`查询条件不能超过 ${limit} 个字符`);
    return value;
  }
  function list(name: string, max: number, length: number) {
    const tokens = params.getAll(name).map(field => field.trim()).filter(Boolean);
    if (tokens.length > max || tokens.some(token => token.length > length)) {
      throw new InventoryQueryError(`每次最多 ${max} 条，每条不超过 ${length} 个字符`);
    }
    return [...new Set(tokens)];
  }
  function match(term: string, fields: string[]) {
    if (!term) return;
    // The field names come from fixed server lists. Treat %, _ and ! as literal input.
    const clauses = fields.map(field => `instr(lower(${field}), lower(?)) > 0`);
    add(`(${clauses.join(" OR ")})`, ...fields.map(() => term));
  }

  const serials = [...new Set(list("sn", 100, 200).map(value => value.toLowerCase()))];
  const id = read("inventoryId", 120);
  const ids = list("ids", 5000, 120);
  if (params.has("ids") && !ids.length) throw new InventoryQueryError("请选择要核对的设备");
  if (id) add("id = ?", id);
  if (ids.length) add(`id IN (${ids.map(() => "?")})`, ...ids);
  const status = read("status") || (id || ids.length || serials.length ? "all" : "current_stock");
  if (status !== "all") {
    if (!Object.hasOwn(destinations, status)) throw new InventoryQueryError("设备去向无效");
    add("place = ?", status);
  }
  const custom = list("customStatusId", 500, 120);
  if (custom.length) add(`customStatusId IN (${custom.map(() => "?")})`, ...custom);
  const business = read("business");
  if (business) {
    const operation = operations.get(business);
    if (!operation) throw new InventoryQueryError("业务资格无效");
    add(operation === "paused" ? "paused = 1" : `unlocked = 1 AND ${operation} = 1`);
  }

  const search = read("search");
  if (serials.length) {
    const slots = serials.map(() => "?");
    add(`(lower(sn) IN (${slots}) OR lower(code) IN (${slots}))`, ...serials, ...serials);
  } else {
    const fields = params.get("searchMode") === "machine" ? ["sn", "code"] : ["sn", "code", ...specifications];
    match(search, fields);
  }
  for (const term of read("configSearch").split(/\s+/)) match(term, specifications);
  for (const [name, column] of Object.entries(contains)) match(read(name), [column]);
  match(read("remarks"), ["remarks", "skuNote"]);
  for (const key of ["brand", "model", "touchScreen"]) {
    const value = read(key);
    if (key === "touchScreen" && value && !["0", "1"].includes(value)) throw new InventoryQueryError("触屏条件无效");
    if (value) add(`${key} = ?`, value);
  }
  const from = read("inboundFrom"), to = read("inboundTo");
  for (const day of [from, to]) {
    if (!day) continue;
    const date = new Date(`${day}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) {
      throw new InventoryQueryError("首次入库日期无效");
    }
  }
  if (from && to && from > to) throw new InventoryQueryError("入库起始日期不能晚于结束日期");
  if (from) add("firstDate >= ?", from);
  if (to) add("firstDate <= ?", to);
  return {
    clause: conditions.length ? `WHERE ${conditions.join(" AND ")}` : "",
    values,
    order: orderBy(params.get("order"), canViewAmount),
    page: pageNumber(params.get("page"), 1),
    pageSize: Math.min(100, pageNumber(params.get("pageSize"), 20)),
  };
}
