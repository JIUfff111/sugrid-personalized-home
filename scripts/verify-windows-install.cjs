'use strict';

// Launched by verify-windows-install.ps1 after its hosted-runner and empty-target guards.
// Credentials exist only in this process, API requests, and the protected database.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const baseUrl = 'http://127.0.0.1:3000';
const pipeName = '\\\\.\\pipe\\SUGRIDInventoryUpdater-v1';
const events = [];
const secrets = new Set();
let configuration;
let step = 'read-configuration';
let cookie = '';
let requestSequence = 0;
let exportDirectory;
const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
const quotePowerShell = value => "'" + String(value).replaceAll("'", "''") + "'";

function event(name, details = {}) {
  events.push({ at: new Date().toISOString(), step: name, ...details });
  console.log(name);
}

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function sanitize(error) {
  let message = String(error?.message || error);
  for (const secret of secrets) message = message.replaceAll(secret, '[redacted]');
  return message.replace(/scrypt\$[^\s"']+/g, '[credential]').slice(0, 2000);
}

function powershell(code) {
  const result = spawnSync('pwsh.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop'; " + code], {
    encoding: 'utf8', windowsHide: true, timeout: 360000, maxBuffer: 8 * 1024 * 1024,
  });
  check(!result.error && result.status === 0, 'Windows operation failed: ' + sanitize(result.error || result.stderr || 'exit ' + result.status));
  return result.stdout.trim();
}

function verifyDescription(description, expectedVersion, expectedCommit, expectedSchema) {
  const bytes = Buffer.from(description.manifest, 'base64');
  const text = Buffer.from(description.signature, 'base64').toString('utf8');
  check(!/[\r\n]/.test(text) && /^[A-Za-z0-9+/]{86}==$/.test(text), 'Invalid release signature encoding');
  const signature = Buffer.from(text, 'base64');
  check(signature.toString('base64') === text, 'Noncanonical release signature');
  const publicKey = crypto.createPublicKey({ key: Buffer.concat([
    Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(configuration.verifyKeyHex, 'hex'),
  ]), format: 'der', type: 'spki' });
  check(crypto.verify(null, bytes, publicKey, signature), 'The raw release manifest signature is invalid');
  const manifest = JSON.parse(bytes.toString('utf8'));
  assert.deepEqual(Object.keys(manifest).sort(), ['commitSha', 'databaseSchemaVersion', 'files', 'formatVersion',
    'minSupportedDatabaseSchemaVersion', 'minUpdaterProtocol', 'platform', 'product', 'version'].sort());
  check(manifest.formatVersion === 1 && manifest.product === 'sugrid-inventory' && manifest.platform === 'windows-x64', 'Unexpected release format');
  check(manifest.version === expectedVersion && manifest.commitSha === expectedCommit, 'The release version or commit does not match');
  check(manifest.databaseSchemaVersion === expectedSchema && Number.isInteger(manifest.minSupportedDatabaseSchemaVersion) &&
    manifest.minSupportedDatabaseSchemaVersion >= 0 && manifest.minSupportedDatabaseSchemaVersion <= 36, 'Unexpected release migration range');
  check(Number.isInteger(manifest.minUpdaterProtocol) && manifest.minUpdaterProtocol >= 0 && manifest.minUpdaterProtocol <= 2, 'Unsupported updater protocol');
  check(Array.isArray(manifest.files) && manifest.files.length > 0 && manifest.files.length <= 50000, 'Invalid release file list');
  const actual = new Map(description.files.map(file => [file.path, file]));
  check(actual.size === description.files.length && actual.size === manifest.files.length, 'The ZIP file set differs from the manifest');
  const lowerPaths = new Set();
  let previous = '';
  for (const file of manifest.files) {
    assert.deepEqual(Object.keys(file).sort(), ['path', 'sha256', 'size']);
    check(typeof file.path === 'string' && file.path.startsWith('inventory/') && file.path > previous, 'Release files must have sorted unique paths');
    check(!/[\\:<>"|?*\p{Cc}]/u.test(file.path), 'Unsafe release file path');
    const segments = file.path.split('/');
    check(segments.every(segment => segment && segment !== '.' && segment !== '..' && !/[. ]$/.test(segment) &&
      !/^\.env(?:\.|$)/i.test(segment) && !/^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(segment)), 'Unsafe Windows release path');
    check(!/^inventory\/(?:data|backups)(?:\/|$)/i.test(file.path) && !/\.(?:db(?:-wal|-shm)?|sqlite3?)$/i.test(file.path), 'A release contains database material');
    check(!lowerPaths.has(file.path.toLowerCase()), 'Case-insensitive release path collision');
    lowerPaths.add(file.path.toLowerCase());
    check(Number.isSafeInteger(file.size) && file.size >= 0 && /^[a-f0-9]{64}$/.test(file.sha256), 'Invalid release file metadata');
    assert.deepEqual(actual.get(file.path), file, 'The ZIP entry does not match its signed size and SHA-256');
    previous = file.path;
  }
  for (const required of ['inventory/node.exe', 'inventory/server.js', 'inventory/scripts/init-db.js']) check(actual.has(required), 'Missing runtime entry');
  event('verified-signed-package', { version: manifest.version, commit: manifest.commitSha, schema: expectedSchema, files: manifest.files.length });
  return manifest;
}

async function pipe(command, fields = {}) {
  const id = ++requestSequence;
  const request = JSON.stringify({ id, command, ...fields }) + '\n';
  const deadline = Date.now() + 2000;
  return new Promise((resolve, reject) => {
    let settled = false;
    let connection;
    let retryTimer;
    let responseTimer;
    const connectionTimer = setTimeout(() => finish(new Error('Updater pipe connection timed out')), 2000);
    function finish(error, result) {
      if (settled) return;
      settled = true;
      clearTimeout(connectionTimer);
      clearTimeout(retryTimer);
      clearTimeout(responseTimer);
      connection?.destroy();
      if (error) reject(error); else resolve(result);
    }
    function connect() {
      if (settled) return;
      let socket;
      let connected = false;
      let completed = false;
      let output = '';
      function fail(error) {
        if (completed || settled) return;
        completed = true;
        socket?.destroy();
        // A maintenance request can be retried only before this connection opens.
        if (!connected && ['ENOENT', 'EBUSY'].includes(error.code) && Date.now() < deadline) {
          retryTimer = setTimeout(connect, 25);
        } else finish(error);
      }
      try {
        socket = net.connect(pipeName);
        connection = socket;
        socket.once('connect', () => {
          if (completed || settled) return;
          connected = true;
          clearTimeout(connectionTimer);
          responseTimer = setTimeout(() => fail(new Error('Updater pipe timed out')), 150000);
          try { socket.write(request, error => { if (error) fail(error); }); } catch (error) { fail(error); }
        });
        socket.on('error', fail);
        socket.on('data', bytes => {
          if (completed || settled) return;
          output += bytes.toString('utf8');
          if (output.length > 4 * 1024 * 1024) return fail(new Error('Updater response exceeded limit'));
          const newline = output.indexOf('\n');
          if (newline < 0) return;
          try {
            const response = JSON.parse(output.slice(0, newline));
            check(response.id === id, 'Updater response ID mismatch');
            check(response.ok === true, 'Updater rejected ' + command + ': ' + sanitize(response.error));
            finish(null, response.result);
          } catch (error) { fail(error); }
        });
        socket.on('end', () => fail(new Error('Updater response was incomplete')));
        socket.on('close', () => fail(new Error('Updater response was incomplete')));
      } catch (error) { fail(error); }
    }
    connect();
  });
}

async function retry(action, timeout = 60000) {
  const deadline = Date.now() + timeout;
  let last;
  do {
    try { return await action(); } catch (error) { last = error; }
    await sleep(500);
  } while (Date.now() < deadline);
  throw last;
}

async function operation(command, fields = {}) {
  step = command;
  const started = await pipe(command, fields);
  check(typeof started.operationId === 'string' && started.operationId, 'Missing updater operation ID');
  const deadline = Date.now() + 12 * 60000;
  let previous;
  while (Date.now() < deadline) {
    const status = await retry(() => pipe('status'));
    const result = status.operationId === started.operationId ? status : status.operationHistory?.find(item => item.operationId === started.operationId);
    check(result, 'The updater lost the accepted operation ID');
    if (result.stage !== previous) {
      event('operation-stage', { command, operationId: started.operationId, stage: result.stage, state: result.state });
      previous = result.stage;
    }
    if (result.state !== 'running') {
      check(result.state === 'succeeded', 'Updater ' + command + ' failed: ' + sanitize(result.error || result.state));
      check(!status.operationHistoryError, 'Updater operation history could not be persisted');
      const history = status.operationHistory?.find(item => item.operationId === started.operationId);
      check(history?.state === 'succeeded', 'The completed operation is absent from persisted history');
      return result;
    }
    await sleep(500);
  }
  throw new Error('The updater operation did not reach a terminal state');
}

function services() {
  return JSON.parse(powershell("@(Get-CimInstance Win32_Service -Filter \"Name='SUGRIDInventory' OR Name='SUGRIDInventoryUpdater'\" | Select-Object Name,State,StartName,PathName,ProcessId) | ConvertTo-Json -Compress"));
}

function verifyPipeIdentity(expectedProcessId) {
  check(Number.isSafeInteger(expectedProcessId) && expectedProcessId > 0, 'The updater service has no running process');
  const id = ++requestSequence;
  const pipeIdentity = powershell(`
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class SugridPipeIdentity { [DllImport("kernel32.dll", SetLastError=true)] public static extern bool GetNamedPipeServerProcessId(IntPtr pipe, out uint pid); }'
$client = [IO.Pipes.NamedPipeClientStream]::new('.', 'SUGRIDInventoryUpdater-v1', [IO.Pipes.PipeDirection]::InOut, [IO.Pipes.PipeOptions]::Asynchronous)
$timeout = [Threading.CancellationTokenSource]::new(10000)
$output = [IO.MemoryStream]::new()
try {
    $client.Connect(10000)
    [uint32]$serverProcessId = 0
    if (-not [SugridPipeIdentity]::GetNamedPipeServerProcessId($client.SafePipeHandle.DangerousGetHandle(), [ref]$serverProcessId)) { throw 'Cannot authenticate pipe server' }
    if ($serverProcessId -ne ${expectedProcessId}) { throw 'The named pipe server PID differs from SCM' }
    $request = [Text.Encoding]::UTF8.GetBytes('{"id":${id},"command":"status"}' + [char]10)
    $client.WriteAsync($request, 0, $request.Length, $timeout.Token).GetAwaiter().GetResult()
    $buffer = [byte[]]::new(4096)
    do {
        $count = $client.ReadAsync($buffer, 0, $buffer.Length, $timeout.Token).GetAwaiter().GetResult()
        if ($count -eq 0) { throw 'Updater identity response was incomplete' }
        $output.Write($buffer, 0, $count)
        if ($output.Length -gt 4 * 1024 * 1024) { throw 'Updater identity response exceeded limit' }
        $text = [Text.Encoding]::UTF8.GetString($output.ToArray())
        $newline = $text.IndexOf([char]10)
    } while ($newline -lt 0)
    $response = $text.Substring(0, $newline) | ConvertFrom-Json
    if ($response.id -ne ${id}) { throw 'Updater identity response ID mismatch' }
    if ($response.ok -isnot [bool] -or -not $response.ok) { throw 'Updater rejected identity status request' }
    $serverProcessId
} finally {
    $client.Dispose()
    $timeout.Dispose()
    $output.Dispose()
}`);
  check(Number(pipeIdentity) === expectedProcessId, 'The named pipe server PID differs from SCM');
}

function checkServices(inventoryState) {
  const items = services();
  check(Array.isArray(items) && items.length === 2, 'Both production-named Windows services must be installed');
  const inventory = items.find(item => item.Name === 'SUGRIDInventory');
  const updater = items.find(item => item.Name === 'SUGRIDInventoryUpdater');
  check(inventory.StartName.toLowerCase() === 'nt authority\\localservice', 'Inventory service must use LocalService');
  check(updater.StartName.toLowerCase() === 'localsystem', 'Updater service must use LocalSystem');
  const expectedHost = path.join(configuration.managedRoot, 'app', 'sugrid-inventory-service.exe');
  const expectedUpdater = path.join(configuration.managerRoot, 'updater', 'sugrid-inventory-updater.exe');
  const servicePath = text => /^"([^"]+)"(?:\s|$)/.exec(text)?.[1] || /^(.*?\.exe)(?:\s|$)/i.exec(text)?.[1];
  check(servicePath(inventory.PathName)?.toLowerCase() === expectedHost.toLowerCase(), 'SCM inventory executable path differs');
  check(servicePath(updater.PathName)?.toLowerCase() === expectedUpdater.toLowerCase(), 'SCM updater executable path differs');
  check(inventory.State === inventoryState && updater.State === 'Running', 'Unexpected Windows service running state');
  verifyPipeIdentity(updater.ProcessId);
  const operators = readJson(path.join(configuration.managedRoot, 'updater', 'operators.json'));
  check(operators.allowedSids?.includes(configuration.operatorSid), 'The requested maintenance SID was not retained');
  event('verified-windows-services', { inventoryState, pipeServerPidMatches: true, operatorRetained: true });
}

async function installManager(file, state, version = configuration.expectedVersion) {
  step = 'silent-manager-install';
  powershell(`$process=Start-Process -FilePath ${quotePowerShell(file)} -ArgumentList @('/S', ${quotePowerShell('/OPERATOR=' + configuration.operatorSid)}) -WindowStyle Hidden -Wait -PassThru; if($process.ExitCode -ne 0){throw ('Installer exit '+$process.ExitCode)}`);
  await retry(async () => { const status = await pipe('status'); check(status.canManage === true, 'Maintenance is unavailable'); return status; });
  checkServices(state);
  check(readJson(path.join(configuration.managedRoot, 'app', 'host-version.json')).version === version, 'The installed service host version differs');
}

const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const databaseFile = () => path.join(configuration.managedRoot, 'data', 'inventory.db');
const withDatabase = (file, action, readOnly = true) => {
  const database = new DatabaseSync(file, { readOnly });
  try { return action(database); } finally { database.close(); }
};

function inspectDatabase(file, expectedSchema) {
  return withDatabase(file, database => {
    const schema = database.prepare('SELECT MAX(version) AS version FROM schema_migrations').get().version;
    check(schema === expectedSchema, 'Unexpected database schema version');
    check(database.prepare('PRAGMA integrity_check').all().every(row => Object.values(row)[0] === 'ok'), 'SQLite integrity check failed');
    check(database.prepare('PRAGMA foreign_key_check').all().length === 0, 'SQLite foreign keys are invalid');
    event('verified-sqlite', { schema, integrity: 'ok', foreignKeyViolations: 0 });
    return schema;
  });
}

function businessSnapshot() {
  return withDatabase(databaseFile(), database => {
    const tables = ['inventory', 'inventory_movements', 'purchase_orders', 'purchase_items', 'suppliers'];
    const result = {};
    for (const table of tables) {
      const columns = database.prepare(`PRAGMA table_info("${table}")`).all().map(column => column.name);
      const query = `SELECT ${columns.map(name => '"' + name + '"').join(',')} FROM "${table}" ORDER BY id`;
      result[table] = database.prepare(query).all().map(row => ({ ...row }));
    }
    result.users = database.prepare('SELECT id,username,role,status FROM users ORDER BY id').all().map(row => ({ ...row }));
    return result;
  });
}

function assertSnapshot(expected) {
  const actual = businessSnapshot();
  // Later migrations can add columns. Every saved value and persistent ID must survive.
  for (const [table, rows] of Object.entries(expected)) {
    check(actual[table].length === rows.length, 'Business row count changed for ' + table);
    for (const [index, row] of rows.entries()) {
      const current = actual[table][index];
      for (const [column, value] of Object.entries(row)) assert.deepEqual(current[column], value, table + '.' + column + ' changed');
    }
  }
  event('verified-business-snapshot', { inventory: expected.inventory.length, purchases: expected.purchase_orders.length, movements: expected.inventory_movements.length });
}

async function api(route, method = 'GET', body) {
  const response = await fetch(baseUrl + '/api/' + route, {
    method, headers: { cookie, origin: baseUrl, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(45000),
  });
  const result = await response.json();
  check(response.ok && result.success, 'API ' + route.split('?')[0] + ' failed with HTTP ' + response.status + ' (' + (result.error?.code || 'unknown') + ')');
  if (route === 'auth/login') {
    cookie = response.headers.get('set-cookie')?.split(';')[0];
    check(cookie, 'Login did not return a session cookie');
    secrets.add(cookie);
  }
  return result.data;
}

async function login(username, password) {
  cookie = '';
  await api('auth/login', 'POST', { username, password });
  check((await api('auth/me')).user.username === username, 'The session identity differs');
}

function randomPassword() {
  const password = 'Q!' + crypto.randomBytes(30).toString('base64url') + 'a9';
  secrets.add(password);
  return password;
}

function passwordHash(password) {
  const salt = crypto.randomBytes(16);
  const encoded = 'scrypt$16384$8$1$' + salt.toString('base64url') + '$' + crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString('base64url');
  secrets.add(encoded);
  return encoded;
}

async function runtime(version) {
  step = 'runtime-health-assets';
  const health = await retry(async () => {
    const response = await fetch(baseUrl + '/api/health', { signal: AbortSignal.timeout(5000) });
    const body = await response.json();
    check(response.status === 200 && body.status === 'ok' && body.database === 'ready' && body.version === version, 'Runtime health or version differs');
    const instance = fs.readFileSync(path.join(configuration.managedRoot, 'logs', 'service-instance.txt'), 'utf8').trim();
    check(instance && body.serviceInstance === instance, 'The runtime service instance differs from the host');
    return body;
  }, 120000);
  const response = await fetch(baseUrl + '/login', { signal: AbortSignal.timeout(30000) });
  check(response.ok, 'The login page is unavailable');
  const html = await response.text();
  const assets = [...new Set([...html.matchAll(/(?:src|href)="(\/_next\/static\/[^" ]+?\.(?:js|css)(?:\?[^" ]*)?)"/g)].map(match => match[1].replaceAll('&amp;', '&')))];
  check(assets.some(url => /\.js(?:\?|$)/.test(url)) && assets.some(url => /\.css(?:\?|$)/.test(url)), 'The login page did not reference JavaScript and CSS');
  const results = await Promise.allSettled(assets.map(async url => {
    const resource = await fetch(baseUrl + url, { signal: AbortSignal.timeout(30000) });
    check(resource.status === 200 && (await resource.arrayBuffer()).byteLength > 0, 'A runtime JavaScript or CSS resource is unavailable');
  }));
  for (const result of results) if (result.status === 'rejected') throw result.reason;
  checkServices('Running');
  event('verified-runtime', { version: health.version, serviceInstanceMatches: true, assets: assets.length });
}

async function createQa(adminPassword, qaPassword) {
  await login('admin', adminPassword);
  const result = await api('users', 'POST', {
    username: 'experience-qa', realName: 'Windows release acceptance', password: qaPassword,
    role: 'admin', status: 'active', canViewInventory: true, canEditInventory: true,
    warehouseIds: ['warehouse_main'],
  });
  check(result.user?.username === 'experience-qa', 'The QA account was not created');
  await login('experience-qa', qaPassword);
  event('created-and-authenticated-qa-account');
}

async function writePurchase(legacy) {
  step = 'write-api-purchase';
  const marker = 'CI-' + crypto.randomBytes(8).toString('hex');
  const supplier = await api('suppliers', 'POST', { name: marker, supplierName: marker, contact: 'QA', contactPerson: 'QA' });
  const supplierId = supplier.item?.id ?? supplier.id ?? supplier.supplier?.id;
  check(supplierId, 'Supplier creation did not return an ID');
  const me = (await api('auth/me')).user;
  const purchase = await api('purchase-orders', 'POST', {
    operationId: crypto.randomUUID(), supplierId, warehouseId: 'warehouse_main', purchaseDate: new Date().toISOString().slice(0, 10),
    purchasedBy: me.id, supplierOrderNo: marker, status: 'completed', remark: 'Disposable hosted-runner acceptance',
    items: [{ productType: '笔记本电脑', brand: 'CI', model: marker, cpu: 'Intel Core i5',
      ram: '16GB', storage: '512GB SSD', gpu: '集成显卡', sn: marker, itemNumber: marker,
      purchasePrice: 1234.56, remark: marker, skuRemark: '' }],
  });
  check(Array.isArray(purchase.inventoryIds) && purchase.inventoryIds.length === 1, 'Purchase did not produce exactly one inventory ID');
  const id = purchase.inventoryIds[0];
  const result = await api('inventory?status=all&inventoryId=' + encodeURIComponent(id));
  const items = result.items ?? result.inventory ?? result.data;
  check(Array.isArray(items) && items.some(item => item.id === id && item.sn === marker), 'The API could not read its new inventory ID');
  event('verified-api-write-read', { legacy, inventoryId: id, purchaseId: purchase.id ?? purchase.order?.id ?? null, amount: 1234.56 });
  return id;
}

function backups() {
  return readJson(path.join(configuration.managedRoot, 'backups', 'manifest.json'));
}

async function backup() {
  const previous = fs.existsSync(path.join(configuration.managedRoot, 'backups', 'manifest.json')) ? new Set(backups().map(item => item.name)) : new Set();
  await operation('backup');
  const added = backups().filter(item => !previous.has(item.name) && item.name.startsWith('inventory.manual-'));
  check(added.length === 1 && added[0].verified === true, 'The backup operation did not register one verified manual backup');
  return added[0];
}

async function exportBackup(entry, schema) {
  step = 'export-backup';
  if (!exportDirectory) {
    // Exported SQLite files contain credential hashes and never belong in CI report artifacts.
    exportDirectory = fs.mkdtempSync(path.join(configuration.releaseRoot, 'private-install-exports-'));
  }
  const destination = path.join(exportDirectory, entry.name);
  check(!fs.existsSync(destination), 'The backup export destination is occupied');
  const exported = await pipe('export-backup', { backupName: entry.name, destination });
  const digest = sha256(fs.readFileSync(destination));
  check(exported.sha256 === digest && (!entry.sha256 || entry.sha256 === digest), 'The exported backup digest differs');
  inspectDatabase(destination, schema);
  event('verified-backup-export', { name: entry.name, schema });
  return destination;
}

async function restoreAndCheck(entry, snapshot, qaPassword) {
  const beforeNames = new Set(backups().map(item => item.name));
  await operation('restore', { backupName: entry.name });
  const before = backups().filter(item => !beforeNames.has(item.name) && item.name.startsWith('inventory.before-restore-'));
  check(before.length === 1 && before[0].verified === true, 'Restore did not protect the current database');
  await runtime(configuration.expectedVersion);
  inspectDatabase(databaseFile(), 45);
  await login('experience-qa', qaPassword);
  assertSnapshot(snapshot);
  await api('inventory?status=all');
  return before[0];
}

async function fresh() {
  const adminPassword = randomPassword();
  const qaPassword = randomPassword();
  await installManager(configuration.installerPath, 'Stopped');
  const empty = await pipe('status');
  check(empty.canManage && empty.databaseExists === false && !empty.inventoryVersion, 'A fresh manager must have no inventory database or release');
  check(!fs.existsSync(databaseFile()), 'The manager installer unexpectedly created a database');
  check(powershell("@(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue).Count") === '0', 'The empty installation is listening on the inventory port');
  await operation('install', { packagePath: configuration.packagePath, initialAdminHash: passwordHash(adminPassword) });
  await runtime(configuration.expectedVersion);
  const installed = readJson(path.join(configuration.managedRoot, 'inventory-version.json'));
  check(installed.version === configuration.expectedVersion && installed.commitSha === configuration.expectedCommit && installed.packageSha256 === configuration.packageSha256, 'Installed release metadata differs');
  inspectDatabase(databaseFile(), 45);
  await createQa(adminPassword, qaPassword);
  await writePurchase(false);
  const snapshot = businessSnapshot();
  const original = await backup();
  await exportBackup(original, 45);
  await writePurchase(false);
  const beforeRestore = businessSnapshot();
  const protectedBackup = await restoreAndCheck(original, snapshot, qaPassword);
  await restoreAndCheck(protectedBackup, beforeRestore, qaPassword);
  await writePurchase(false);
}

async function upgrade() {
  const adminPassword = randomPassword();
  const qaPassword = randomPassword();
  await installManager(configuration.legacyInstallerPath, 'Stopped', '0.2.1');
  await operation('install', { packagePath: configuration.legacyPackagePath });
  await runtime('0.2.1');
  inspectDatabase(databaseFile(), 36);
  await pipe('stop');
  checkServices('Stopped');
  withDatabase(databaseFile(), database => {
    const admins = database.prepare("SELECT id FROM users WHERE username='admin' AND role='admin' AND status='active'").all();
    check(admins.length === 1, 'The legacy installer did not create its expected initial administrator');
    check(database.prepare('UPDATE users SET password=? WHERE id=?').run(passwordHash(adminPassword), admins[0].id).changes === 1, 'Could not randomize the legacy initial credential');
  }, false);
  await pipe('start');
  await runtime('0.2.1');
  await createQa(adminPassword, qaPassword);
  await writePurchase(true);
  const legacySnapshot = businessSnapshot();
  const legacyBackup = await backup();
  await exportBackup(legacyBackup, 36);
  const operatorsBefore = sha256(fs.readFileSync(path.join(configuration.managedRoot, 'updater', 'operators.json')));
  await installManager(configuration.installerPath, 'Running');
  inspectDatabase(databaseFile(), 36);
  check(sha256(fs.readFileSync(path.join(configuration.managedRoot, 'updater', 'operators.json'))) === operatorsBefore, 'Manager upgrade changed the maintenance operators');
  check((await pipe('status')).inventoryVersion === '0.2.1', 'Manager upgrade replaced the legacy website');
  assertSnapshot(legacySnapshot);
  await runtime('0.2.1');
  await operation('install', { packagePath: configuration.packagePath });
  await runtime(configuration.expectedVersion);
  inspectDatabase(databaseFile(), 45);
  const installed = readJson(path.join(configuration.managedRoot, 'inventory-version.json'));
  check(installed.version === configuration.expectedVersion && installed.commitSha === configuration.expectedCommit && installed.packageSha256 === configuration.packageSha256, 'The upgraded release metadata differs');
  assertSnapshot(legacySnapshot);
  await login('experience-qa', qaPassword);
  await writePurchase(false);
  const upgradedSnapshot = businessSnapshot();
  const protectedBackup = await restoreAndCheck(legacyBackup, legacySnapshot, qaPassword);
  await writePurchase(false);
  await restoreAndCheck(protectedBackup, upgradedSnapshot, qaPassword);
  await writePurchase(false);
}

async function main() {
  let input = '';
  for await (const chunk of process.stdin) {
    input += chunk;
    check(input.length < 64 * 1024 * 1024, 'Configuration exceeded limit');
  }
  configuration = JSON.parse(input.replace(/^\uFEFF/, ''));
  input = '';
  check(process.platform === 'win32' && process.arch === 'x64' && process.versions.node.split('.')[0] === '24', 'Node requires the x64 Windows 24 runtime');
  check(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted' && process.env.ImageOS === 'win22', 'This script only runs on a disposable hosted windows-2022 runner');
  check(configuration.repositoryRoot === path.resolve(__dirname, '..'), 'Companion repository path differs');
  check(configuration.mode === 'Fresh' || configuration.mode === 'Upgrade', 'Unsupported acceptance mode');
  check(sha256(fs.readFileSync(configuration.installerPath)) === configuration.installerSha256 && sha256(fs.readFileSync(configuration.packagePath)) === configuration.packageSha256, 'Release input changed after the PowerShell guard');
  verifyDescription(configuration.packageDescription, configuration.expectedVersion, configuration.expectedCommit, 45);
  if (configuration.mode === 'Upgrade') {
    const manifest = JSON.parse(Buffer.from(configuration.legacyDescription.manifest, 'base64').toString('utf8'));
    check(/^[a-f0-9]{40}$/.test(manifest.commitSha), 'Invalid legacy commit');
    verifyDescription(configuration.legacyDescription, '0.2.1', manifest.commitSha, 36);
  }
  event('started-hosted-windows-acceptance', { mode: configuration.mode, version: configuration.expectedVersion, commit: configuration.expectedCommit });
  if (configuration.mode === 'Fresh') await fresh(); else await upgrade();
  const final = await pipe('status');
  check(final.canManage && final.databaseSchemaVersion === 45 && final.inventoryVersion === configuration.expectedVersion, 'Final updater status differs');
  await operation('backup');
  const databaseCheck = await pipe('check-database');
  check(databaseCheck.integrity === 'ok' && databaseCheck.foreignKeyViolations === 0, 'The updater database check reported a failure');
  event('completed-hosted-windows-acceptance', { mode: configuration.mode, schema: 45, version: configuration.expectedVersion });
}

module.exports = { pipe, verifyPipeIdentity };

if (require.main === module) main().then(() => {
  fs.writeFileSync(configuration.reportPath, JSON.stringify({ success: true, mode: configuration.mode, version: configuration.expectedVersion,
    commit: configuration.expectedCommit, installerSha256: configuration.installerSha256, packageSha256: configuration.packageSha256,
    events }, null, 2), { flag: 'wx' });
}).catch(error => {
  const failure = { success: false, mode: configuration?.mode, step, error: sanitize(error), events };
  if (configuration?.reportPath && !fs.existsSync(configuration.reportPath)) fs.writeFileSync(configuration.reportPath, JSON.stringify(failure, null, 2), { flag: 'wx' });
  console.error('Windows acceptance failed at ' + step + ': ' + failure.error);
  process.exitCode = 1;
});
