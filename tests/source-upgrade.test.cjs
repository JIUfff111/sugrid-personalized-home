'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const test = require('node:test');
const Database = require('better-sqlite3');
const { sourceStart } = require('../scripts/start-source.cjs');
const {
  legacySettings, checkPort, watchSource, serverAddress, checkServer, failedDirectory, upgrade,
} = require('../scripts/upgrade-source.cjs');

function fixture(t) {
  const base = path.resolve(__dirname, '..', '.tmp');
  fs.mkdirSync(base, { recursive: true });
  const parent = fs.mkdtempSync(path.join(base, 'source-upgrade-'));
  const root = path.join(parent, '旧工作区 A');
  fs.mkdirSync(root);
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'scripts'));
  fs.writeFileSync(path.join(root, 'scripts/start-standalone.mjs'), '');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: { start: 'node scripts/start-standalone.mjs' } }));
  const database = path.join(root, 'ledger-qa.db');
  const db = new Database(database);
  db.exec('CREATE TABLE schema_migrations (version INTEGER); INSERT INTO schema_migrations VALUES (45)');
  db.close();
  const saved = { ...process.env };
  t.after(() => {
    // Keep Node's native environment object so child processes see later fixtures.
    for (const key of Object.keys(process.env)) {
      if (!Object.hasOwn(saved, key)) delete process.env[key];
    }
    Object.assign(process.env, saved);
  });
  for (const key of ['INVENTORY_DB_PATH', 'HOSTNAME', 'PORT', 'SESSION_COOKIE_SECURE']) delete process.env[key];
  process.env.INVENTORY_TEST_MODE = '1';
  fs.writeFileSync(path.join(root, '.env.local'), 'INVENTORY_DB_PATH=./ledger-qa.db\nPORT=3567\nSESSION_COOKIE_SECURE=true\n');
  return { root, database };
}

test('source switch resolves old production dotenv relative to the old checkout and respects process and CLI overrides', t => {
  const { root, database } = fixture(t);
  assert.deepEqual(legacySettings(root, {}), {
    database, config: { hostname: '0.0.0.0', port: 3567, cookieSecure: 'true', testMode: true },
  });
  process.env.PORT = '3568';
  process.env.INVENTORY_DB_PATH = 'ledger-qa.db';
  assert.equal(legacySettings(root, {}).config.port, 3568);
  const options = { hostname: '127.0.0.1', port: '3569' };
  assert.equal(serverAddress(legacySettings(root, options).config), 'http://127.0.0.1:3569');
  assert.equal(serverAddress({ hostname: '::', port: 3000 }), 'http://[::1]:3000');
  assert.throws(() => legacySettings(root, { port: '65536' }), /port/);
  process.env.INVENTORY_TEST_MODE = '0';
  assert.throws(() => legacySettings(root, {}), /测试环境/);
});

test('a repeated upgrade cannot replace or reset an active workspace', async t => {
  const { root } = fixture(t);
  const target = root + '-workspace';
  fs.mkdirSync(target);
  fs.writeFileSync(path.join(target, 'keep'), 'updated');
  await assert.rejects(upgrade({ source: root, local: true }), /目录已经存在/);
  assert.equal(fs.readFileSync(path.join(target, 'keep'), 'utf8'), 'updated');
});

test('the original port must be free and a response from another instance cannot activate a copy', async t => {
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ status: 'ok', database: 'ready', serviceInstance: 'old' }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const config = { hostname: '127.0.0.1', port: server.address().port };
  await assert.rejects(checkPort(config), /EADDRINUSE/);
  await assert.rejects(checkServer(serverAddress(config), 'new'), /身份/);
  await assert.rejects(checkServer(serverAddress(config), 'old'), /登录页/);
  assert.equal(server.listening, true);
});

test('only a quiescent source can publish the checked copy, even with WAL writers still uncommitted', t => {
  const { root, database } = fixture(t);
  const writer = new Database(database);
  writer.pragma('journal_mode = WAL');
  const watch = watchSource(Database, database);
  const pending = path.join(root, 'pending');
  const ready = path.join(root, 'ready');
  fs.writeFileSync(pending, 'checked');
  try {
    writer.exec('BEGIN IMMEDIATE; INSERT INTO schema_migrations VALUES (46)');
    assert.throws(() => watch.publish(pending, ready), /写入事务/);
    assert.equal(fs.existsSync(ready), false);
    writer.exec('ROLLBACK');
    watch.publish(pending, ready);
    assert.equal(fs.readFileSync(ready, 'utf8'), 'checked');
    assert.throws(() => watch.publish(pending, ready), { code: 'EEXIST' });
  } finally {
    watch.close();
    writer.close();
  }
});

test('a late commit to the old ledger or a directory replacement blocks activation or rollback', t => {
  const { root, database } = fixture(t);
  const watch = watchSource(Database, database);
  try {
    watch.verify();
    const writer = new Database(database);
    writer.exec('CREATE TABLE late_write (id INTEGER)');
    writer.close();
    assert.throws(() => watch.verify(), /新写入/);
  } finally {
    watch.close();
  }
  const identity = fs.lstatSync(root, { bigint: true });
  const failed = failedDirectory(root, identity);
  assert.ok(fs.existsSync(path.join(failed, 'ledger-qa.db')));
  fs.mkdirSync(root);
  assert.throws(() => failedDirectory(root, identity), /目录已发生变化/);
  assert.ok(fs.existsSync(root));
});

test('manager handoff blocks a second writer even if the old startup configuration is copied back', t => {
  const { root } = fixture(t);
  const data = path.join(root, 'data');
  fs.mkdirSync(data);
  const ready = path.join(data, 'source.json');
  const parked = path.join(data, 'source-managed.json');
  const config = JSON.stringify({ hostname: '127.0.0.1', port: 3125, testMode: true, cookieSecure: '' });
  fs.writeFileSync(parked, config);
  assert.throws(() => sourceStart(root, {}), /服务器管理器/);
  fs.writeFileSync(ready, config);
  assert.throws(() => sourceStart(root, {}), /服务器管理器/);
  assert.throws(() => sourceStart(root, { SUGRID_SOURCE_ACTIVATION: ready }), /服务器管理器/);
  fs.unlinkSync(parked);
  assert.deepEqual(sourceStart(root, {}), ['--hostname', '127.0.0.1', '--port', '3125']);
});

test('npm start refuses pending copies and pins the accepted copy even if the old shell still points elsewhere', t => {
  const { root, database } = fixture(t);
  const data = path.join(root, 'data');
  const ready = path.join(data, 'source.json');
  const pending = path.join(data, 'source-pending.json');
  const env = { INVENTORY_DB_PATH: database };
  const defaults = sourceStart(root, env);
  assert.deepEqual(defaults, ['--hostname', '127.0.0.1', '--port', '3118']);
  assert.equal(env.INVENTORY_DB_PATH, database);
  fs.mkdirSync(data);
  const settings = { hostname: '127.0.0.1', port: 3567, testMode: true, cookieSecure: 'false' };
  fs.writeFileSync(pending, JSON.stringify(settings));
  assert.throws(() => sourceStart(root, env), /尚未完成/);
  const activating = { ...env, SUGRID_SOURCE_ACTIVATION: ready };
  const args = sourceStart(root, activating);
  assert.equal(activating.INVENTORY_DB_PATH, path.join(data, 'workspace-qa.db'));
  fs.renameSync(pending, ready);
  assert.deepEqual(sourceStart(root, env), args);
  assert.equal(env.INVENTORY_DB_PATH, activating.INVENTORY_DB_PATH);
  assert.equal(env.SESSION_COOKIE_SECURE, 'false');
  assert.equal(env.INVENTORY_TEST_MODE, '1');
  assert.deepEqual(args, ['--hostname', '127.0.0.1', '--port', '3567']);
  fs.writeFileSync(ready, JSON.stringify({ ...settings, testMode: false }));
  assert.throws(() => sourceStart(root, env), /正式库/);
});

test('the health probe can open a pending copy without unlocking business requests', async t => {
  const { root, database } = fixture(t);
  process.env.INVENTORY_DB_PATH = database;
  process.env.SUGRID_SOURCE_ACTIVATION = path.join(root, 'ready');
  const { getDatabase } = await import('../src/lib/db.ts');
  const connection = getDatabase({ healthCheck: true });
  try {
    assert.throws(() => getDatabase(), /核对升级数据/);
    fs.writeFileSync(process.env.SUGRID_SOURCE_ACTIVATION, '{}');
    assert.equal(getDatabase(), connection);
  } finally {
    connection.close();
  }
});
