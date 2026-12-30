'use strict';

const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { minimumVersion, targetVersion } = require('./migrate-inventory.cjs');

const root = path.resolve(__dirname, '..');
const migrationFiles = [
  'init-db.js', 'initialize-inventory.cjs', 'migrate-inventory.cjs', 'database.cjs', 'builtin-sku-seed.cjs',
  'sku-catalog/builtin-sku-catalog.json', 'sku-catalog/normalize-options.cjs',
  'sku-catalog/manual-options.cjs', 'sku-catalog/config-variant-aliases.cjs',
];

function revision() {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
  if (git('status', '--porcelain', '--', '.', ':(exclude)next-env.d.ts')) {
    throw new Error('请在干净的提交上构建 Windows 候选包');
  }
  return git('rev-parse', 'HEAD');
}

function validatePath(name) {
  const parts = name.split('/');
  if (/^(data|backups|\.tmp)$/i.test(parts[0]) || parts.some(part =>
    !part || /[\\:<>"|?*\p{Cc}]|[. ]$/u.test(part) || /^\.env($|\.)/i.test(part) ||
    /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])($|\.)/i.test(part) ||
    /\.(db|sqlite3?)(-wal|-shm|-journal)?$|\.(log|pem|pfx|key|p12|bak)$/i.test(part))) {
    throw new Error(`候选包包含不可发布的路径 ${name}`);
  }
}

// Turbopack aliases external packages under .next/node_modules. Materialize only
// those aliases which resolve to the matching dependency inside this build.
function checkBuildLink(standalone, file) {
  if (!fs.lstatSync(file).isSymbolicLink()) return;
  const relative = path.relative(standalone, file).split(path.sep).join('/');
  const alias = /^\.next\/node_modules\/(.+)-[a-f0-9]{16}$/.exec(relative);
  if (!alias || fs.realpathSync(file) !== path.join(standalone, 'node_modules', alias[1])) {
    throw new Error(`运行包不支持链接 ${file}`);
  }
}

function candidateMetadata(runtime, commitSha) {
  const files = [];
  const paths = new Set();
  function collect(directory, prefix) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const name = prefix + entry.name;
      validatePath(name);
      const filename = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        collect(filename, `${name}/`);
        continue;
      }
      if (!entry.isFile() || paths.has(name.toLowerCase())) throw new Error(`候选包文件异常 ${name}`);
      paths.add(name.toLowerCase());
      const bytes = fs.readFileSync(filename);
      files.push({ path: `inventory/${name}`, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
    }
  }
  collect(runtime, '');
  files.sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)));
  for (const name of ['server.js', 'node.exe', '.next/BUILD_ID', 'public/brand/songcheng-logo.svg',
    'node_modules/better-sqlite3/prebuilds/win32-x64.node', ...migrationFiles.map(file => `scripts/${file}`)]) {
    if (!paths.has(name.toLowerCase())) throw new Error(`候选包缺少 ${name}`);
  }
  for (const extension of ['.js', '.css']) {
    if (!files.some(file => file.path.startsWith('inventory/.next/static/') && file.path.endsWith(extension))) {
      throw new Error(`候选包缺少 ${extension} 静态资源`);
    }
  }
  const source = fs.readFileSync(path.join(runtime, 'scripts/database.cjs'), 'utf8');
  const versions = Array.from(source.matchAll(/\bmigrate(?:WithoutForeignKeys)?\(\s*(\d+)\s*,/g), match => Number(match[1]));
  if (versions.at(-1) !== targetVersion || versions.some((value, index) => index && value <= versions[index - 1])) {
    throw new Error('迁移版本与运行包不一致');
  }
  return {
    formatVersion: 1, product: 'sugrid-inventory', commitSha, platform: 'windows-x64', minUpdaterProtocol: 2,
    databaseSchemaVersion: targetVersion, minSupportedDatabaseSchemaVersion: minimumVersion, files,
  };
}

function build() {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('请在 Windows x64 上构建');
  const commitSha = revision();
  // Use the same bundler as the source deployment. Turbopack can fail creating NTFS junctions.
  execFileSync(process.execPath, [require.resolve('next/dist/bin/next'), 'build', '--webpack'], {
    cwd: root, env: { ...process.env, SUGRID_WINDOWS_BUILD: '1' }, stdio: 'inherit', windowsHide: true,
  });
  const output = path.join(root, 'build');
  fs.mkdirSync(output, { recursive: true });
  const candidate = fs.mkdtempSync(path.join(output, 'windows-'));
  const runtime = path.join(candidate, 'inventory');
  const standalone = path.join(root, '.next/standalone');
  function copy(from, to) {
    const destination = path.join(runtime, to);
    fs.cpSync(path.join(root, from), destination, {
      recursive: true, dereference: true,
      filter(file) {
        checkBuildLink(standalone, file);
        const name = path.relative(path.join(root, from), file);
        if (name) validatePath(path.join(to, name).split(path.sep).join('/'));
        return true;
      },
    });
  }
  copy('.next/standalone', '');
  copy('.next/static', '.next/static');
  copy('public', 'public');
  for (const file of migrationFiles) copy(`scripts/${file}`, `scripts/${file}`);
  fs.copyFileSync(process.execPath, path.join(runtime, 'node.exe'));
  const metadata = candidateMetadata(runtime, commitSha);
  if (revision() !== commitSha) throw new Error('构建期间源码发生变化');
  const bytes = Buffer.from(JSON.stringify(metadata, null, 2));
  fs.writeFileSync(path.join(candidate, 'candidate.json'), bytes, { flag: 'wx' });
  console.log('提交', commitSha, 'candidate.json SHA256', createHash('sha256').update(bytes).digest('hex'));
  console.log(`Windows x64 未签名升级候选包 ${candidate}，数据库 ${minimumVersion}–${targetVersion}，共 ${metadata.files.length} 个文件`);
}

if (require.main === module) build();

module.exports = { validatePath, candidateMetadata, checkBuildLink };
