'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const executable = process.platform === 'win32' ? 'pwsh.exe' : 'pwsh';
const availability = spawnSync(executable, ['-NoProfile', '-NonInteractive', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' });
const options = { skip: process.platform !== 'win32' && availability.error?.code === 'ENOENT' };
const source = path.resolve(__dirname, '../scripts/verify-windows-install.ps1');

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
