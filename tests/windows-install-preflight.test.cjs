'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { spawn, spawnSync } = require('node:child_process');
const test = require('node:test');

const executable = process.platform === 'win32' ? 'pwsh.exe' : 'pwsh';
const availability = spawnSync(executable, ['-NoProfile', '-NonInteractive', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' });
const options = { skip: process.platform !== 'win32' && availability.error?.code === 'ENOENT' };
const source = path.resolve(__dirname, '../scripts/verify-windows-install.ps1');
const companionSource = path.resolve(__dirname, '../scripts/verify-windows-install.cjs');

function loadCompanion({ network = net, childProcess = require('node:child_process') } = {}) {
  const context = {
    module: { exports: {} }, Buffer, console, Date, setTimeout, clearTimeout,
    require(name) {
      if (name === 'node:net') return network;
      if (name === 'node:child_process') return childProcess;
      if (name === 'node:sqlite') return {};
      return require(name);
    },
  };
  vm.runInNewContext(fs.readFileSync(companionSource, 'utf8'), context, { filename: companionSource });
  return context.module.exports;
}

class FixtureSocket extends EventEmitter {
  writes = [];
  destroyed = false;

  write(request, callback) {
    this.writes.push(request);
    if (this.writeException) throw this.writeException;
    callback(this.writeError);
    return true;
  }

  destroy() {
    this.destroyed = true;
    this.emit('close');
    return this;
  }

}

function pipeFixture(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const sockets = [];
  const companion = loadCompanion({ network: { connect() {
    const socket = new FixtureSocket();
    sockets.push(socket);
    return socket;
  } } });
  return { ...companion, sockets };
}

function runPowerShell(code, input = {}) {
  const result = spawnSync(executable, ['-NoProfile', '-NonInteractive', '-Command', code], {
    input: JSON.stringify({ source, ...input }), encoding: 'utf8', windowsHide: true, timeout: 30000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout.replace(/^\uFEFF/, '').trim());
}

const parseSource = String.raw`
$ErrorActionPreference = 'Stop'
$fixture = [Console]::In.ReadToEnd() | ConvertFrom-Json
$tokens = $null
$errors = $null
$ast = [Management.Automation.Language.Parser]::ParseFile($fixture.source, [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw ($errors.Message -join [Environment]::NewLine) }
`;

test('Windows installation preflight has valid PowerShell syntax without running its guarded entry point', options, () => {
  assert.deepEqual(runPowerShell(parseSource + '\n@{ syntax = "valid" } | ConvertTo-Json -Compress'), { syntax: 'valid' });
});

for (const count of [1, 2]) {
  test(`Windows installation selects one executable from ${count} Node application paths and invokes a path containing spaces`, options, t => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'sugrid-node-path '));
    t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
    const first = path.join(folder, 'selected node.ps1');
    const second = path.join(folder, 'other node.ps1');
    fs.writeFileSync(first, "param([string]$p)\nWrite-Output '24'\n");
    fs.writeFileSync(second, "param([string]$p)\nWrite-Output '23'\n");
    const code = parseSource + String.raw`
$assignments = @($ast.FindAll({ param($entry)
    $entry -is [Management.Automation.Language.AssignmentStatementAst] -and
    $entry.Left -is [Management.Automation.Language.VariableExpressionAst] -and
    $entry.Left.VariablePath.UserPath -eq 'node'
}, $true))
if ($assignments.Count -ne 1) { throw 'Expected one Node executable selection' }
function Get-Command {
    [CmdletBinding()]
    param([string]$Name, [string]$CommandType)
    if ($Name -ne 'node.exe' -or $CommandType -ne 'Application') { throw 'Unexpected executable query' }
    foreach ($candidate in $fixture.paths) { [pscustomobject]@{ Source = $candidate } }
}
. ([scriptblock]::Create($assignments[0].Extent.Text))
$major = & $node -p 'process.versions.node.split(".")[0]'
@{ selected = $node; selectedType = $node.GetType().FullName; major = $major } | ConvertTo-Json -Compress
`;
    assert.deepEqual(runPowerShell(code, { paths: [first, second].slice(0, count) }), {
      selected: first, selectedType: 'System.String', major: '24',
    });
  });
}

test('Updater pipe retries absent and busy listeners before sending its request once', async t => {
  const { pipe, sockets } = pipeFixture(t);
  const result = pipe('install', { packagePath: 'fixture.zip' });
  for (const code of ['ENOENT', 'EBUSY']) {
    sockets.at(-1).emit('error', Object.assign(new Error(code), { code }));
    t.mock.timers.tick(25);
  }
  sockets[0].emit('connect');
  sockets[0].emit('close');
  sockets[2].emit('connect');
  assert.deepEqual(sockets.map(socket => socket.writes.length), [0, 0, 1]);
  assert.deepEqual(JSON.parse(sockets[2].writes[0]), { id: 1, command: 'install', packagePath: 'fixture.zip' });
  sockets[2].emit('data', Buffer.from('{"id":1,"ok":true,'));
  sockets[2].emit('data', Buffer.from('"result":{"operationId":"fixture-operation"}}\n'));
  assert.equal((await result).operationId, 'fixture-operation');
  t.mock.timers.tick(150000);
  assert.equal(sockets.length, 3);
  assert.ok(sockets.every(socket => socket.destroyed));
});

for (const code of ['ENOENT', 'EBUSY', 'ECONNRESET']) {
  test(`Updater pipe never replays a connected request after ${code}`, async t => {
    const { pipe, sockets } = pipeFixture(t);
    const result = assert.rejects(pipe('install'), { message: code });
    sockets[0].emit('connect');
    sockets[0].emit('error', Object.assign(new Error(code), { code }));
    await result;
    t.mock.timers.tick(150000);
    assert.equal(sockets.length, 1);
    assert.equal(sockets[0].writes.length, 1);
    assert.equal(sockets[0].destroyed, true);
  });
}

for (const failure of ['writeError', 'writeException']) {
  test(`Updater pipe never replays a request after ${failure}`, async t => {
    const { pipe, sockets } = pipeFixture(t);
    const result = assert.rejects(pipe('install'), /fixture write failure/);
    sockets[0][failure] = new Error('fixture write failure');
    sockets[0].emit('connect');
    await result;
    t.mock.timers.tick(150000);
    assert.equal(sockets.length, 1);
    assert.equal(sockets[0].writes.length, 1);
  });
}

test('Updater pipe stops permanently missing listeners at its connection deadline', async t => {
  const { pipe, sockets } = pipeFixture(t);
  const result = assert.rejects(pipe('install'), /connection timed out/);
  for (let attempt = 0; attempt < 80; attempt++) {
    sockets.at(-1).emit('error', Object.assign(new Error('not yet listening'), { code: 'ENOENT' }));
    t.mock.timers.tick(25);
  }
  await result;
  assert.equal(sockets.length, 80);
  assert.ok(sockets.every(socket => socket.destroyed && socket.writes.length === 0));
  t.mock.timers.tick(150000);
  assert.equal(sockets.length, 80);
});

test('Updater pipe bounds a connection that emits no events', async t => {
  const { pipe, sockets } = pipeFixture(t);
  const result = assert.rejects(pipe('install'), /connection timed out/);
  t.mock.timers.tick(2000);
  await result;
  assert.equal(sockets.length, 1);
  assert.equal(sockets[0].destroyed, true);
  assert.equal(sockets[0].writes.length, 0);
});

test('Updater pipe immediately rejects a permanent connection error', async t => {
  const { pipe, sockets } = pipeFixture(t);
  const result = assert.rejects(pipe('install'), /access denied/);
  sockets[0].emit('error', Object.assign(new Error('access denied'), { code: 'EACCES' }));
  await result;
  t.mock.timers.tick(150000);
  assert.equal(sockets.length, 1);
  assert.equal(sockets[0].writes.length, 0);
});

for (const fixture of [
  { name: 'rejected response', response: '{"id":1,"ok":false,"error":"denied"}\n', error: /Updater rejected install: denied/ },
  { name: 'mismatched response ID', response: '{"id":2,"ok":true}\n', error: /ID mismatch/ },
  { name: 'invalid JSON', response: '{invalid}\n', error: /JSON/ },
  { name: 'ended partial response', response: '{"id":1', event: 'end', error: /incomplete/ },
  { name: 'closed partial response', response: '{"id":1', event: 'close', error: /incomplete/ },
  { name: 'closed empty response', response: '', event: 'close', error: /incomplete/ },
  { name: 'unterminated response', response: '{"id":1,"ok":true}', timeout: true, error: /pipe timed out/ },
  { name: 'oversized response', response: 'x'.repeat(4 * 1024 * 1024 + 1), error: /exceeded limit/ },
]) {
  test(`Updater pipe rejects ${fixture.name} without replay`, async t => {
    const { pipe, sockets } = pipeFixture(t);
    const result = assert.rejects(pipe('install'), fixture.error);
    sockets[0].emit('connect');
    sockets[0].emit('data', Buffer.from(fixture.response));
    if (fixture.event) sockets[0].emit(fixture.event);
    if (fixture.timeout) t.mock.timers.tick(150000);
    await result;
    t.mock.timers.tick(150000);
    assert.equal(sockets.length, 1);
    assert.equal(sockets[0].writes.length, 1);
    assert.equal(sockets[0].destroyed, true);
  });
}

function identityProbe(expectedProcessId) {
  let script;
  const companion = loadCompanion({ childProcess: { spawnSync(_file, args) {
    script = args.at(-1);
    return { status: 0, stdout: String(expectedProcessId) };
  } } });
  companion.verifyPipeIdentity(expectedProcessId);
  return script;
}

async function runIdentityProbe(t, script, respond) {
  const name = 'sugrid-preflight-test-' + process.pid + '-' + crypto.randomUUID();
  const connections = [];
  const requests = [];
  const server = net.createServer(socket => {
    connections.push(socket);
    let input = '';
    socket.on('error', () => {});
    socket.on('data', bytes => {
      input += bytes.toString('utf8');
      const newline = input.indexOf('\n');
      if (newline < 0) return;
      const request = JSON.parse(input.slice(0, newline));
      requests.push(request);
      respond(socket, request);
    });
  });
  t.after(async () => {
    for (const socket of connections) socket.destroy();
    await new Promise(resolve => server.close(resolve));
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen('\\\\.\\pipe\\' + name, resolve);
  });
  const child = spawn(executable, ['-NoProfile', '-NonInteractive', '-Command', script.replaceAll('SUGRIDInventoryUpdater-v1', name)], {
    windowsHide: true, timeout: 15000,
  });
  t.after(() => child.kill());
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', bytes => { stdout += bytes.toString('utf8'); });
  child.stderr.on('data', bytes => { stderr += bytes.toString('utf8'); });
  const status = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  return { status, stdout: stdout.trim(), stderr, requests, connections };
}

const identityOptions = { skip: process.platform !== 'win32' || options.skip };

test('Windows pipe PID probe completes read-only status on its authenticated handle', identityOptions, async t => {
  const result = await runIdentityProbe(t, identityProbe(process.pid), (socket, request) => {
    socket.write('{"id":' + request.id + ',"ok":true,');
    socket.end('"result":{"canManage":true}}\n');
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(Number(result.stdout), process.pid);
  assert.deepEqual(result.requests, [{ id: 1, command: 'status' }]);
  assert.equal(result.connections.length, 1);
});

test('Windows pipe PID probe rejects another process before sending a request', identityOptions, async t => {
  const result = await runIdentityProbe(t, identityProbe(process.pid + 1), () => assert.fail('Unauthenticated pipe received a request'));
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /PID differs from SCM/);
  assert.equal(result.requests.length, 0);
});

for (const fixture of [
  { name: 'denied status', response: '{"id":1,"ok":false}\n', error: /rejected identity status/ },
  { name: 'wrong response ID', response: '{"id":2,"ok":true}\n', error: /response ID mismatch/ },
  { name: 'incomplete response', response: '{"id":1', error: /response was incomplete/ },
]) {
  test(`Windows pipe PID probe rejects ${fixture.name}`, identityOptions, async t => {
    const result = await runIdentityProbe(t, identityProbe(process.pid), socket => socket.end(fixture.response));
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, fixture.error);
    assert.equal(result.requests.length, 1);
    assert.equal(result.connections.length, 1);
  });
}

test('Windows pipe PID probe bounds an unanswered status request', identityOptions, async t => {
  const script = identityProbe(process.pid);
  assert.match(script, /CancellationTokenSource\]::new\(10000\)/);
  const result = await runIdentityProbe(t, script.replace('CancellationTokenSource]::new(10000)', 'CancellationTokenSource]::new(100)'), () => {});
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /cancel/i);
  assert.equal(result.requests.length, 1);
});
