'use strict';

// Only the first-install handshake selects this entry point. Normal migrations require an existing image.
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');
const { initDatabase } = require('./database.cjs');
const { seedBuiltinSkus } = require('./builtin-sku-seed.cjs');
const { targetVersion, verifyDatabase } = require('./migrate-inventory.cjs');

function initializeInventory(file, encoded) {
  if (!file || !path.isAbsolute(file) || !/^inventory\.migrating-[0-9-]{1,80}\.db$/.test(path.basename(file))) {
    throw new Error('需要更新服务指定的全新建库路径');
  }
  const parts = /^scrypt\$16384\$8\$1\$([\w-]{22})\$([\w-]{86})$/.exec(encoded);
  if (!parts || parts.slice(1).some(part => Buffer.from(part, 'base64url').toString('base64url') !== part)) {
    throw new Error('初始管理员凭据无效');
  }
  // No partial initial database is ever exposed as the live one. Only the updater can activate it.
  const db = new Database(':memory:');
  try {
    db.pragma('foreign_keys = ON');
    initDatabase(db);
    seedBuiltinSkus(db);
    if (db.prepare('SELECT 1 FROM users LIMIT 1').get()) throw new Error('存在原有账号');
    const id = 'user_' + randomUUID();
    db.prepare(`INSERT INTO users
      (id, username, realName, password, role, status, isSystemAccount, canViewInventory, canEditInventory)
      VALUES (?, 'admin', '系统管理员', ?, 'admin', 'active', 1, 1, 1)`).run(id, encoded);
    db.prepare("INSERT INTO user_warehouses(userId,warehouseId) VALUES (?, 'warehouse_main')").run(id);
    if (verifyDatabase(db) !== targetVersion || !db.prepare('SELECT 1 FROM skus LIMIT 1').get()) {
      throw new Error('新库初始化检查失败');
    }
    if (fs.readdirSync(path.dirname(file)).some(name => name !== '.updater-migration-request.json')) {
      throw new Error('检测到原有数据，请先核对或恢复备份');
    }
    fs.writeFileSync(file, db.serialize(), { flag: 'wx', flush: true });
  } finally {
    db.close();
  }
}

if (require.main === module) {
  try {
    initializeInventory(process.env.INVENTORY_DB_PATH, process.env.SUGRID_INITIAL_ADMIN_HASH);
    console.log(`首次建库完成，数据库版本 ${targetVersion}`);
  } catch {
    console.error('首次建库失败，请核对安装状态和管理员设置');
    process.exitCode = 1;
  }
}

module.exports = { initializeInventory };
