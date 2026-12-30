'use strict';

const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');
const { initDatabase } = require('./database.cjs');
const { matchesCatalogModel } = require('./sku-catalog/config-variant-aliases.cjs');
const { fields: optionFields } = require('./sku-catalog/manual-options.cjs');
const { storedOptions } = require('./sku-catalog/normalize-options.cjs');

const minimumVersion = 36;
const targetVersion = 45;
const tableIntroduced = {
  operation_receipts: 45,
  user_workbook_permissions: 37, workbooks: 37, workbook_versions: 37, workbook_edit_leases: 37,
  workbook_cell_leases: 38, workbook_cell_changes: 38, workbook_collaboration_state: 39,
  workbook_tool_operations: 40, rental_order_settlements: 41, rental_settlement_entries: 41,
};
const columnIntroduced = {
  'purchase_orders.revision': 45, 'purchase_items.linePosition': 45,
  'workbook_cell_changes.operationHash': 39, 'workbook_collaboration_state.snapshotVersion': 40,
  'skus.colorOptions': 42, 'manual_skus.colorOptions': 42, 'purchase_items.color': 42, 'inventory.color': 42,
};
const sqliteSuffixes = ['', '-wal', '-shm', '-journal'];

class MigrationError extends Error {}

function checkDestination(filename) {
  if (sqliteSuffixes.some(suffix => fs.lstatSync(filename + suffix, { throwIfNoEntry: false }))) {
    throw new MigrationError('目标库或关联文件已存在，请指定新的空路径');
  }
}

function verifyDatabase(db) {
  const versions = db.prepare('SELECT version FROM schema_migrations ORDER BY version').pluck().all();
  const version = versions.at(-1);
  // Production skipped 29–31. A maximum version alone cannot prove a complete upgrade history.
  if (!Number.isInteger(version) || version < minimumVersion || version > targetVersion || versions.length !== version - 3 ||
      versions.some((value, index) => value !== (index < 28 ? index + 1 : index + 4))) {
    throw new MigrationError('数据库版本不受支持或迁移历史不完整');
  }
  if (db.pragma('integrity_check', { simple: true }) !== 'ok') throw new MigrationError('数据库完整性检查失败');
  if (db.prepare('PRAGMA foreign_key_check').get()) throw new MigrationError('数据库存在无效外键');
  return version;
}

function columns(db, name) {
  return db.prepare('SELECT name, pk FROM pragma_table_info(?)').all(name);
}

// Derive required tables, columns, keys and integrity guards from the application's initializer.
function referenceSchema() {
  const reference = new Database(':memory:');
  try {
    initDatabase(reference);
    const tables = reference.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*'").pluck().all();
    const guards = reference.prepare(`SELECT type, name, tbl_name AS owner FROM sqlite_schema
      WHERE type='trigger' OR (type='index' AND sql LIKE 'CREATE UNIQUE INDEX%')`).all();
    return { tables: new Map(tables.map(table => [table, columns(reference, table)])), guards };
  } finally {
    reference.close();
  }
}

function verifyStructure(db, version, schema) {
  const objects = db.prepare('SELECT 1 FROM sqlite_schema WHERE type=? AND name=? AND tbl_name=?');
  for (const [table, required] of schema.tables) {
    if (tableIntroduced[table] > version) continue;
    if (!objects.get('table', table, table)) throw new MigrationError(`数据库结构缺少表 ${table}`);
    const actual = new Map(columns(db, table).map(column => [column.name, column.pk]));
    for (const { name, pk } of required) {
      if (columnIntroduced[`${table}.${name}`] > version) continue;
      if (actual.get(name) !== pk) throw new MigrationError(`数据库结构不匹配，检查 ${table}.${name}`);
    }
  }
  for (const { type, name, owner } of schema.guards) {
    if (tableIntroduced[owner] > version) continue;
    if (!objects.get(type, name, owner)) throw new MigrationError(`数据库结构缺少约束 ${name}`);
  }
}

function summary(db) {
  // These totals reconcile source records, including historical transactions. They are not dashboard metrics.
  return db.prepare(`SELECT
    (SELECT count(*) FROM inventory WHERE deleted=0) AS inventoryRecords,
    (SELECT count(*) FROM inventory WHERE deleted=1) AS deletedInventoryRecords,
    (SELECT count(*) FROM inventory_movements) AS inventoryMovements,
    (SELECT count(*) FROM purchase_orders WHERE deleted=0 AND isInbounded=0) AS purchaseDrafts,
    (SELECT coalesce(sum(round(totalAmount*100)),0) FROM purchase_orders WHERE deleted=0) AS purchaseAmountCents,
    (SELECT coalesce(sum(round(totalAmount*100)),0) FROM sales_records WHERE deleted=0) AS salesAmountCents,
    (SELECT coalesce(sum(round(purchasePrice*100)),0) FROM inventory WHERE deleted=0) AS inventoryPurchaseCents
  `).get();
}

function quote(name) {
  return `"${name.replaceAll('"', '""')}"`;
}

function compareField(table, field, version) {
  const column = quote(field);
  const equal = `dst.${column} IS src.${column} COLLATE BINARY`;
  const syncBuiltin = table === 'skus' && version < 44;
  const syncManual = table === 'manual_skus' && version < 42;
  if (!syncBuiltin && !syncManual) return equal;
  if (field === 'updatedAt') return null;
  if (syncBuiltin && field === 'model') {
    return `(${equal} OR catalog_alias(src.model, dst.model, src.productType, src.brand, src.year))`;
  }
  if (optionFields.includes(field)) return `(${equal} OR options_appended(src.${column}, dst.${column}))`;
  return equal;
}

function compareRows(db, version, schema) {
  db.function('catalog_alias', (previous, model, productType, brand, year) =>
    Number(matchesCatalogModel(previous, { model, productType, brand, year })));
  db.function('options_appended', (before, after) => {
    const original = storedOptions(before);
    const updated = storedOptions(after);
    return Number(original !== null && updated !== null && updated.length > original.length &&
      original.every((value, index) => updated[index] === value));
  });
  const counts = {};
  const tables = db.prepare("SELECT name FROM original.sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*' ORDER BY name").pluck().all();
  for (const table of tables) {
    const name = quote(table);
    const before = db.prepare(`SELECT count(*) FROM original.${name}`).pluck().get();
    const after = db.prepare(`SELECT count(*) FROM main.${name}`).pluck().get();
    const mayGrow = table === 'schema_migrations' || (table === 'skus' && version < 44);
    if (after < before || (!mayGrow && after !== before)) throw new MigrationError('迁移前后记录数量异常');

    // Match every old row on its original columns, including IDs, references, soft deletes and binary workbooks.
    const fields = db.prepare("SELECT name FROM pragma_table_info(?, 'original')").pluck().all(table);
    const predicate = fields.map(field => compareField(table, field, version)).filter(Boolean).join(' AND ');
    const mismatch = db.prepare(`SELECT 1 FROM original.${name} src WHERE NOT EXISTS
      (SELECT 1 FROM main.${name} dst WHERE ${predicate}) LIMIT 1`).get();
    if (mismatch) throw new MigrationError('原始记录、金额或关联关系核对失败');
    // Check local extensions as well, but only expose known table names in the reconciliation report.
    if (schema.tables.has(table)) counts[table] = { before, after };
  }
  return counts;
}

function upgrade(snapshot, candidate) {
  // The online backup is already a complete SQLite image. Keep it unchanged as the comparison baseline.
  fs.copyFileSync(snapshot, candidate, fs.constants.COPYFILE_EXCL);
  const db = new Database(candidate, { fileMustExist: true });
  try {
    db.pragma('journal_mode = DELETE');
    db.pragma('foreign_keys = ON');
    const sourceVersion = verifyDatabase(db);
    const schema = referenceSchema();
    verifyStructure(db, sourceVersion, schema);
    const before = summary(db);
    initDatabase(db);
    if (verifyDatabase(db) !== targetVersion) throw new MigrationError('迁移后数据库版本不匹配');
    verifyStructure(db, targetVersion, schema);
    const after = summary(db);
    if (Object.keys(before).some(key => before[key] !== after[key])) throw new MigrationError('业务合计核对失败');
    db.prepare('ATTACH DATABASE ? AS original').run(snapshot);
    db.pragma('query_only = ON');
    const tables = compareRows(db, sourceVersion, schema);
    return { sourceVersion, targetVersion, integrity: 'ok', foreignKeyViolations: 0, before, after, tables };
  } finally {
    db.close();
  }
}

// The Windows updater stops the application and supplies its own private online backup.
// Only replace that staged file, and only after the same reconciliation as a manual migration.
function upgradeStagedDatabase(file) {
  if (!file || !path.isAbsolute(file) || !/^inventory\.migrating-[0-9-]{1,80}\.db$/.test(path.basename(file))) {
    throw new MigrationError('需要更新服务生成的数据库副本路径');
  }
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size < 100) throw new MigrationError('数据库副本无效');

  // Reading a WAL-mode backup during the host's inspection can leave empty sidecars.
  const snapshot = new Database(file, { fileMustExist: true });
  try {
    if (snapshot.pragma('journal_mode = DELETE', { simple: true }) !== 'delete') {
      throw new MigrationError('无法关闭副本的 WAL 模式');
    }
  } finally {
    snapshot.close();
  }
  const staging = fs.mkdtempSync(path.join(path.dirname(file), '.inventory-migration-'));
  const candidate = path.join(staging, 'candidate.db');
  try {
    const report = upgrade(file, candidate);
    fs.renameSync(candidate, file);
    return report;
  } finally {
    for (const suffix of sqliteSuffixes) fs.rmSync(candidate + suffix, { force: true });
    fs.rmdirSync(staging);
  }
}

async function migrateInventory(source, target, { backup = false } = {}) {
  if (!source || !target || !path.isAbsolute(source) || !path.isAbsolute(target)) {
    throw new MigrationError('请提供源库和目标库的绝对路径');
  }
  const sourceFile = fs.realpathSync(source);
  const sidecar = /-(wal|shm|journal)$/i;
  if (!fs.statSync(sourceFile).isFile() || sidecar.test(sourceFile) || sidecar.test(target)) {
    throw new MigrationError('源路径和目标路径须指向独立的 SQLite 主文件');
  }
  const destination = path.resolve(target);
  checkDestination(destination);
  const backupPath = destination + '.before-upgrade.db';
  if (backup) checkDestination(backupPath);
  const parent = path.dirname(destination);
  fs.mkdirSync(parent, { recursive: true });
  const staging = fs.mkdtempSync(path.join(parent, '.inventory-migration-'));
  const snapshot = path.join(staging, 'snapshot.db');
  const candidate = path.join(staging, 'candidate.db');
  let db;
  try {
    db = new Database(sourceFile, { readonly: true, fileMustExist: true });
    // data_version is meaningful only on the same open connection. Reject a
    // live source even if the backup happened to include a concurrent commit.
    const initial = db.pragma('data_version', { simple: true });
    await db.backup(snapshot);
    const report = upgrade(snapshot, candidate);
    if (backup) {
      checkDestination(backupPath);
      fs.linkSync(snapshot, backupPath);
      report.backupFile = path.basename(backupPath);
    }
    checkDestination(destination);
    if (initial !== db.pragma('data_version', { simple: true })) {
      throw new MigrationError('迁移期间源库有新的写入。请停止旧版写入后，使用新的目标路径重新迁移');
    }
    // A same-volume hard link publishes the closed image atomically and fails if a competing run won.
    fs.linkSync(candidate, destination);
    return report;
  } finally {
    db?.close();
    for (const file of [candidate, snapshot]) {
      for (const suffix of sqliteSuffixes) fs.rmSync(file + suffix, { force: true });
    }
    fs.rmdirSync(staging);
  }
}

async function main(args) {
  const backup = args.length === 5 && args[4] === '--backup';
  if ((!backup && args.length !== 4) || args[0] !== '--source' || args[2] !== '--target') {
    throw new MigrationError('用法 node scripts/migrate-inventory.cjs --source <旧库绝对路径> --target <新库绝对路径> [--backup]');
  }
  // Keep legacy migration progress separate from the machine-readable reconciliation report.
  console.log = console.error;
  const result = await migrateInventory(args[1], args[3], { backup });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

if (require.main === module) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error instanceof MigrationError ? error.message : `迁移失败，请检查数据库文件与目录权限 (${error.code || 'DB_ERROR'})`);
    process.exitCode = 1;
  });
}

module.exports = { migrateInventory, upgradeStagedDatabase, minimumVersion, targetVersion, verifyDatabase };
