'use strict';

// This file also runs on its own from the legacy checkout, before npm ci.
const { execFileSync, execSync, spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { parseArgs } = require('node:util');

const repository = 'https://github.com/JIUfff111/sugrid-personalized-home.git';
const branch = 'rebuild/frontend-core';
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));

function legacySettings(root, options) {
  const packageInfo = json(path.join(root, 'package.json'));
  if (packageInfo.scripts?.start !== 'node scripts/start-standalone.mjs' ||
      !fs.existsSync(path.join(root, 'scripts/start-standalone.mjs'))) {
    throw new Error('请从原库存项目根目录运行，或用 --source 指定该目录');
  }

  // Resolve dotenv expansion and precedence exactly as the old npm start did.
  // Avoid passing arbitrary legacy .env keys to npm, Git or the new server.
  const settings = JSON.parse(execFileSync(process.execPath, ['-e', String.raw`
    delete process.env.__NEXT_PROCESSED_ENV;
    process.env.NODE_ENV = 'production';
    const config = require('@next/env').loadEnvConfig(process.cwd(), false, {
      info() {}, error() { throw new Error('请核对旧项目环境配置'); }
    }).combinedEnv;
    process.stdout.write(JSON.stringify({
      database: config.INVENTORY_DB_PATH?.trim() || 'data/inventory.db',
      testMode: config.INVENTORY_TEST_MODE === '1',
      cookieSecure: config.SESSION_COOKIE_SECURE?.trim().toLowerCase() || '',
      hostname: config.HOSTNAME || '0.0.0.0',
      port: config.PORT || '3000'
    }));
  `], { cwd: root, encoding: 'utf8', windowsHide: true }));

  const database = fs.realpathSync(path.resolve(root, settings.database));
  if (!fs.statSync(database).isFile() || /-(wal|shm|journal)$/i.test(database) ||
      settings.testMode !== /-qa\.db$/i.test(database)) {
    throw new Error('请核对原库文件、INVENTORY_DB_PATH 和测试环境标记');
  }
  const hostname = options.hostname ?? settings.hostname;
  const port = options.port ?? settings.port;
  if ((!net.isIP(hostname) && !/^[a-z0-9][a-z0-9.-]*$/i.test(hostname)) ||
      !/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error('请核对 --hostname 和 --port');
  }
  if (!['', '0', '1', 'true', 'false'].includes(settings.cookieSecure)) {
    throw new Error('请核对旧项目 SESSION_COOKIE_SECURE');
  }
  return { database, config: { hostname, port: Number(port), testMode: settings.testMode, cookieSecure: settings.cookieSecure } };
}

function checkPort({ hostname, port }) {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', error => reject(new Error('无法使用 ' + hostname + ':' + port + '（' + error.code +
      '）。请先用 Ctrl+C 停止原服务，核对端口后再执行。')));
    probe.listen({ host: hostname, port, exclusive: true }, () => probe.close(resolve));
  });
}

function buildWorkspace(target, local, env, config) {
  const run = { cwd: target, env, stdio: 'inherit', windowsHide: true };
  const origin = local ? path.resolve(__dirname, '..') : repository;
  execFileSync('git', ['clone', '--single-branch', '--branch', branch, '--no-local', '--', origin, '.'], run);
  const data = path.join(target, 'data');
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(data, 'source-pending.json'), JSON.stringify(config, null, 2), { flag: 'wx', flush: true });
  if (local) execFileSync('git', ['remote', 'set-url', 'origin', repository], run);
  if (json(path.join(target, 'package.json')).scripts.start !== 'node scripts/start-source.cjs') {
    throw new Error('拉取的版本尚未包含命令行切换入口，请核对新版分支');
  }
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { ...run, stdio: 'pipe', encoding: 'utf8' }).trim();
  console.log('新版提交', commit);
  execSync('npm ci --include=dev --prefer-offline --no-audit --no-fund', run);
  execSync('npm run build', run);
  // This is a new, exclusively created clone. Next generates different dev/build type imports.
  execFileSync('git', ['restore', '--', 'next-env.d.ts'], run);
  return commit;
}

function watchSource(Database, filename) {
  const file = fs.statSync(filename, { bigint: true });
  const db = new Database(filename, { readonly: true, fileMustExist: true });
  const version = db.pragma('data_version', { simple: true });
  function verify() {
    const current = fs.statSync(filename, { bigint: true });
    if (current.dev !== file.dev || current.ino !== file.ino ||
        db.pragma('data_version', { simple: true }) !== version) {
      throw new Error('切换期间原库被替换或出现新写入，请停写后重新迁移');
    }
  }
  return {
    verify,
    publish(pending, ready) {
      // An uncommitted writer is invisible to data_version. Hold the write reservation
      // just across the last read and the atomic link, without modifying any source rows.
      const lock = new Database(filename, { fileMustExist: true, timeout: 0 });
      try {
        lock.exec('BEGIN IMMEDIATE');
        verify();
        fs.linkSync(pending, ready);
      } catch (error) {
        if (error.code === 'SQLITE_BUSY') throw new Error('原库仍有写入事务，请停止旧版写入后再试');
        throw error;
      } finally {
        lock.close();
      }
    },
    close() { db.close(); },
  };
}

function serverAddress({ hostname, port }) {
  const host = hostname === '0.0.0.0' ? '127.0.0.1' : hostname === '::' ? '::1' : hostname;
  return 'http://' + (net.isIPv6(host) ? '[' + host + ']' : host) + ':' + port;
}

async function checkServer(address, instance) {
  const request = route => fetch(new URL(route, address), { redirect: 'error', signal: AbortSignal.timeout(5000) });
  const response = await request('/api/health');
  if (!response.ok) throw new Error('健康检查失败，HTTP ' + response.status);
  const health = await response.json();
  if (health.serviceInstance !== instance || health.status !== 'ok' || health.database !== 'ready') {
    throw new Error('新版进程身份或数据库健康状态不符');
  }
  const login = await request('/login');
  const html = await login.text();
  const assets = new Set([...html.matchAll(/(?:src|href)="(\/_next\/static\/[^" ]+?\.(?:js|css)(?:\?[^" ]*)?)"/g)]
    .map(match => match[1]));
  if (!login.ok || !['.css', '.js'].every(extension => [...assets].some(file => file.includes(extension)))) {
    throw new Error('新版登录页或静态资源清单无效');
  }
  for (const asset of assets) {
    const file = await request(asset);
    if (!file.ok || !(await file.arrayBuffer()).byteLength) throw new Error('新版静态资源读取失败');
  }
}

async function waitForServer(child, address, instance) {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode) throw new Error('新版进程在启动期间退出');
    try {
      await checkServer(address, instance);
      return;
    } catch (error) {
      if (error.cause?.code !== 'ECONNREFUSED') throw error;
    }
    await delay(250);
  }
  throw new Error('新版启动超时');
}

function failedDirectory(target, identity) {
  const current = fs.lstatSync(target, { bigint: true });
  if (!current.isDirectory() || current.dev !== identity.dev || current.ino !== identity.ino) {
    throw new Error('目标目录已发生变化，请先核对现场');
  }
  const failed = target + '.failed-' + randomUUID();
  fs.renameSync(target, failed);
  return failed;
}

async function upgrade(options) {
  const root = fs.realpathSync(options.source || '.');
  const target = root + '-workspace';
  const { database, config } = legacySettings(root, options);
  console.log('原库', database, '\n新版目录', target, '\n监听', config.hostname + ':' + config.port);
  if (fs.existsSync(target)) {
    const next = fs.existsSync(path.join(target, 'data/source.json'))
      ? '请核对升级报告，后续在已切换的目录执行 npm start'
      : '请检查未完成的升级和进程，确认停服并保留改名后的现场再重试';
    throw new Error('新版目录已经存在。' + next);
  }
  await checkPort(config);
  const env = { ...process.env };
  for (const key of ['INVENTORY_DB_PATH', 'INVENTORY_TEST_MODE', 'SUGRID_WINDOWS_BUILD',
    'SUGRID_SOURCE_ACTIVATION', '__NEXT_PROCESSED_ENV', 'NEXT_DIST_DIR', 'NODE_ENV']) delete env[key];

  fs.mkdirSync(target);
  const identity = fs.lstatSync(target, { bigint: true });
  const data = path.join(target, 'data');
  const pending = path.join(data, 'source-pending.json');
  const ready = path.join(data, 'source.json');
  const destination = path.join(data, config.testMode ? 'workspace-qa.db' : 'inventory.db');
  let child;
  let exited;
  let source;
  let cancelled = false;
  let committed = false;
  function stop() {
    cancelled = true;
    if (child && child.exitCode === null && !child.signalCode) child.kill();
  }

  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    console.log('正在准备独立工作目录并构建新版…');
    const commit = buildWorkspace(target, options.local, env, config);
    await checkPort(config);
    if (cancelled) throw new Error('升级已取消');
    const { migrateInventory } = require(path.join(target, 'scripts/migrate-inventory.cjs'));
    const Database = require(require.resolve('better-sqlite3', { paths: [target] }));
    source = watchSource(Database, database);
    console.log('正在备份并核对库存、单据、流水及金额…');
    const result = await migrateInventory(database, destination, { backup: true });
    source.verify();
    if (cancelled) throw new Error('升级已取消');
    const report = { ...result, commit, source: database, destination, migratedAt: new Date().toISOString() };
    fs.writeFileSync(path.join(data, 'upgrade-report.json'), JSON.stringify(report, null, 2), { flag: 'wx', flush: true });
    const instance = randomUUID();
    const address = serverAddress(config);
    child = spawn(process.execPath, ['scripts/start-source.cjs'], {
      cwd: target, stdio: ['inherit', 'inherit', 'inherit', 'ipc'], windowsHide: true,
      env: { ...env, SUGRID_SOURCE_ACTIVATION: ready, SUGRID_SERVICE_INSTANCE: instance },
    });
    exited = new Promise(resolve => {
      child.once('exit', (code, signal) => resolve({ code, signal }));
      child.once('error', error => resolve({ error }));
    });
    await waitForServer(child, address, instance);
    if (cancelled || child.exitCode !== null || child.signalCode) throw new Error('新版启动已中断');
    // The same atomic publication unlocks requests and makes future npm start use this copy.
    source.publish(pending, ready);
    committed = true;
    child.disconnect();
    source.close();
    source = null;
    fs.unlinkSync(pending);
    console.log('升级成功，数据库 V' + result.sourceVersion + ' → V' + result.targetVersion,
      '\n访问', address, '\n备份', path.join(data, result.backupFile),
      '\n核对报告', path.join(data, 'upgrade-report.json'), '\n以后进入', target, '执行 npm start。');
    const exit = await exited;
    if (!cancelled && (exit.error || exit.signal || exit.code !== 0)) {
      throw new Error('新版已开放写入，进程意外退出。请在新版目录核对日志并重新启动');
    }
  } catch (error) {
    if (!committed) {
      stop();
      if (exited) await exited;
      const failed = failedDirectory(target, identity);
      console.error('已回退到原目录和原库的停服状态。可在原目录执行 npm start。\n本次未启用的目录', failed);
    }
    throw error;
  } finally {
    source?.close();
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}

if (require.main === module) {
  const { values } = parseArgs({ options: {
    source: { type: 'string' }, hostname: { type: 'string' }, port: { type: 'string' },
    local: { type: 'boolean' }, help: { type: 'boolean' },
  } });
  if (values.help) {
    console.log('先停止旧版写入，在旧项目目录运行 node <脚本路径> [--source 旧目录] [--hostname 地址] [--port 端口] [--local]');
    console.log('默认从 GitHub 获取新版。--local 从脚本所在的新版 Git 仓库检出已提交的 rebuild/frontend-core。');
  } else {
    upgrade(values).catch(error => {
      console.error('升级命令退出。' + error.message);
      process.exitCode = 1;
    });
  }
}

module.exports = { legacySettings, checkPort, watchSource, serverAddress, checkServer, failedDirectory, upgrade };
