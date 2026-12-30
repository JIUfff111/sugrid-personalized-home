'use strict';

const assert = require('node:assert/strict');
const { createHash, generateKeyPairSync, verify } = require('node:crypto');
const JSZip = require('jszip');
const { packageWindows } = require('../scripts/package-windows.cjs');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { validatePath, candidateMetadata, checkBuildLink } = require('../scripts/build-windows.cjs');

test('source and standalone builds both avoid Turbopack junction creation on Windows', () => {
  const { scripts } = require('../package.json');
  assert.equal(scripts.build, 'next build --webpack');
  const builder = fs.readFileSync(require.resolve('../scripts/build-windows.cjs'), 'utf8');
  assert.match(builder, /'next\/dist\/bin\/next'\), 'build', '--webpack'/);
});

test('Windows candidate excludes private data, environment files and ambiguous Windows paths', () => {
  for (const name of ['data/a', 'Backups/private.json', '.env.production', '../escape', 'a\\b', 'a/NUL.js',
    'a.js:stream', 'nested/app.DB-wal', 'a.sqlite3-journal', 'old.log', 'signing.pem', 'x/secret.key']) {
    assert.throws(() => validatePath(name), name);
  }
  validatePath('node_modules/exceljs/lib/doc/data-validation.js');
});

test('only internal Next.js package aliases can be materialized in the Windows runtime', t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'sugrid-alias-'));
  const standalone = path.join(folder, 'standalone');
  const dependency = path.join(standalone, 'node_modules/better-sqlite3');
  const alias = path.join(standalone, '.next/node_modules/better-sqlite3-90e2652d1716b047');
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  fs.mkdirSync(path.dirname(alias), { recursive: true });
  fs.mkdirSync(dependency, { recursive: true });
  fs.symlinkSync(dependency, alias, 'junction');
  checkBuildLink(standalone, alias);
  fs.unlinkSync(alias);
  fs.symlinkSync(folder, alias, 'junction');
  assert.throws(() => checkBuildLink(standalone, alias), /链接/);
});

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sugrid-runtime-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const runtime = path.join(root, 'candidate', 'inventory');
  fs.cpSync(path.resolve(__dirname, '../scripts'), path.join(runtime, 'scripts'), { recursive: true });
  const native = 'node_modules/better-sqlite3/prebuilds/win32-x64.node';
  for (const name of ['node.exe', 'server.js', 'public/brand/songcheng-logo.svg', '.next/BUILD_ID',
    '.next/static/app.css', '.next/static/app.js', native]) {
    const file = path.join(runtime, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'qa');
  }
  const commit = 'a'.repeat(40);
  const info = candidateMetadata(runtime, commit);
  return { root, runtime, native, commit, info };
}

test('Windows upgrade manifest reconciles schema range, native module, web assets and sorted file hashes', t => {
  const { runtime, native, commit, info } = fixture(t);
  assert.deepEqual([info.commitSha, info.minUpdaterProtocol, info.minSupportedDatabaseSchemaVersion, info.databaseSchemaVersion],
    [commit, 2, 36, 45]);
  const paths = info.files.map(file => file.path);
  assert.deepEqual(paths, [...paths].sort());
  assert.deepEqual(info.files.find(file => file.path === 'inventory/server.js'), {
    path: 'inventory/server.js', size: 2, sha256: createHash('sha256').update('qa').digest('hex'),
  });
  fs.appendFileSync(path.join(runtime, 'scripts/database.cjs'), '\nmigrate(46,');
  assert.throws(() => candidateMetadata(runtime, commit), /迁移版本/);
  fs.unlinkSync(path.join(runtime, native));
  assert.throws(() => candidateMetadata(runtime, commit), /win32-x64.node/);
});

test('a signed Windows release binds the checked artifact, pinned key, version and migration range', async t => {
  const { root, runtime, commit, info } = fixture(t);
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const env = {
    SUGRID_INVENTORY_SIGNING_KEY_PKCS8_B64: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
    SUGRID_INVENTORY_VERIFY_KEY_HEX: publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex'),
  };
  const directory = path.dirname(runtime);
  const output = path.join(root, 'release.zip');
  const json = JSON.stringify(info);
  fs.writeFileSync(path.join(directory, 'candidate.json'), json);
  const digest = createHash('sha256').update(json).digest('hex');
  const options = { directory, output, commit, digest, version: '1.2.3' };
  await assert.rejects(packageWindows({ ...options, output: path.join(directory, 'package.zip') }, env), /候选目录之外/);
  await assert.rejects(packageWindows({ ...options, version: '1.2.3-dev' }, env), /版本号/);
  await assert.rejects(packageWindows({ ...options, commit: 'b'.repeat(40) }, env), /指定提交/);
  await assert.rejects(packageWindows({ ...options, digest: '0'.repeat(64) }, env), /摘要/);
  await assert.rejects(packageWindows(options, { ...env, SUGRID_INVENTORY_VERIFY_KEY_HEX: '0'.repeat(64) }), /公钥/);
  assert.equal(fs.existsSync(output), false);
  const result = await packageWindows(options, env);
  const packed = fs.readFileSync(output);
  assert.equal(result.sha256, createHash('sha256').update(packed).digest('hex'));
  const zip = await JSZip.loadAsync(packed, { checkCRC32: true });
  const bytes = await zip.file('manifest.json').async('nodebuffer');
  const signature = Buffer.from(await zip.file('manifest.sig').async('string'), 'base64');
  assert.ok(verify(null, bytes, publicKey, signature));
  assert.deepEqual(JSON.parse(bytes), { ...info, version: '1.2.3' });
  assert.equal(Object.keys(zip.files).length, info.files.length + 2);
  for (const file of info.files) {
    const body = await zip.file(file.path).async('nodebuffer');
    assert.equal(createHash('sha256').update(body).digest('hex'), file.sha256);
  }
  await assert.rejects(packageWindows(options, env), { code: 'EEXIST' });
  fs.appendFileSync(path.join(runtime, 'server.js'), 'changed');
  await assert.rejects(packageWindows(options, env), /文件清单/);
  assert.deepEqual(fs.readFileSync(output), packed);
});
