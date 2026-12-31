import assert from "node:assert/strict";
import test from "node:test";
import Database from "better-sqlite3";
import { initDatabase } from "../scripts/database.cjs";
import { loadApi } from "./auth-loader.mjs";

const load = loadApi();
const {
  blankLine, catalogProduct, draftProblem, initialPurchase, pasteLines, purchaseRequest, reviewHeader,
  rowErrors, savedDraft, validReceipt,
} = load("@/components/business/purchase-entry");
const { purchaseTotal, reviewLines, displayPrice } = load("@/components/business/purchase-model");
const { emptyModelFilters, indexModels, searchModels } = load("@/components/business/purchase-model-search");

const laptop = {
  id: "x1", source: "builtin", productType: "笔记本电脑", brand: "ThinkPad", model: "X1", year: 2024,
  cpuOptions: ["Ultra 7"], ramOptions: ["32 GB"], storageOptions: ["1 TB"], gpuOptions: [], screenOptions: [], colorOptions: [],
};
const phone = {
  ...laptop, id: "m1", source: "manual", productType: "手机", brand: "苹果", model: "iPhone 15", year: null,
  storageOptions: ["128 GB"], colorOptions: ["黑色", "蓝色"],
};
const catalog = {
  warehouses: [{ id: "other", name: "分仓" }, { id: "warehouse_main", name: "总仓", isDefault: true }],
  buyers: [{ id: "buyer", name: "采购员", username: "experience-qa" }],
  suppliers: [{ id: "supplier", name: "供应商" }], models: [laptop, phone],
};
const params = new URLSearchParams({ supplierId: "supplier", manualSkuId: "m1" });
const date = "2026-12-21";

test("purchase picker narrows year, brand and type across the complete catalog, keeping other facet choices available", () => {
  const notebooks = Array.from({ length: 52 }, (_, index) => ({
    ...laptop, year: 2021, model: `E${index}`, id: `e${index}`,
  }));
  const apple = { ...phone, source: "builtin", year: 2021 };
  const index = indexModels([...notebooks, apple, laptop, phone], []);
  const filters = { ...emptyModelFilters, search: "2021" };
  const all = searchModels(index, "内置型号", filters);
  assert.equal(all.matches.length, 53);
  assert.deepEqual(all.brands, ["ThinkPad", "苹果"]);
  assert.deepEqual(all.types, ["笔记本电脑", "手机"]);
  const one = searchModels(index, "内置型号", { ...filters, brand: "苹果" });
  assert.deepEqual(one.matches.map(row => row.model), [apple]);
  assert.deepEqual(one.brands, all.brands);
  assert.deepEqual(one.types, ["手机"]);
  assert.deepEqual(searchModels(index, "内置型号", { ...filters, year: "2024" }).matches, []);
  assert.deepEqual(searchModels(index, "手工 SKU", emptyModelFilters).matches.map(row => row.model), [phone]);
});

test("purchase picker finds model and option terms in any order, without silently picking a configuration", () => {
  const gaming = {
    ...laptop, id: "gaming", brand: "小米", model: "Redmi G", year: 2021,
    cpuOptions: ["R7-5800H", "R5-5600H"], gpuOptions: ["RTX 3050 Ti", "RTX 3060"], screenOptions: ["2.5K"],
  };
  const index = indexModels([gaming, { ...gaming, id: "book", model: "Redmi Book" }, phone], []);
  const search = "３０６０  红米 G 2021 r75800h 2.5K 32GB 1TB";
  const { matches } = searchModels(index, "内置型号", { ...emptyModelFilters, search });
  assert.equal(matches.length, 1);
  assert.equal(matches[0].model, gaming);
  assert.match(matches[0].hint, /RTX 3060/);
  assert.equal(catalogProduct(gaming).attributes.显卡, undefined);
  assert.equal(searchModels(index, "内置型号", { ...emptyModelFilters, search: `${search} 4090` }).matches.length, 0);
  assert.equal(searchModels(index, "手工 SKU", { ...emptyModelFilters, search: "iphone15 蓝色" }).matches.length, 1);
});

test("the current order promotes a model only once by source and id, with exact model names ranked first", () => {
  const max = { ...phone, source: "builtin", id: "max", model: "iPhone 15 Pro Max" };
  const pro = { ...max, id: phone.id, model: "iPhone 15 Pro" };
  const index = indexModels([pro, max, phone], [catalogProduct(max), catalogProduct(max), catalogProduct(phone)]);
  const all = searchModels(index, "内置型号", emptyModelFilters);
  assert.deepEqual(all.matches.map(row => [row.model.id, row.used]), [["max", true], [phone.id, false]]);
  assert.equal(searchModels(index, "内置型号", { ...emptyModelFilters, search: "iPhone15 Pro" }).matches[0].model, pro);
});

test("purchase defaults, manual SKU and header validation use active IDs and reject an unfinished scan", () => {
  const { header, rows } = initialPurchase(catalog, params, "buyer", date);
  assert.deepEqual(header, { supplier: "supplier", external: "", warehouse: "warehouse_main", date, buyer: "buyer", note: "" });
  assert.deepEqual(reviewHeader(header, catalog, ""), []);
  assert.equal(reviewHeader(header, catalog, "X1001")[0].label, "连续扫描 SN");
  const obsolete = initialPurchase(catalog, new URLSearchParams("warehouseId=disabled"), "buyer", date);
  assert.equal(obsolete.header.warehouse, "disabled");
  assert.deepEqual(reviewHeader(obsolete.header, catalog, "").map(issue => issue.label), ["供应商", "入库仓库"]);
  assert.equal(rows[0].catalogId, phone.id);
  assert.equal(rows[0].attributes.容量, "128 GB");
  assert.match(reviewLines(rows, "draft")[0].model, /颜色/);
  rows[0].attributes.颜色 = "蓝色";
  assert.deepEqual(reviewLines(rows, "draft"), [{}]);
  assert.deepEqual(Object.keys(reviewLines(rows)[0]), ["sn", "price"]);
  const { items } = JSON.parse(purchaseRequest({ header, rows }, "draft", "new-draft").body);
  assert.equal(items[0].manualSkuId, "m1");
  assert.equal(items[0].skuId, undefined);
  assert.equal(items[0].purchasePrice, 0);
  assert.equal(items[0].itemNumber, "");
  const tablet = { ...rows[0], type: "平板电脑", attributes: { 处理器: "M3", 容量: "128 GB" } };
  assert.match(reviewLines([tablet], "draft")[0].model, /内存/);
  const gpu = { ...rows[0], type: "显卡", attributes: { "显卡型号（GPU）": "RTX" }, sn: "GPU1" };
  assert.deepEqual(reviewLines([gpu]), [{}]);
});

function batch() {
  const lines = Array.from({ length: 26 }, (_, i) => `SN${i + 1}\tSC-${i + 1}\t${i < 20 ? "" : "3800"}`);
  return pasteLines(lines.join("\r\n"), catalogProduct(laptop), "3200", "设备备注")
    .map((row, i) => ({ ...row, id: i + 40, skuNote: "规格备注" }));
}

test("batch prices, duplicate checks and server errors stay attached to the edited rows", () => {
  const rows = batch();
  assert.deepEqual(pasteLines("SN1\r\n\r\nSN3\r\n", catalogProduct(laptop), "3200", "").map(row => row.sn), ["SN1", "", "SN3"]);
  assert.equal(purchaseTotal(rows), "86,800.00");
  rows[25].price = "3600";
  assert.equal(purchaseTotal(rows), "86,600.00");
  rows[18].sn = " sn7 ";
  rows[25].sn = "";
  const problems = reviewLines(rows);
  assert.match(problems[6].sn, /19/);
  assert.match(problems[18].sn, /7/);
  assert.match(problems[25].sn, /缺少/);
  assert.equal(reviewLines(rows, "draft")[25].sn, undefined);
  const conflicts = rowErrors(rows, { kind: "sn_conflicts", conflicts: [
    { itemIndex: 23, reasons: [{ message: "库存档案已使用此 SN" }] },
    { itemIndex: 25, reasons: [{ message: "采购草稿 CG-009 已使用此 SN" }] },
  ] }, "冲突");
  assert.deepEqual(conflicts.map(row => row.id), [63, 65]);
  assert.match(conflicts[1].message, /CG-009/);
  assert.deepEqual(rowErrors(rows, { itemIndex: 18, field: "itemNumber" }, "编号冲突"), [{ id: 58, field: "code", message: "编号冲突" }]);
  rows.splice(6, 1);
  assert.equal(reviewLines(rows)[17].sn, undefined);
  assert.equal(rows.findIndex(row => row.id === conflicts[0].id), 22);
});

test("legacy draft unit prices keep their precision until edited and never transfer to a new line", () => {
  const edit = initialPurchase(catalog, params, "buyer", date);
  edit.order = { id: "older", purchaseNo: "CG-012", revision: 7 };
  edit.rows = batch().slice(0, 2).map((row, index) => ({ ...row, itemId: `line-${index}`, price: "21.125", originalPrice: 21.125 }));
  assert.deepEqual(reviewLines(edit.rows), [{}, {}]);
  assert.equal(displayPrice(edit.rows[0]), "21.125");
  assert.equal(purchaseTotal(edit.rows), "42.25");
  assert.equal(blankLine(99, edit.rows[0]).price, "");
  assert.equal(JSON.parse(purchaseRequest(edit, "inbound", "resume").body).items[0].purchasePrice, 21.125);
  edit.rows[0].price = "21.126";
  assert.match(reviewLines(edit.rows)[0].price, /两位/);
  edit.rows[0].price = "18.52";
  const next = savedDraft(edit, { ...edit.order, revision: 8, itemIds: ["line-0", "line-1"], inventoryIds: [] });
  next.rows[0].price = "21.125";
  assert.match(reviewLines(next.rows)[0].price, /两位/);
});

test("a real form payload round-trips a draft, then retries the identical intake against an isolated database", t => {
  const db = new Database(":memory:");
  t.after(() => db.close());
  initDatabase(db);
  db.exec(`
    INSERT INTO users(id, username, realName, password, role, status) VALUES ('buyer','experience-qa','采购员','','admin','active');
    INSERT INTO suppliers(id,supplierName,status) VALUES ('supplier','供应商','active');
    INSERT INTO skus(id,productType,brand,model,year) VALUES ('x1','笔记本电脑','ThinkPad','X1',2024);
  `);
  const backend = loadApi({ "@/lib/db": { __esModule: true, default: db } });
  const { writePurchase } = backend("@/modules/purchases/write");
  const { purchaseDetail } = backend("@/modules/purchases/read");
  const submit = request => writePurchase(request.method, JSON.parse(request.body), "buyer");
  const edit = initialPurchase(catalog, params, "buyer", date);
  edit.rows = batch();
  edit.rows[25].sn = "";
  const create = purchaseRequest(edit, "draft", "op-create");
  const receipt = submit(create);
  assert.equal(validReceipt(receipt, "draft", edit), true);
  assert.deepEqual(submit(create), receipt);
  const bound = savedDraft(edit, receipt);
  assert.equal(blankLine(75, bound.rows[0]).itemId, undefined);
  const detail = purchaseDetail(receipt.id);
  assert.equal(draftProblem(detail, receipt.id), undefined);
  assert.ok(draftProblem({ ...detail, revision: undefined }, receipt.id));
  assert.ok(draftProblem({ ...detail, items: [] }, receipt.id));
  assert.ok(draftProblem(detail, "another"));
  const restored = initialPurchase(catalog, params, "buyer", date, { ...detail, purchasedBy: "EXPERIENCE-QA" });
  assert.deepEqual(restored.order, bound.order);
  assert.equal(restored.header.buyer, "buyer");
  assert.equal(restored.rows[25].sn, "");
  assert.equal(restored.rows[0].note, "设备备注");
  assert.equal(restored.rows[0].skuNote, "规格备注");
  restored.rows[25].sn = "SN26";
  const request = purchaseRequest(restored, "inbound", "op-receive");
  assert.equal(request.method, "PATCH");
  const payload = JSON.parse(request.body);
  assert.equal(payload.expectedRevision, receipt.revision);
  assert.equal(payload.id, receipt.id);
  assert.deepEqual(payload.items.map(item => item.id), receipt.itemIds);
  const received = submit(request);
  assert.equal(validReceipt(received, "inbound", restored), true);
  assert.equal(validReceipt({ ...received, inventoryIds: received.inventoryIds.slice(1) }, "inbound", restored), false);
  assert.equal(validReceipt({ ...received, itemIds: received.itemIds.toReversed() }, "inbound", restored), false);
  assert.equal(validReceipt({ ...received, id: "unrelated" }, "inbound", restored), false);
  assert.deepEqual(submit(request), received);
  assert.match(draftProblem(purchaseDetail(receipt.id), receipt.id), /已入库/);
  assert.equal(db.prepare("SELECT COUNT(*) FROM inventory").pluck().get(), 26);
  assert.equal(db.prepare("SELECT COUNT(*) FROM inventory_movements").pluck().get(), 26);
});
