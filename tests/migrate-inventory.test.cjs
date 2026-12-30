'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const Database = require('better-sqlite3');
const { initDatabase } = require('../scripts/database.cjs');
const { syncBuiltinSkuCatalog } = require('../scripts/builtin-sku-seed.cjs');
const { migrateInventory } = require('../scripts/migrate-inventory.cjs');
const { initializeInventory } = require('../scripts/initialize-inventory.cjs');
const { randomBytes, scryptSync } = require('node:crypto');

test('only a dedicated first install provisions a protected admin, an empty ledger and the SKU catalog', t => {
  const folder = path.dirname(files(t).target);
  const stage = path.join(folder, 'inventory.migrating-101-22.db');
  const live = path.join(folder, 'inventory.db');
  const salt = randomBytes(16);
  const password = randomBytes(24);
  const key = scryptSync(password, salt, 64);
  const hash = ['scrypt', 16384, 8, 1, salt.toString('base64url'), key.toString('base64url')].join('$');
  assert.throws(() => initializeInventory(live, hash), /路径/);
  assert.throws(() => initializeInventory(stage, 'invalid'), /凭据/);
  assert.throws(() => require('../scripts/migrate-inventory.cjs').upgradeStagedDatabase(stage));
  assert.equal(fs.existsSync(stage), false);
  fs.writeFileSync(live + '-wal', 'preserve');
  assert.throws(() => initializeInventory(stage, hash), /原有数据/);
  assert.equal(fs.readFileSync(live + '-wal', 'utf8'), 'preserve');
  fs.unlinkSync(live + '-wal');
  fs.writeFileSync(path.join(folder, '.updater-migration-request.json'), '{}');
  initializeInventory(stage, hash);
  const snapshot = fs.readFileSync(stage);
  assert.throws(() => initializeInventory(stage, hash));
  assert.deepEqual(fs.readFileSync(stage), snapshot);
  const db = new Database(stage, { readonly: true });
  try {
    assert.equal(db.prepare('SELECT max(version) FROM schema_migrations').pluck().get(), 45);
    assert.equal(db.prepare('SELECT count(*) FROM users').pluck().get(), 1);
    const account = db.prepare(`SELECT u.*, w.warehouseId FROM users u JOIN user_warehouses w ON w.userId=u.id
      WHERE username='admin' AND role='admin' AND isSystemAccount=1 AND status='active'`).get();
    assert.equal(account.warehouseId, 'warehouse_main');
    assert.ok(account.password === hash);
    assert.equal(db.prepare('SELECT count(*) FROM inventory').pluck().get(), 0);
    assert.ok(db.prepare('SELECT count(*) FROM skus').pluck().get() > 1000);
    assert.deepEqual(db.pragma('foreign_key_check'), []);
    assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
  } finally {
    db.close();
  }
});

function files(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'sugrid-migration-'));
  t.after(() => {
    // A leaked staging directory must fail the test instead of disappearing in recursive cleanup.
    for (const filename of fs.readdirSync(folder)) fs.unlinkSync(path.join(folder, filename));
    fs.rmdirSync(folder);
  });
  return { source: path.join(folder, 'old.db'), target: path.join(folder, 'new.db') };
}

function fixture(source) {
  const db = new Database(source);
  initDatabase(db);
  db.exec(`
    INSERT INTO users(id,username,password,role) VALUES ('operator','experience-qa','unused','admin');
    INSERT INTO suppliers(id,supplierName) VALUES ('supplier','测试供应商');
    INSERT INTO skus(id,productType,brand,model) VALUES ('local-sku','手机','测试品牌','保留型号');
    INSERT INTO manual_skus(id,productType,brand,model) VALUES ('manual','笔记本电脑','测试品牌','机器');
    INSERT INTO purchase_orders(id,purchaseNo,supplierOrderNo,supplierId,supplierName,purchaseDate,
       purchasedBy,totalAmount,totalQuantity,isInbounded,createdBy)
      VALUES ('order','PO-1','S1','supplier','测试供应商','2026-12-01','operator',200.25,1,1,'operator');
    INSERT INTO purchase_items(id,purchaseOrderId,productType,brand,model,cpu,ram,storage,screen,sn,purchasePrice,manualSkuId)
      VALUES ('line','order','笔记本电脑','测试品牌','机器','i5','16GB','512GB','14','QA-SN-1',200.25,'manual');
    INSERT INTO inventory(id,purchaseOrderId,purchaseItemId,sn,productType,brand,model,cpu,ram,storage,screen,
                           purchasePrice,supplierId,supplierName,inboundDate,manualSkuId)
      SELECT 'machine','order',id,sn,productType,brand,model,cpu,ram,storage,screen,
             purchasePrice,'supplier','测试供应商','2026-12-01',manualSkuId FROM purchase_items;
    INSERT INTO inventory_movements(id,inventoryId,warehouseId,movementType,referenceType,referenceId)
      VALUES ('movement','machine','warehouse_main','purchase_in','purchase_order','order');
  `);
  return db;
}

function revertPurchaseExtensions(db) {
  db.exec(`DROP TABLE operation_receipts;
    ALTER TABLE purchase_orders DROP COLUMN revision;
    ALTER TABLE purchase_items DROP COLUMN linePosition;
    DELETE FROM schema_migrations WHERE version=45;`);
}

function historicalTransactions(db) {
  db.exec(`
    INSERT INTO warehouses(id,code,name) VALUES('west','W','西仓');
    INSERT INTO transfers(id,transferNo,sourceWarehouseId,targetWarehouseId,status,createdBy)
      VALUES('route','DB-001','warehouse_main','west','completed','operator');
    INSERT INTO transfer_items(id,transferId,inventoryId,sn,status) VALUES('shipment','route','machine','QA-SN-1','completed');
    INSERT INTO rental_orders(id,rentalNo,customerName,customerPhone,customerAddress,rentalStartDate,rentalEndDate,rentalType,createdBy)
      VALUES('lease','ZL-01','体验','0','西区','2026-12-03','2026-12-10','fixed','operator');
    INSERT INTO rental_records(id,rentalNo,rentalOrderId,inventoryId,sn,brand,model,config,purchasePrice,customerName,customerPhone,
      customerAddress,rentalStartDate,rentalEndDate,rentalType,rentalUnitPrice,rentalDuration,rentalTotalPrice,deposit,createdBy)
      VALUES('r1','ZL-01-01','lease','machine','QA-SN-1','测试品牌','机器','{}',200.25,'体验','0','西区','2026-12-03',
        '2026-12-10','fixed',210.05,1,210.05,3000,'operator');
    UPDATE inventory SET warehouseId='west',status='renting',rentalRecordId='r1' WHERE id='machine';
    INSERT INTO label_templates(id,templateName,templateType,width,height,fields,createdBy)
      VALUES('legacy','历史模板','inventory',60,40,'[{"key":"sn","visible":true}]','operator');
  `);
}

function settlement(db) {
  db.exec(`
    INSERT INTO rental_order_settlements(id,paymentPlan,createdAt,updatedBy,updatedAt)
      VALUES('lease','prepaid','2026-12-03','operator','2026-12-04');
    INSERT INTO rental_settlement_entries(id,rentalOrderId,kind,amountCents,occurredOn,operationId,requestData,actorId,createdAt,reversesEntryId)
      VALUES('a','lease','payment',10000,'2026-12-03','a','{}','operator','2026-12-03',NULL),
            ('b','lease','payment',11005,'2026-12-03','b','{}','operator','2026-12-03',NULL),
            ('c','lease','reversal',0,'2026-12-04','c','{}','operator','2026-12-04','b');
  `);
}

test('v44 backup restores the original ledger and a second migration preserves the same links', async t => {
  const { source, target } = files(t);
  const db = fixture(source);
  try {
    revertPurchaseExtensions(db);
    historicalTransactions(db);
    settlement(db);
  } finally { db.close(); }
  const report = await migrateInventory(source, target, { backup: true });
  const backup = path.join(path.dirname(target), report.backupFile);
  const restored = target + '.restored.db';
  fs.copyFileSync(backup, restored, fs.constants.COPYFILE_EXCL);
  const retry = target + '.second.db';
  assert.deepEqual((await migrateInventory(restored, retry)).tables, report.tables);
  for (const [file, version] of [[restored, 44], [target, 45], [retry, 45]]) {
    const check = new Database(file, { readonly: true, fileMustExist: true });
    try {
      assert.equal(check.pragma('integrity_check', { simple: true }), 'ok');
      assert.deepEqual(check.pragma('foreign_key_check'), []);
      assert.equal(check.prepare('SELECT max(version) FROM schema_migrations').pluck().get(), version);
      assert.deepEqual(check.prepare(`SELECT t.transferId, i.warehouseId, r.deposit, r.rentalTotalPrice, sum(s.amountCents) AS paid
        FROM transfer_items t JOIN inventory i ON i.id=t.inventoryId JOIN rental_records r ON i.rentalRecordId=r.id
        JOIN rental_settlement_entries s ON s.rentalOrderId=r.rentalOrderId AND s.kind='payment'
        WHERE NOT EXISTS(SELECT 1 FROM rental_settlement_entries u WHERE u.reversesEntryId=s.id) GROUP BY r.id`).get(),
      { transferId: 'route', warehouseId: 'west', deposit: 3000, rentalTotalPrice: 210.05, paid: 10000 });
      assert.equal(check.prepare('SELECT fields FROM label_templates WHERE id=?').pluck().get('legacy'), '[{"key":"sn","visible":true}]');
    } finally { check.close(); }
  }
  const other = target + '.other.db';
  fs.writeFileSync(other + '.before-upgrade.db', 'existing');
  await assert.rejects(migrateInventory(source, other, { backup: true }), /已存在/);
  assert.equal(fs.existsSync(other), false);
  assert.equal(fs.readFileSync(other + '.before-upgrade.db', 'utf8'), 'existing');
});

test('a commit on the source during migration prevents publication of a stale copy', async t => {
  const { source, target } = files(t);
  const writer = fixture(source);
  try {
    writer.pragma('journal_mode=WAL');
    const pending = migrateInventory(source, target);
    writer.exec("UPDATE inventory SET remark='late commit' WHERE id='machine'");
    await assert.rejects(pending, /新的写入/);
    assert.equal(fs.existsSync(target), false);
    await migrateInventory(source, target);
    const result = new Database(target, { readonly: true });
    try { assert.equal(result.prepare('SELECT remark FROM inventory').pluck().get(), 'late commit'); }
    finally { result.close(); }
  } finally { writer.close(); }
});

test('an open WAL database transfers committed data including binary workbooks, excluding uncommitted writes', async t => {
  const { source, target } = files(t);
  const db = fixture(source);
  try {
    revertPurchaseExtensions(db);
    db.pragma('journal_mode=WAL');
    db.pragma('wal_autocheckpoint=0');
    db.exec(`INSERT INTO workbooks(id,category,name,createdBy,updatedBy,createdAt,updatedAt,originalFileName,originalFile)
             VALUES ('book','daily','私有工作簿','operator','operator','2026-12-01','2026-12-01','qa.xlsx',X'73345600ff');
             CREATE TABLE "本地附表" (id TEXT PRIMARY KEY);
             INSERT INTO "本地附表" VALUES ('record');
             BEGIN IMMEDIATE; UPDATE inventory SET purchasePrice=9999;`);
    const baseline = fs.readFileSync(source);
    const wal = fs.readFileSync(source + '-wal');
    assert.ok(wal.length > 0);
    const report = await migrateInventory(source, target);
    assert.deepEqual(fs.readFileSync(source), baseline);
    assert.deepEqual(fs.readFileSync(source + '-wal'), wal);
    db.exec('ROLLBACK');
    assert.equal(report.sourceVersion, 44);
    assert.equal(report.targetVersion, 45);
    assert.deepEqual(report.before, report.after);
    assert.equal(report.before.inventoryPurchaseCents, 20025);
    assert.deepEqual(report.tables.workbooks, { before: 1, after: 1 });
    assert.doesNotMatch(JSON.stringify(report), /experience-qa|私有工作簿|QA-SN-1|测试供应商|PO-1|本地附表/);
    const migrated = new Database(target, { readonly: true, fileMustExist: true });
    try {
      assert.equal(migrated.prepare('SELECT hex(originalFile) FROM workbooks').pluck().get(), '73345600FF');
      assert.equal(migrated.prepare('SELECT purchasePrice FROM inventory').pluck().get(), 200.25);
      assert.equal(migrated.prepare('SELECT referenceId FROM inventory_movements').pluck().get(), 'order');
      assert.equal(migrated.prepare('SELECT id FROM "本地附表"').pluck().get(), 'record');
      assert.equal(migrated.prepare('SELECT revision FROM purchase_orders').pluck().get(), 1);
      assert.equal(migrated.prepare('SELECT linePosition FROM purchase_items').pluck().get(), null);
      assert.equal(migrated.prepare('SELECT COUNT(*) FROM operation_receipts').pluck().get(), 0);
    } finally { migrated.close(); }
  } finally { db.close(); }
});

test('the migration CLI upgrades a synthetic v36 copy through v45 and preserves the old file and local catalog', async t => {
  const { source, target } = files(t);
  const db = fixture(source);
  try {
    revertPurchaseExtensions(db);
    db.exec(`
      DROP TABLE rental_settlement_entries; DROP TABLE rental_order_settlements;
      DROP TABLE workbook_tool_operations; DROP TABLE workbook_collaboration_state;
      DROP TABLE workbook_cell_changes; DROP TABLE workbook_cell_leases;
      DROP TABLE workbook_edit_leases; DROP TABLE workbook_versions;
      DROP TABLE workbooks; DROP TABLE user_workbook_permissions;
      ALTER TABLE manual_skus DROP COLUMN colorOptions;
      ALTER TABLE skus DROP COLUMN colorOptions;
      ALTER TABLE purchase_items DROP COLUMN color;
      ALTER TABLE inventory DROP COLUMN color;
      DELETE FROM schema_migrations WHERE version>36;
      INSERT INTO purchase_orders(id,purchaseNo,supplierOrderNo,supplierId,supplierName,purchaseDate,
          purchasedBy,totalAmount,totalQuantity,isInbounded,createdBy) VALUES
          ('draft','PO-2','S2','supplier','测试供应商','2026-12-02','operator',0,1,0,'operator'),
          ('historical','PO-3','S3','supplier','测试供应商','2026-11-08','operator',500,2,1,'operator');
      INSERT INTO purchase_items(id,purchaseOrderId,productType,brand,model,cpu,ram,storage,screen,sn,purchasePrice)
          VALUES ('draft-line','draft','手机','测试品牌','样机','','','64GB','','DRAFT-TEMP',0),
                 ('old-line','historical','手机','测试品牌','样机','','','64GB','','QA-SN-1',250),
                 ('sold-line','historical','手机','测试品牌','样机','','','64GB','','QA-SN-2',250);
      INSERT INTO inventory(id,purchaseOrderId,purchaseItemId,sn,productType,brand,model,cpu,ram,storage,screen,
                             purchasePrice,supplierId,supplierName,inboundDate,deleted,status)
          SELECT 'machine-' || id,purchaseOrderId,id,sn,productType,brand,model,cpu,ram,storage,screen,
                 purchasePrice,'supplier','测试供应商','2026-11-08',id='old-line',
                 CASE WHEN id='sold-line' THEN 'after_sale' ELSE 'in_stock' END
          FROM purchase_items WHERE purchaseOrderId='historical';
      INSERT INTO sales_records(id,recordNo,saleChannel,saleOrderNo,saleDate,items,totalQuantity,totalCost,totalAmount,totalProfit,createdBy)
          VALUES ('sale','XS1','自营','S-001','2026-11-09','[]',1,250,350.75,100.75,'operator');
      INSERT INTO after_sale_records(id,afterSaleNo,inventoryId,sn,salesRecordId,customerName,customerPhone,
                                     issueType,resolutionType,createdBy,reservedReplacementId,reservedReplacementSn)
          VALUES ('exchange','SH-1','machine-sold-line','QA-SN-2','sale','客户','0','异常','exchange','operator','machine','QA-SN-1');
    `);
  } finally { db.close(); }
  const oldFile = fs.readFileSync(source);
  const report = JSON.parse(execFileSync(process.execPath, [require.resolve('../scripts/migrate-inventory.cjs'),
    '--source', source, '--target', target, '--backup'], { encoding: 'utf8', stdio: 'pipe' }));
  const originalBackup = new Database(path.join(path.dirname(target), report.backupFile), { readonly: true, fileMustExist: true });
  try {
    assert.equal(originalBackup.prepare('SELECT MAX(version) FROM schema_migrations').pluck().get(), 36);
    assert.equal(originalBackup.prepare('SELECT reservedReplacementId FROM after_sale_records').pluck().get(), 'machine');
  } finally { originalBackup.close(); }
  assert.deepEqual(fs.readFileSync(source), oldFile);
  assert.equal(report.sourceVersion, 36);
  assert.equal(report.targetVersion, 45);
  assert.equal(report.foreignKeyViolations, 0);
  assert.equal(report.integrity, 'ok');
  assert.equal(report.after.inventoryMovements, 1);
  assert.equal(report.after.purchaseAmountCents, 70025);
  assert.equal(report.after.salesAmountCents, 35075);
  assert.equal(report.after.deletedInventoryRecords, 1);
  assert.equal(report.after.purchaseDrafts, 1);
  assert.ok(report.tables.skus.after > report.tables.skus.before);
  const migrated = new Database(target, { fileMustExist: true });
  try {
    assert.equal(migrated.prepare('SELECT model FROM skus WHERE id=?').pluck().get('local-sku'), '保留型号');
    assert.deepEqual(JSON.parse(migrated.prepare('SELECT ramOptions FROM manual_skus').pluck().get()), ['16GB']);
    assert.equal(migrated.prepare('SELECT count(*) FROM rental_settlement_entries').pluck().get(), 0);
    assert.equal(migrated.prepare('SELECT count(*) FROM inventory WHERE sn=?').pluck().get('QA-SN-1'), 2);
    assert.equal(migrated.prepare('SELECT reservedReplacementId FROM after_sale_records').pluck().get(), 'machine');
    assert.throws(() => migrated.prepare('UPDATE inventory SET sn=? WHERE id=?').run('invalid', 'machine'), /换货预留/);
    initDatabase(migrated);
    assert.equal(migrated.prepare('SELECT count(*) FROM skus').pluck().get(), report.tables.skus.after);
  } finally { migrated.close(); }
  const original = fs.readFileSync(target);
  await assert.rejects(migrateInventory(source, target), /已存在/);
  assert.deepEqual(fs.readFileSync(target), original);
});

test('catalog updates retain local model edits, distinct display variants and unrecognized manual options', async t => {
  const { source, target } = files(t);
  const db = fixture(source);
  const screens = ['15in 1920x1080 144Hz', '14in 1920x1080 90Hz'];
  const mixed = '[8,"12GB"]';
  let renamed, customized;
  try {
    syncBuiltinSkuCatalog(db);
    [renamed, customized] = db.prepare(`SELECT id FROM skus WHERE id LIKE 'builtin_sku_%' ORDER BY id LIMIT 2`).pluck().all();
    db.prepare('UPDATE skus SET model=? WHERE id=?').run('本地修订机型', renamed);
    db.prepare('UPDATE skus SET screenOptions=? WHERE id=?').run(JSON.stringify(screens), customized);
    db.prepare('UPDATE manual_skus SET ramOptions=? WHERE id=?').run(mixed, 'manual');
    revertPurchaseExtensions(db);
    db.exec(`DELETE FROM schema_migrations WHERE version>41;
      ALTER TABLE manual_skus DROP COLUMN colorOptions;
      ALTER TABLE skus DROP COLUMN colorOptions;
      ALTER TABLE purchase_items DROP COLUMN color;
      ALTER TABLE inventory DROP COLUMN color;`);
  } finally { db.close(); }

  await migrateInventory(source, target);
  const result = new Database(target, { readonly: true, fileMustExist: true });
  try {
    assert.equal(result.prepare('SELECT model FROM skus WHERE id=?').pluck().get(renamed), '本地修订机型');
    const options = JSON.parse(result.prepare('SELECT screenOptions FROM skus WHERE id=?').pluck().get(customized));
    assert.deepEqual(options.slice(0, screens.length), screens);
    assert.equal(result.prepare('SELECT ramOptions FROM manual_skus WHERE id=?').pluck().get('manual'), mixed);
    assert.deepEqual(JSON.parse(result.prepare('SELECT storageOptions FROM manual_skus WHERE id=?').pluck().get('manual')), ['512GB']);
  } finally { result.close(); }
});

test('catalog reconciliation rejects a loss of options even when the model and row count are unchanged', async t => {
  const { source, target } = files(t);
  const db = fixture(source);
  try {
    revertPurchaseExtensions(db);
    db.exec(`DELETE FROM schema_migrations WHERE version=44;
      UPDATE skus SET ramOptions='["12GB","16GB"]';
      CREATE TRIGGER lose_local_option AFTER UPDATE ON warehouses BEGIN
        UPDATE skus SET ramOptions='["16GB"]' WHERE id='local-sku'; END;`);
  } finally { db.close(); }
  await assert.rejects(migrateInventory(source, target), /核对失败/);
  assert.equal(fs.existsSync(target), false);
});

function runHostMigration(file) {
  return execFileSync(process.execPath, [path.resolve(__dirname, '../scripts/init-db.js')], {
    env: { ...process.env, INVENTORY_DB_PATH: file, INVENTORY_TEST_MODE: '0' },
    encoding: 'utf8', stdio: 'pipe', windowsHide: true,
  });
}

test('Windows host upgrades only its staged WAL backup and can repeat after a lost response', t => {
  const { source } = files(t);
  const staged = path.join(path.dirname(source), 'inventory.migrating-123-456.db');
  const db = fixture(source);
  revertPurchaseExtensions(db);
  db.pragma('journal_mode = WAL');
  db.close();
  const original = fs.readFileSync(source);
  fs.copyFileSync(source, staged);
  assert.match(runHostMigration(staged), /44 → 45/);
  assert.match(runHostMigration(staged), /45 → 45/);
  assert.deepEqual(fs.readFileSync(source), original);
  const result = new Database(staged, { readonly: true, fileMustExist: true });
  try {
    assert.equal(result.pragma('journal_mode', { simple: true }), 'delete');
    assert.deepEqual(result.prepare('SELECT id, totalAmount, revision FROM purchase_orders').all(),
      [{ id: 'order', totalAmount: 200.25, revision: 1 }]);
    assert.equal(result.prepare('SELECT count(*) FROM inventory_movements').pluck().get(), 1);
  } finally { result.close(); }
});

test('Windows migration fails closed on live paths, missing snapshots, hard links and inconsistent schemas', t => {
  const { source } = files(t);
  const live = path.join(path.dirname(source), 'inventory.db');
  const staged = path.join(path.dirname(source), 'inventory.migrating-123-456.db');
  const db = fixture(live);
  db.exec('DELETE FROM schema_migrations WHERE version=37');
  db.close();
  const original = fs.readFileSync(live);
  assert.throws(() => runHostMigration(live));
  assert.throws(() => runHostMigration(staged));
  assert.equal(fs.existsSync(staged), false);
  fs.linkSync(live, staged);
  assert.throws(() => runHostMigration(staged));
  fs.unlinkSync(staged);
  fs.copyFileSync(live, staged);
  assert.throws(() => runHostMigration(staged));
  assert.deepEqual(fs.readFileSync(live), original);
  assert.deepEqual(fs.readFileSync(staged), original);
});

test('invalid paths, unknown versions, missing tables, broken links and sidecar collisions do not publish', async t => {
  const { source, target } = files(t);
  await assert.rejects(migrateInventory(source, target));
  assert.equal(fs.existsSync(source), false);
  await assert.rejects(migrateInventory('relative.db', target), /绝对路径/);
  const db = fixture(source);
  try {
    await assert.rejects(migrateInventory(source, source), /已存在/);
    fs.writeFileSync(target + '-wal', 'existing');
    await assert.rejects(migrateInventory(source, target), /已存在/);
    assert.equal(fs.readFileSync(target + '-wal', 'utf8'), 'existing');
    fs.unlinkSync(target + '-wal');
    db.exec(`INSERT INTO schema_migrations(version,name) VALUES(46,'future')`);
    await assert.rejects(migrateInventory(source, target), /版本/);
    db.exec('DELETE FROM schema_migrations WHERE version=46; PRAGMA foreign_keys=OFF; DELETE FROM inventory;');
    await assert.rejects(migrateInventory(source, target), /外键/);
    db.exec('DELETE FROM inventory_movements; DROP TRIGGER guard_exchange_reserved_inventory_delete;');
    await assert.rejects(migrateInventory(source, target), /缺少约束/);
    db.exec('DROP TABLE label_templates;');
    await assert.rejects(migrateInventory(source, target), /缺少表/);
    db.exec('DELETE FROM schema_migrations WHERE version=27;');
    await assert.rejects(migrateInventory(source, target), /迁移历史/);
    assert.equal(fs.existsSync(target), false);
  } finally { db.close(); }
});

test('competing migrations publish one complete database and preserve the winning image', async t => {
  const { source, target } = files(t);
  fixture(source).close();
  const results = await Promise.allSettled([migrateInventory(source, target), migrateInventory(source, target)]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.match(results.find(result => result.status === 'rejected').reason.message, /已存在|EEXIST/);
  const db = new Database(target, { readonly: true, fileMustExist: true });
  try {
    assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
    assert.equal(db.prepare('SELECT count(*) FROM inventory').pluck().get(), 1);
  } finally { db.close(); }
});

test('an unexpected change to an existing row aborts publication even when counts and totals match', async t => {
  const { source, target } = files(t);
  const db = fixture(source);
  try {
    db.exec(`CREATE TRIGGER alter_business_reference AFTER UPDATE ON warehouses BEGIN
               UPDATE inventory_movements SET referenceId='wrong'; END;`);
  } finally { db.close(); }
  await assert.rejects(migrateInventory(source, target), /关联关系/);
  assert.equal(fs.existsSync(target), false);
});
