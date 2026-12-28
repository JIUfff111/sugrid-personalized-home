export class PurchaseQueryError extends Error {}

const sorting = new Map([
  ["createdAt", "po.createdAt"], ["purchaseDate", "po.purchaseDate"],
  ["totalAmount", "po.totalAmount"], ["totalQuantity", "po.totalQuantity"],
]);

function date(value: string) {
  if (!value) return "";
  const day = new Date(`${value}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== value) {
    throw new PurchaseQueryError("请输入有效的采购日期");
  }
  return value;
}

function amount(value: string) {
  if (!value) return null;
  if (!Number.isFinite(Number(value)) || Number(value) < 0) throw new PurchaseQueryError("请输入非负的采购金额");
  return Number(value);
}

function pageNumber(value: string, fallback: number) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 1 ? number : fallback;
}

export function purchaseQuery(params: URLSearchParams) {
  const param = (name: string) => params.get(name)?.trim() || "";
  const column = sorting.get(param("sortBy") || "createdAt");
  const direction = param("sortDir") || "desc";
  if (!column || (direction !== "asc" && direction !== "desc")) throw new PurchaseQueryError("采购单排序参数无效");
  const status = param("isInbounded");
  if (status && status !== "0" && status !== "1") throw new PurchaseQueryError("采购单状态无效");
  const dateFrom = date(param("purchaseDateFrom"));
  const dateTo = date(param("purchaseDateTo"));
  if (dateFrom && dateTo && dateFrom > dateTo) throw new PurchaseQueryError("采购日期起始日不能晚于结束日");
  const min = amount(param("amountMin"));
  const max = amount(param("amountMax"));
  if (min !== null && max !== null && min > max) throw new PurchaseQueryError("最低金额不能高于最高金额");
  return {
    orderBy: `${column} ${direction}, po.createdAt DESC, po.id DESC`,
    page: pageNumber(param("page"), 1), pageSize: Math.min(100, pageNumber(param("pageSize"), 20)),
    values: {
      search: param("search"), status: status ? Number(status) : null, supplier: param("supplierId"),
      dateFrom, dateTo, min, max,
    },
  };
}
