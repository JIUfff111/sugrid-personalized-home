import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import desktopBuild from '../vite.config.mjs';
import { checkReleaseEnvironment, prepareTauriResourceDirectories, stageServiceBinary } from '../scripts/prepare-tauri-resources.mjs';

const page = readFileSync(new URL('../src-tauri/installer-safe-upgrade.nsi', import.meta.url), 'utf8');
const hooks = readFileSync(new URL('../src-tauri/installer-hooks.nsh', import.meta.url), 'utf8');
const config = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'));

function functionBody(source, name) {
  return source.split(new RegExp(`Function ${name}\\r?\\n`))[1]?.split('FunctionEnd')[0];
}

function assertOrder(source, ...steps) {
  let previous = -1;
  for (const step of steps) {
    const position = source.indexOf(step, previous + 1);
    assert.ok(position > previous, `Missing or out of order: ${step}`);
    previous = position;
  }
}

test('a desktop-only checkout never inherits the website PostCSS pipeline', () => {
  assert.deepEqual(desktopBuild.css.postcss.plugins, []);
});

test('a clean checkout prepares both Tauri resource folders without changing staged binaries', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'sugrid-tauri-resources-'));
  try {
    const service = path.join(root, 'src-tauri', 'resources', 'service-host');
    const updater = path.join(root, 'src-tauri', 'resources', 'updater');
    await prepareTauriResourceDirectories(root);
    assert.equal(existsSync(service), true);
    assert.equal(existsSync(updater), true);
    const binary = path.join(service, 'sugrid-inventory-service.exe');
    await writeFile(binary, 'existing binary');
    await prepareTauriResourceDirectories(root);
    assert.equal(await readFile(binary, 'utf8'), 'existing binary');
  } finally {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(tmpdir()));
    assert.match(path.basename(root), /^sugrid-tauri-resources-/);
    await rm(root, { recursive: true, force: true });
  }
});

test('a production build rejects a missing verification key or an active QA environment', () => {
  const release = { SUGRID_INVENTORY_VERIFY_KEY_HEX: 'ab'.repeat(32) };
  assert.throws(() => checkReleaseEnvironment({}), /验签公钥/);
  assert.throws(() => checkReleaseEnvironment({ SUGRID_INVENTORY_VERIFY_KEY_HEX: 'wrong' }), /验签公钥/);
  assert.throws(() => checkReleaseEnvironment({ ...release, SUGRID_UPDATER_QA_ROOT: 'test' }), /正式构建环境/);
  assert.doesNotThrow(() => checkReleaseEnvironment(release));
});

test('a custom Cargo target stages only the newly built service binaries', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'sugrid-target-'));
  const env = { CARGO_TARGET_DIR: 'fresh-target', SUGRID_INVENTORY_VERIFY_KEY_HEX: 'ab'.repeat(32) };
  try {
    const release = path.join(root, env.CARGO_TARGET_DIR, 'release');
    const stale = path.join(root, 'src-tauri', 'target', 'release');
    await mkdir(release, { recursive: true });
    await mkdir(stale, { recursive: true });
    for (const [kind, name] of [['service-host', 'service'], ['updater', 'updater']]) {
      const file = `sugrid-inventory-${name}.exe`;
      await writeFile(path.join(stale, file), 'old');
      await assert.rejects(stageServiceBinary(kind, root, env), { code: 'ENOENT' });
      await writeFile(path.join(release, file), 'new');
      await stageServiceBinary(kind, root, env);
      assert.equal(await readFile(path.join(root, 'src-tauri', 'resources', kind, file), 'utf8'), 'new');
    }
  } finally {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(tmpdir()));
    assert.match(path.basename(root), /^sugrid-target-/);
    await rm(root, { recursive: true, force: true });
  }
});

test('NSIS upgrades and same-version repairs skip the old uninstaller', () => {
  assert.equal(config.bundle.windows.allowDowngrades, false);
  assert.equal(config.bundle.windows.nsis.template, 'installer-safe-upgrade.nsi');
  assert.equal(config.bundle.windows.nsis.installerHooks, 'installer-hooks.nsh');
  assert.equal(config.bundle.windows.nsis.installMode, 'perMachine');
  assert.match(page, /\$\(chooseHowToInstall\)/);
  assert.doesNotMatch(page, /choowHowToInstall/);
  const reinstall = functionBody(page, 'PageReinstall');
  assert.ok(reinstall, 'Missing PageReinstall');
  const nsisBranch = reinstall.indexOf('$' + '{If} $WixMode = 0');
  const inplace = reinstall.indexOf('StrCpy $UpdateMode 1', nsisBranch);
  const skipPage = reinstall.indexOf('Abort', inplace);
  assert.ok(nsisBranch >= 0 && nsisBranch < inplace && inplace < skipPage);
  assert.ok(skipPage < reinstall.indexOf('nsDialogs::Create'));
  const downgrade = reinstall.indexOf('$' + '{If} $R0 = -1');
  const error = reinstall.indexOf('SetErrorLevel 6', downgrade);
  const quit = reinstall.indexOf('Quit', error);
  assert.ok(downgrade >= 0 && downgrade < error && error < quit && quit < nsisBranch);
});

test('silent, passive and update modes reject a downgrade before install', () => {
  const init = functionBody(page, '\\.onInit');
  assertOrder(init, '!if "${ALLOWDOWNGRADES}" == "false"', '${Silent}', '$PassiveMode = 1',
    '$UpdateMode = 1', '"DisplayVersion"', 'nsis_tauri_utils::SemverCompare', '$R0 = -1',
    'SetErrorLevel 6', 'Quit');
});

test('window checks precede service changes and the registry reflects only completed registrations', () => {
  const install = page.split(/Section Install\r?\n/)[1].split('SectionEnd')[0];
  const uninstall = page.split(/Section Uninstall\r?\n/)[1].split('SectionEnd')[0];
  assertOrder(install, 'CheckIfAppIsRunning', '!insertmacro NSIS_HOOK_PREINSTALL',
    'File "${MAINBINARYSRCPATH}"', '!insertmacro NSIS_HOOK_POSTINSTALL', 'WriteUninstaller',
    'WriteRegStr SHCTX "${UNINSTKEY}" "DisplayVersion" "${VERSION}"');
  assertOrder(uninstall, 'CheckIfAppIsRunning', '!insertmacro NSIS_HOOK_PREUNINSTALL');
  assert.doesNotMatch(install, /RMDir\s+\/r\b/i);
});

test('NSIS installs one service pair and still removes legacy root copies on uninstall', () => {
  const install = page.split(/Section Install\r?\n/)[1].split('SectionEnd')[0];
  const uninstall = page.split(/Section Uninstall\r?\n/)[1].split('SectionEnd')[0];
  assert.deepEqual(config.bundle.resources, {
    'resources/service-host/': 'service-host/',
    'resources/updater/': 'updater/',
  });
  assert.deepEqual(install.match(/^\s*File\s+[^\r\n]+/gm)?.map(line => line.trim()), [
    'File "${MAINBINARYSRCPATH}"',
    'File /a "/oname={{this.[1]}}" "{{no-escape @key}}"',
  ]);
  assertOrder(install, 'File "${MAINBINARYSRCPATH}"', '{{#each resources}}',
    'File /a', '!insertmacro NSIS_HOOK_POSTINSTALL');
  assert.ok(hooks.includes('!define SUGRID_SERVICE_HOST "$INSTDIR\\service-host\\sugrid-inventory-service.exe"'));
  assert.ok(hooks.includes('!define SUGRID_UPDATER "$INSTDIR\\updater\\sugrid-inventory-updater.exe"'));
  const preuninstall = hooks.split('!macro NSIS_HOOK_PREUNINSTALL')[1].split('!macroend')[0];
  assertOrder(preuninstall, '"${SUGRID_UPDATER}" stop-service', '"${SUGRID_SERVICE_HOST}" uninstall',
    '"${SUGRID_UPDATER}" uninstall-service');
  assertOrder(uninstall, '!insertmacro NSIS_HOOK_PREUNINSTALL', '{{#each resources}}',
    'Delete "$INSTDIR\\\\{{this.[1]}}"', '{{#each binaries}}', 'Delete "$INSTDIR\\\\{{this}}"');
});

test('SCM snapshot precedes the old updater stop and reaches the replacement host', () => {
  const readState = functionBody(hooks, 'ReadSugridServiceState');
  assertOrder(readState, 'OpenSCManagerW', 'OpenServiceW', 'System::Alloc 28', 'QueryServiceStatus',
    'System::Free $4', 'CloseServiceHandle(p r2)', '$3 = 1060', '"missing"', 'CloseServiceHandle(p r1)');
  const preinstall = hooks.split('!macro NSIS_HOOK_PREINSTALL')[1].split('!macroend')[0];
  assertOrder(preinstall, 'Push "SUGRIDInventory"', 'Pop $InventoryBeforeInstall',
    'Push "SUGRIDInventoryUpdater"', 'Pop $UpdaterBeforeInstall', '"unavailable"', '"starting"',
    'active-transaction.json', 'StrCpy $ServiceRecoveryArmed 1', '"${SUGRID_UPDATER}" stop-service');
  const postinstall = hooks.split('!macro NSIS_HOOK_POSTINSTALL')[1].split('!macroend')[0];
  assertOrder(postinstall, '"${SUGRID_UPDATER}" install-service', 'Call WaitForSugridUpdater',
    '$9 != "running"', '"${SUGRID_SERVICE_HOST}" install-host $InventoryBeforeInstall',
    'Call AbortSugridInstall', 'StrCpy $ServiceRecoveryArmed 0');
});

test('a failed repair recovers only previously running services, once and in dependency order', () => {
  const recovery = functionBody(hooks, 'RecoverSugridServices');
  assertOrder(recovery, '$ServiceRecoveryArmed != 1', 'StrCpy $ServiceRecoveryArmed 0',
    'active-transaction.json', '$UpdaterBeforeInstall == "running"', '$9 == "stopped"',
    '"${SUGRID_UPDATER}" start-service', 'Call WaitForSugridUpdater', '$9 != "running"',
    '$InventoryBeforeInstall == "running"', 'active-transaction.json', '$9 == "stopped"',
    '"${SUGRID_SERVICE_HOST}" start');
  assert.match(functionBody(hooks, '\\.onInstFailed'), /Call RecoverSugridServices/);
  assertOrder(functionBody(hooks, 'AbortSugridInstall'), 'Call RecoverSugridServices',
    'MessageBox', 'SetErrorLevel 1', 'Abort');
});

test('updater registration failure exposes its diagnostic and fails installation', () => {
  assert.match(hooks, /nsExec::ExecToStack/);
  assert.match(hooks, /Pop \$0\s+Pop \$1/);
  assert.match(hooks, /"\$\{SUGRID_SERVICE_HOST\}" start/);
  assert.match(hooks, /"\$\{SUGRID_UPDATER\}" start-service/);
  assert.match(hooks, /DetailPrint "Updater installation failed \(exit \$0\): \$1"/);
  assert.match(hooks, /SetErrorLevel 1\s+Abort/);
});

test('first-install account page rejects an unqualified Windows name', () => {
  const pageBody = functionBody(page, 'PageOperator');
  const validation = functionBody(page, 'PageLeaveOperator');
  assert.ok(pageBody, 'Missing operator page');
  assert.ok(validation, 'Missing operator page validation');
  assert.match(pageBody, /ExpandEnvStrings \$OperatorAccount "%USERDOMAIN%\\%USERNAME%"/);
  assert.match(validation, /\$\{StrLoc\} \$0 \$OperatorAccount '\\' ">"/);
  assert.match(validation, /\$\{StrLoc\} \$0 \$OperatorAccount '@' ">"/);
  assert.match(validation, /Enter a qualified account/);
  assert.match(validation, /Abort/);
});

test('NSIS function bodies can be read from a CRLF checkout', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'sugrid-nsis-crlf-'));
  try {
    const fixture = path.join(root, 'installer-safe-upgrade.nsi');
    await writeFile(fixture, page.replace(/\r?\n/g, '\r\n'));
    const windowsPage = await readFile(fixture, 'utf8');
    for (const name of ['PageReinstall', 'PageOperator', 'PageLeaveOperator']) {
      assert.ok(functionBody(windowsPage, name), `Missing ${name} in CRLF checkout`);
    }
  } finally {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(tmpdir()));
    assert.match(path.basename(root), /^sugrid-nsis-crlf-/);
    await rm(root, { recursive: true, force: true });
  }
});
