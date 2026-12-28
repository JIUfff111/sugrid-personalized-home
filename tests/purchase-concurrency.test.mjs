import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import Database from "better-sqlite3";
import { initDatabase } from "../scripts/database.cjs";
import { loadApi } from "./auth-loader.mjs";

async function client(filename) {
  const db = new Database(filename, {
    fileMustExist: true, timeout: 5000,
    verbose(sql) {
      if (sql === "BEGIN IMMEDIATE") process.send("writing");
    },
  });
  try {
    db.pragma("foreign_keys = ON");
    let user;
    const load = loadApi({
      "@/lib/db": { __esModule: true, default: db },
      "next/headers": { cookies: async () => ({ get: () => ({ value: "fixture" }) }) },
      "@/modules/auth/sessions": { sessionUser: () => user },
    });
    const route = load("@/app/api/purchase-orders/route");
    process.send("ready");
    const [{ actor, method, body, dropResponse }] = await once(process, "message");
    user = { id: actor, role: "admin", status: "active" };
    const response = await route[method](new Request("http://localhost/api/purchase-orders", {
      method, body: JSON.stringify(body),
    }));
    if (dropResponse) {
      assert.equal(response.status, 201);
      return;
    }
    process.send({ status: response.status, ...await response.json() });
  } finally {
    db.close();
    process.disconnect();
  }
}

// Hold the SQLite writer lock until all the independent processes have traced
// BEGIN IMMEDIATE. A slow module load cannot turn this into two sequential calls.
async function submit(db, requests) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const workers = requests.map(() => fork(import.meta.filename, ["--purchase-client", db.name], {
    env, execArgv: [], timeout: 30000,
  }));
  const ready = new Set();
  const writers = new Set();
  const results = new Array(requests.length);
  try {
    db.exec("BEGIN IMMEDIATE");
    const exits = workers.map((worker, index) => {
      worker.on("message", message => {
        if (message === "ready") {
          ready.add(worker);
          if (ready.size === workers.length) workers.forEach((child, i) => child.send(requests[i]));
        } else if (message === "writing") {
          writers.add(worker);
          if (writers.size === workers.length && db.inTransaction) db.exec("ROLLBACK");
        } else {
          results[index] = message;
        }
      });
      return once(worker, "close");
    });
    const completed = await Promise.allSettled(exits);
    for (const exit of completed) {
      if (exit.status === "rejected") throw exit.reason;
      assert.deepEqual(exit.value, [0, null], "purchase API worker failed or timed out");
    }
    assert.equal(writers.size, requests.length);
    return results;
  } finally {
    if (db.inTransaction) db.exec("ROLLBACK");
  }
}

function fixture(t) {
  const directory = mkdtempSync(path.join(tmpdir(), "sugrid-purchase-"));
  const filename = path.join(directory, "orders-qa.db");
  const db = new Database(filename);
  t.after(() => {
    db.close();
    unlinkSync(filename);
    rmdirSync(directory);
  });
  db.pragma("foreign_keys = ON");
  db.pragma("journal_mode = WAL");
  initDatabase(db);
  db.exec(`
    INSERT INTO users(id,username,password,role) VALUES ('a','experience-qa','','admin'),('b','second-admin','','admin');
    INSERT INTO suppliers(id,supplierName) VALUES ('vendor','测试供应商');
    INSERT INTO purchase_orders(id,purchaseNo,supplierOrderNo,supplierId,supplierName,purchaseDate,purchasedBy,
      totalAmount,totalQuantity,createdBy) VALUES ('draft','CG-001','','vendor','测试供应商','2026-12-21','a',3000,1,'a');
    INSERT INTO purchase_items(id,purchaseOrderId,productType,brand,model,cpu,ram,storage,screen,sn,purchasePrice)
      VALUES ('original','draft','笔记本电脑','ThinkPad','X1','i5','16GB','512GB','14','SN1',3000);
  `);
  return db;
}

const header = { warehouseId: "warehouse_main", supplierId: "vendor", purchasedBy: "a", purchaseDate: "2026-12-21" };
const machine = { productType: "笔记本电脑", brand: "ThinkPad", model: "X1", cpu: "i5", ram: "16GB", storage: "512GB" };

if (process.argv[2] === "--purchase-client" && process.send) {
  await client(process.argv[3]);
} else {
  test("independent SQLite writers serialize competing draft edits, concurrent intake and a lost POST response", async t => {
    const db = fixture(t);
    const edits = ["a", "b"].map((actor, index) => ({
      actor, method: "PATCH",
      body: { ...header, operationId: `save-${actor}`, id: "draft", action: "draft", expectedRevision: 1,
        items: [{ ...machine, id: "original", sn: "SN1", purchasePrice: 3200 + index * 100 }] },
    }));
    const saved = await submit(db, edits);
    assert.deepEqual(saved.map(row => row.status).sort(), [200, 409]);
    assert.equal(saved.find(row => row.status === 409).error.details.kind, "revision_conflict");
    const winner = edits[saved.findIndex(row => row.status === 200)];
    const amount = winner.body.items[0].purchasePrice;
    assert.deepEqual(db.prepare(`SELECT o.revision, o.totalAmount, i.purchasePrice FROM purchase_orders o
      JOIN purchase_items i ON o.id=i.purchaseOrderId WHERE i.id='original'`).get(),
    { revision: 2, totalAmount: amount, purchasePrice: amount });
    assert.deepEqual(db.prepare("SELECT operationId FROM operation_receipts").pluck().all(), [winner.body.operationId]);

    const inbound = { ...winner, body: { ...winner.body, expectedRevision: 2, action: "inbound", operationId: "receive" } };
    const [first, retry] = await submit(db, [inbound, inbound]);
    assert.equal(first.status, 200);
    assert.equal(retry.status, 200);
    assert.deepEqual(first.data, retry.data);
    assert.equal(first.data.revision, 3);
    assert.deepEqual(first.data.itemIds, ["original"]);
    assert.equal(first.data.inventoryIds.length, 1);
    assert.deepEqual(db.prepare("SELECT id FROM inventory").pluck().all(), first.data.inventoryIds);
    assert.deepEqual(db.prepare("SELECT inventoryId FROM inventory_movements").pluck().all(), first.data.inventoryIds);

    const intake = { actor: "a", method: "POST", body: { ...header, operationId: "lost", status: "completed",
      items: [{ ...machine, sn: "SN2", purchasePrice: 3800 }] } };
    const [lost] = await submit(db, [{ ...intake, dropResponse: true }]);
    assert.equal(lost, undefined);
    const receipt = JSON.parse(db.prepare("SELECT result FROM operation_receipts WHERE operationId='lost'").pluck().get());
    const [replayed] = await submit(db, [intake]);
    assert.equal(replayed.status, 201);
    assert.deepEqual(replayed.data, receipt);
    assert.deepEqual(db.prepare(`SELECT o.id, o.purchaseNo, i.id AS inventoryId, i.purchaseItemId AS itemId
      FROM inventory i JOIN purchase_orders o ON o.id=i.purchaseOrderId WHERE i.sn='SN2'`).get(),
    { id: receipt.id, purchaseNo: receipt.purchaseNo, inventoryId: receipt.inventoryIds[0], itemId: receipt.itemIds[0] });
    assert.equal(db.prepare("SELECT COUNT(DISTINCT purchaseNo) FROM purchase_orders").pluck().get(), 2);
    assert.equal(db.prepare("SELECT COUNT(*) FROM operation_receipts").pluck().get(), 3);
    assert.equal(db.prepare("SELECT COUNT(*) FROM inventory").pluck().get(), 2);
    assert.equal(db.prepare("SELECT COUNT(*) FROM inventory_movements").pluck().get(), 2);
    assert.deepEqual(db.pragma("foreign_key_check"), []);
    assert.equal(db.pragma("integrity_check", { simple: true }), "ok");
  });
}
