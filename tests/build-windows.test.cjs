'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { validatePath, candidateMetadata } = require('../scripts/build-windows.cjs');

test('Windows candidate excludes private data, environment files and ambiguous Windows paths', () => {
  for (const name of ['data/a', 'Backups/private.json', '.env.production', '../escape', 'a\\b', 'a/NUL.js',
    'a.js:stream', 'nested/app.DB-wal', 'a.sqlite3-journal', 'old.log', 'signing.pem', 'x/secret.key']) {
    assert.throws(() => validatePath(name), name);
  }
  validatePath('node_modules/exceljs/lib/doc/data-validation.js');
});

test('Windows upgrade manifest reconciles schema range, native module, web assets and sorted file hashes', t => {
  const runtime = fs.mkdtempSync(path.join(os.tmpdir(), 'sugrid-runtime-'));
  t.after(() => fs.rmSync(runtime, { recursive: true, force: true }));
  fs.cpSync(path.resolve(__dirname, '../scripts'), path.join(runtime, 'scripts'), { recursive: true });
  const native = 'node_modules/better-sqlite3/build/Release/better_sqlite3.node';
  for (const name of ['node.exe', 'server.js', 'public/brand/songcheng-logo.svg', '.next/BUILD_ID',
    '.next/static/app.css', '.next/static/app.js', native]) {
    const file = path.join(runtime, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'qa');
  }
  const commit = 'a'.repeat(40);
  const info = candidateMetadata(runtime, commit);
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
  assert.throws(() => candidateMetadata(runtime, commit), /better_sqlite3/);
});
