import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { initDatabase } from "../scripts/database.cjs";
import { loadApi } from "./auth-loader.mjs";

export const statusPath = "inventory/status-records/batch";
export const definitionsPath = "inventory/status-definitions";
export const paused = { sales: false, rentals: false, transfers: false, supplierReturns: false };

export function fixture(t) {
  const db = new Database(":memory:");
  t.after(() => {
    assert.deepEqual(db.pragma("foreign_key_check"), []);
    assert.equal(db.pragma("integrity_check", { simple: true }), "ok");
    db.close();
  });
  db.pragma("foreign_keys=ON");
  initDatabase(db);
  db.exec(`
    INSERT INTO users(id,username,password,role,canViewInventory,canEditInventory) VALUES
      ('admin','experience-qa','','admin',1,1),('second','second','','admin',1,0),('blind','blind','','admin',0,0),
      ('manager','manager','','warehouse_manager',1,1),('viewer','viewer','','viewer',1,0);
    INSERT INTO warehouses(id,code,name,warehouseName,status) VALUES ('east','E','东仓','东仓','active'),
      ('west','W','西仓','西仓','active'),('closed','X','停用仓','停用仓','inactive');
    INSERT INTO user_warehouses(userId,warehouseId) VALUES ('manager','east');
    INSERT INTO suppliers(id,supplierName) VALUES ('vendor','供应商');
    INSERT INTO purchase_orders(id,purchaseNo,supplierOrderNo,supplierId,supplierName,purchaseDate,purchasedBy,createdBy,isInbounded)
      VALUES ('po','CG-1','ext','vendor','供应商','2026-12-01','admin','admin',1);
    INSERT INTO inventory_status_definitions(id,name,color,allowStockOperations,isActive,createdAt,updatedAt)
      VALUES ('loan','外借测试','#556677',0,1,'2026-12-01','2026-12-01');
  `);
  const insert = db.prepare(`INSERT INTO purchase_items(id,purchaseOrderId,productType,brand,model,cpu,ram,storage,screen,sn,itemNumber,purchasePrice)
    VALUES (?,'po','笔记本电脑','联想','X1','i5','16GB','512GB','14',?,?,3200)`);
  const stock = db.prepare(`INSERT INTO inventory(id,purchaseOrderId,purchaseItemId,warehouseId,sn,itemNumber,productType,brand,model,cpu,ram,
    storage,screen,purchasePrice,supplierId,supplierName,status,inboundDate,touchScreen)
    SELECT id,purchaseOrderId,id,?,sn,itemNumber,productType,brand,model,cpu,ram,storage,screen,purchasePrice,'vendor','供应商',?,
      '2026-12-01',0 FROM purchase_items WHERE id=?`);
  for (const id of ["a", "b", "c", "reserved", "service", "sold", "closed"]) {
    insert.run(id, `SN-${id}`, `SC-${id}`);
    const warehouse = id === "closed" ? "closed" : id === "c" ? "warehouse_main" : "east";
    const status = id === "service" ? "after_sale" : id === "sold" ? "sold" : "in_stock";
    stock.run(warehouse, status, id);
  }
  db.exec(`INSERT INTO after_sale_records(id,afterSaleNo,inventoryId,sn,customerName,customerPhone,issueType,resolutionType,createdBy,reservedReplacementId)
      VALUES ('case','SH-0321','service','SN-service','客户','','故障','exchange','admin','reserved');
    INSERT INTO after_sale_stock(id,afterSaleId,inventoryId,stockStatus) VALUES ('store','case','service','stored')`);

  const load = loadApi({
    "@/lib/db": { __esModule: true, default: db },
    "next/headers": { cookies: async () => ({ get: () => ({ value: "fixture" }) }) },
    "@/modules/auth/sessions": { sessionUser: () => actor && publicUser(actor) },
  });
  const { publicUser } = load("@/modules/auth/accounts");
  let actor;
  async function request(route, method = "GET", body, expected = 200, user = "admin") {
    actor = user;
    const api = load(`@/app/api/${route.split("?")[0]}/route`);
    const result = await api[method](new Request(`http://localhost/api/${route}`, { method, body: JSON.stringify(body) }));
    if (result.headers.get("Content-Type")?.startsWith("text/csv")) {
      assert.equal(result.status, expected);
      assert.equal(result.headers.get("cache-control"), "no-store");
      assert.match(result.headers.get("content-disposition"), /attachment.*csv/);
      return result.text();
    }
    const response = await result.json();
    assert.equal(result.status, expected, `${method} ${route} ${JSON.stringify(response)}`);
    assert.equal(result.headers.get("cache-control"), "no-store");
    assert.equal(result.ok, response.success);
    return response.data ?? response.error;
  }
  const status = (body, expected, user) => request(statusPath, "POST", body, expected, user);
  const preview = (inventoryIds, operation = "apply", user) => status({ action: "preview", operation, inventoryIds }, 200, user);
  return { db, request, status, preview };
}

export function apply(preview, operationId, changes = {}) {
  const { eligible, definitions } = preview;
  return {
    action: "apply", operationId, inventoryIds: eligible.map(row => row.id),
    revisions: Object.fromEntries(eligible.map(row => [row.id, row.revision])),
    expectedRecordIds: Object.fromEntries(eligible.map(row => [row.id, row.currentStatusRecordId])),
    targetType: "custom", locationType: "warehouse", businessCapabilities: paused,
    definitionId: definitions[0].id, expectedDefinition: definitions[0], ...changes,
  };
}

export function undo(receipt, operationId) {
  const { inventoryIds, revisions, expectedRecordIds, movementIds } = receipt;
  return { inventoryIds, revisions, expectedRecordIds, movementIds, action: "undo", operationId, resultNote: "登记错误" };
}
