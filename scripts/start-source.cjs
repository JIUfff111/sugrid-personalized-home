'use strict';

const fs = require('node:fs');
const path = require('node:path');

function sourceStart(root, env, args = []) {
  const data = path.join(root, 'data');
  const ready = path.join(data, 'source.json');
  const pending = path.join(data, 'source-pending.json');
  if (fs.existsSync(path.join(data, 'source-managed.json'))) {
    throw new Error('此目录已交给服务器管理器，请在管理器核对接管结果并启动库存系统。');
  }
  const activating = env.SUGRID_SOURCE_ACTIVATION === ready;
  if (!activating && !fs.existsSync(ready)) {
    if (fs.existsSync(pending) || fs.existsSync(path.join(data, 'upgrade-report.json'))) {
      throw new Error('首次切换尚未完成或配置缺失，请核对升级记录后再启动');
    }
    return ['--hostname', '127.0.0.1', '--port', '3118', ...args];
  }

  const config = JSON.parse(fs.readFileSync(activating ? pending : ready, 'utf8'));
  const { hostname, port, testMode, cookieSecure } = config;
  if (typeof hostname !== 'string' || !hostname || !Number.isInteger(port) || port < 1 || port > 65535 ||
      typeof testMode !== 'boolean' || !['', 'true', 'false', '1', '0'].includes(cookieSecure)) {
    throw new Error('请核对 data/source.json 中的升级配置');
  }
  if (env.INVENTORY_TEST_MODE === '1' && !testMode) throw new Error('测试进程禁止连接正式库');

  // A shell used to run the old site can still point at the old, even already V45, database.
  env.INVENTORY_DB_PATH = path.join(data, testMode ? 'workspace-qa.db' : 'inventory.db');
  env.INVENTORY_TEST_MODE = testMode ? '1' : '0';
  env.SESSION_COOKIE_SECURE = cookieSecure;
  return ['--hostname', hostname, '--port', String(port), ...args];
}

if (require.main === module) {
  const activation = process.env.SUGRID_SOURCE_ACTIVATION;
  if (activation) {
    if (!process.connected) throw new Error('升级进程连接已失效');
    process.once('disconnect', () => {
      if (!fs.existsSync(activation)) process.exit(1);
    });
  }
  const args = sourceStart(path.resolve(__dirname, '..'), process.env, process.argv.slice(2));
  const cli = require.resolve('next/dist/bin/next');
  // Keep the server in this process so Ctrl+C and upgrade rollback own exactly one PID.
  process.argv = [process.execPath, cli, 'start', ...args];
  require(cli);
}

module.exports = { sourceStart };
