#Requires -Version 7.0
#Requires -RunAsAdministrator
<#
.SYNOPSIS
Exercises released installers on a disposable GitHub-hosted windows-2022 runner.
.DESCRIPTION
ReportPath selects a JSON report file. The report and downloaded inputs must stay
inside RUNNER_TEMP\release-030. This script deliberately refuses developer PCs.
The companion Node script receives configuration over stdin and keeps credentials
in memory. Run Fresh and Upgrade in separate, clean hosted jobs.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('Fresh', 'Upgrade')][string]$Mode,
    [Parameter(Mandatory)][string]$InstallerPath,
    [Parameter(Mandatory)][string]$PackagePath,
    [Parameter(Mandatory)][ValidatePattern('^0\.3\.0$')][string]$ExpectedVersion,
    [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{40}$')][string]$ExpectedCommit,
    [Parameter(Mandatory)][ValidatePattern('^[a-fA-F0-9]{64}$')][string]$VerifyKeyHex,
    [Parameter(Mandatory)][ValidatePattern('^[a-fA-F0-9]{64}$')][string]$InstallerSha256,
    [Parameter(Mandatory)][ValidatePattern('^[a-fA-F0-9]{64}$')][string]$PackageSha256,
    [string]$LegacyInstallerPath,
    [string]$LegacyPackagePath,
    [string]$ReportPath
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$script:reportWriteAllowed = $false
trap {
    if ($script:reportWriteAllowed -and -not [IO.File]::Exists($ReportPath)) {
        [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($ReportPath)) | Out-Null
        @{ success = $false; mode = $Mode; step = 'powershell-preflight'; error = $_.Exception.Message } |
            ConvertTo-Json | Set-Content -LiteralPath $ReportPath -Encoding utf8NoBOM
    }
    throw $_
}

function Assert-Condition([bool]$Condition, [string]$Message) {
    if (-not $Condition) { throw $Message }
}

function Assert-OrdinaryPath([string]$Path, [string]$Parent, [bool]$MustExist) {
    $absolute = [IO.Path]::GetFullPath($Path)
    $prefix = [IO.Path]::GetFullPath($Parent).TrimEnd('\') + '\'
    Assert-Condition ($absolute.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) 'A verification path leaves the release staging directory.'
    if ($MustExist) { Assert-Condition ([IO.File]::Exists($absolute)) 'A required release input is missing.' }
    $cursor = $absolute
    while ($cursor) {
        if (Test-Path -LiteralPath $cursor) {
            $item = Get-Item -LiteralPath $cursor -Force
            Assert-Condition (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -eq 0) 'Verification paths cannot contain reparse points.'
        }
        $cursor = [IO.Path]::GetDirectoryName($cursor)
    }
    return $absolute
}

function Get-PackageDescription([string]$Path) {
    $archive = [IO.Compression.ZipFile]::OpenRead($Path)
    try {
        Assert-Condition ($archive.Entries.Count -le 50002) 'The release archive has too many entries.'
        $seen = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
        $files = [Collections.Generic.List[object]]::new()
        $manifest = $null
        $signature = $null
        [long]$total = 0
        foreach ($entry in $archive.Entries) {
            $name = $entry.FullName
            Assert-Condition ($seen.Add($name.TrimEnd('/'))) 'The release archive contains duplicate paths.'
            Assert-Condition (($entry.ExternalAttributes -band 0xF0000000L) -ne 0xA0000000L) 'Release archives cannot contain symbolic links.'
            Assert-Condition (-not $name.EndsWith('/')) 'Release packages must contain only file entries.'
            Assert-Condition ($entry.CompressedLength -eq $entry.Length) 'Release ZIP entries must use stored compression.'
            Assert-Condition ($name -eq 'manifest.json' -or $name -eq 'manifest.sig' -or $name.StartsWith('inventory/', [StringComparison]::Ordinal)) 'Unexpected archive root entry.'
            $total += $entry.Length
            Assert-Condition ($total -le 1GB) 'The release archive exceeds the allowed expanded size.'
            $stream = $entry.Open()
            try {
                if ($name -eq 'manifest.json' -or $name -eq 'manifest.sig') {
                    Assert-Condition ($entry.Length -le 1MB) 'Release metadata is too large.'
                    $buffer = [IO.MemoryStream]::new()
                    try {
                        $stream.CopyTo($buffer)
                        $encoded = [Convert]::ToBase64String($buffer.ToArray())
                        if ($name -eq 'manifest.json') { $manifest = $encoded } else { $signature = $encoded }
                    } finally { $buffer.Dispose() }
                } else {
                    $digest = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($stream)).ToLowerInvariant()
                    $files.Add(@{ path = $name; size = $entry.Length; sha256 = $digest })
                }
            } finally { $stream.Dispose() }
        }
        Assert-Condition ($null -ne $manifest -and $null -ne $signature) 'The signed release metadata is missing.'
        return @{ manifest = $manifest; signature = $signature; files = @($files.ToArray()) }
    } finally { $archive.Dispose() }
}

Assert-Condition ($IsWindows -and [Environment]::Is64BitOperatingSystem -and [Environment]::Is64BitProcess) 'An x64 Windows PowerShell process is required.'
Assert-Condition ($env:GITHUB_ACTIONS -eq 'true' -and $env:RUNNER_ENVIRONMENT -eq 'github-hosted') 'Only disposable GitHub-hosted Actions runners are allowed.'
Assert-Condition ($env:RUNNER_OS -eq 'Windows' -and $env:RUNNER_ARCH -eq 'X64' -and $env:ImageOS -eq 'win22') 'This acceptance requires the hosted windows-2022 x64 image.'
Assert-Condition (-not [string]::IsNullOrWhiteSpace($env:GITHUB_RUN_ID) -and -not [string]::IsNullOrWhiteSpace($env:ImageVersion)) 'Hosted runner identity is incomplete.'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = [Security.Principal.WindowsPrincipal]::new($identity)
Assert-Condition ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) 'The hosted runner must have an elevated administrator token.'
Assert-Condition ($identity.Name -match '\\runneradmin$') 'The expected hosted runner account is required.'
$ancestor = Get-CimInstance Win32_Process -Filter "ProcessId=$PID"
$runnerAncestor = $false
for ($index = 0; $index -lt 16 -and $null -ne $ancestor; $index++) {
    if ($ancestor.Name -eq 'Runner.Worker.exe' -and $ancestor.ExecutablePath -match '\\bin\\Runner[.]Worker[.]exe$') { $runnerAncestor = $true; break }
    $ancestor = Get-CimInstance Win32_Process -Filter "ProcessId=$($ancestor.ParentProcessId)"
}
Assert-Condition $runnerAncestor 'A GitHub Actions worker must own this process tree.'
Assert-Condition (-not [string]::IsNullOrWhiteSpace($env:RUNNER_TEMP) -and -not [string]::IsNullOrWhiteSpace($env:GITHUB_WORKSPACE)) 'Runner workspace paths are unavailable.'
$releaseRoot = Join-Path ([IO.Path]::GetFullPath($env:RUNNER_TEMP)) 'release-030'
Assert-Condition ([IO.Directory]::Exists($releaseRoot)) 'The release staging directory is missing.'
$repositoryRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$workspaceRoot = [IO.Path]::GetFullPath($env:GITHUB_WORKSPACE).TrimEnd('\')
Assert-Condition ($repositoryRoot -eq $workspaceRoot -or $repositoryRoot -eq (Join-Path $workspaceRoot 'workspace')) 'The script must run from the checked-out release repository.'
$InstallerPath = Assert-OrdinaryPath $InstallerPath $releaseRoot $true
$PackagePath = Assert-OrdinaryPath $PackagePath $releaseRoot $true
Assert-Condition ((Get-FileHash -LiteralPath $InstallerPath -Algorithm SHA256).Hash -eq $InstallerSha256) 'The installer SHA-256 does not match the release.'
Assert-Condition ((Get-FileHash -LiteralPath $PackagePath -Algorithm SHA256).Hash -eq $PackageSha256) 'The website package SHA-256 does not match the release.'
Assert-Condition ([IO.Path]::GetExtension($InstallerPath) -eq '.exe' -and [IO.Path]::GetExtension($PackagePath) -eq '.zip') 'Unexpected release input extension.'
if ($Mode -eq 'Upgrade') {
    Assert-Condition ($LegacyInstallerPath -ne '' -and $LegacyPackagePath -ne '') 'Upgrade requires the downloaded 0.2.1 installer and website package.'
    $LegacyInstallerPath = Assert-OrdinaryPath $LegacyInstallerPath $releaseRoot $true
    $LegacyPackagePath = Assert-OrdinaryPath $LegacyPackagePath $releaseRoot $true
}
if (-not $ReportPath) { $ReportPath = Join-Path $releaseRoot "reports\windows-install-$($Mode.ToLowerInvariant()).json" }
$ReportPath = Assert-OrdinaryPath $ReportPath $releaseRoot $false
Assert-Condition ([IO.Path]::GetExtension($ReportPath) -eq '.json' -and -not (Test-Path -LiteralPath $ReportPath)) 'Select a new JSON report path.'
$script:reportWriteAllowed = $true
$managedRoot = Join-Path $env:ProgramData 'SUGRID\Inventory'
$managerRoot = Join-Path $env:ProgramFiles 'SUGRID Server Manager'
Assert-Condition ($env:ProgramData -eq [Environment]::GetFolderPath('CommonApplicationData') -and $env:ProgramFiles -eq [Environment]::GetFolderPath('ProgramFiles')) 'Managed installation roots differ from Windows known folders.'
foreach ($target in @($managedRoot, $managerRoot, (Join-Path ${env:ProgramFiles(x86)} 'SUGRID Server Manager'))) {
    $cursor = $target
    while ($cursor) {
        if (Test-Path -LiteralPath $cursor) {
            $item = Get-Item -LiteralPath $cursor -Force
            Assert-Condition (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -eq 0) 'An installation target contains a reparse point.'
        }
        $cursor = [IO.Path]::GetDirectoryName($cursor)
    }
    if (Test-Path -LiteralPath $target) {
        $item = Get-Item -LiteralPath $target -Force
        Assert-Condition (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -eq 0 -and $item.PSIsContainer) 'An installation target is unsafe.'
        Assert-Condition (@(Get-ChildItem -LiteralPath $target -Force).Count -eq 0) 'A target installation directory is occupied.'
    }
}
Assert-Condition (@(Get-Service -Name 'SUGRID*' -ErrorAction SilentlyContinue).Count -eq 0) 'SUGRID services already exist on this runner.'
Assert-Condition (@(Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue).Count -eq 0) 'Port 3000 is occupied.'
Assert-Condition (-not ([IO.Directory]::GetFiles('\\.\pipe\') -contains '\\.\pipe\SUGRIDInventoryUpdater-v1')) 'The updater pipe already exists.'
$node = (Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
Assert-Condition ((& $node -p 'process.versions.node.split(".")[0]') -eq '24') 'Node.js 24 is required.'
$configuration = @{
    mode = $Mode; installerPath = $InstallerPath; packagePath = $PackagePath
    expectedVersion = $ExpectedVersion; expectedCommit = $ExpectedCommit
    verifyKeyHex = $VerifyKeyHex.ToLowerInvariant(); installerSha256 = $InstallerSha256.ToLowerInvariant()
    packageSha256 = $PackageSha256.ToLowerInvariant(); releaseRoot = $releaseRoot
    managedRoot = $managedRoot; managerRoot = $managerRoot; operatorSid = $identity.User.Value
    reportPath = $ReportPath; repositoryRoot = $repositoryRoot
    packageDescription = Get-PackageDescription $PackagePath
}
if ($Mode -eq 'Upgrade') {
    $configuration.legacyInstallerPath = $LegacyInstallerPath
    $configuration.legacyPackagePath = $LegacyPackagePath
    $configuration.legacyDescription = Get-PackageDescription $LegacyPackagePath
}
[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($ReportPath)) | Out-Null
$configuration | ConvertTo-Json -Depth 20 -Compress | & $node (Join-Path $PSScriptRoot 'verify-windows-install.cjs')
if ($LASTEXITCODE -ne 0) { throw 'Windows installation acceptance failed. Review the sanitized JSON report.' }
