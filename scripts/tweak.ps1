# Heliumyncer tweak for Windows.
#
# Enables Helium's own flag "extension-mime-request-handling" (Always prompt
# for install) so Helium can install the Heliumyncer extension from your own
# server, then opens the server's install page. It changes only Local State
# while Helium is completely closed and keeps a one-time backup.
#
# Usage:
#   $env:HELIUM_SYNCER_SERVER = 'http://192.168.1.10:8799'
#   irm "$env:HELIUM_SYNCER_SERVER/scripts/tweak.ps1" | iex
#
#   # or, with parameters:
#   powershell -ExecutionPolicy Bypass -File tweak.ps1 -Server http://host:port
#   powershell -ExecutionPolicy Bypass -File tweak.ps1 -Undo
#
# Environment:
#   HELIUM_SYNCER_SERVER    server base URL (asked for if missing)
#   HELIUM_SYNCER_DATA_DIR  Helium user data directory (auto-detected if unset)
#   HELIUM_SYNCER_UNDO=1    restore Local State from the backup
#   HELIUM_SYNCER_ALLOW_HTTP=1 allow plain http to a non-private host
#   HELIUM_SYNCER_NO_HELPER=1 skip native helper installation
#
# -Undo restores Local State from the backup; the native helper (if installed)
# stays registered and can be removed manually.

param(
  [string]$Server = $env:HELIUM_SYNCER_SERVER,
  [switch]$Undo,
  [switch]$NoLaunch
)

$ErrorActionPreference = 'Stop'
$Flag = 'extension-mime-request-handling@2'

function Find-HeliumData {
  if ($env:HELIUM_SYNCER_DATA_DIR) {
    if (Test-Path -LiteralPath $env:HELIUM_SYNCER_DATA_DIR) { return $env:HELIUM_SYNCER_DATA_DIR }
    throw "HELIUM_SYNCER_DATA_DIR does not exist: $env:HELIUM_SYNCER_DATA_DIR"
  }
  $candidates = @()
  if ($env:LOCALAPPDATA) {
    $candidates += (Join-Path $env:LOCALAPPDATA 'imput\Helium\User Data')
    $candidates += (Join-Path $env:LOCALAPPDATA 'Helium\User Data')
    $candidates += (Join-Path $env:LOCALAPPDATA 'imput\Helium')
  }
  foreach ($c in $candidates) {
    if (Test-Path -LiteralPath (Join-Path $c 'Local State')) { return $c }
  }
  foreach ($c in $candidates) {
    if (Test-Path -LiteralPath $c) { return $c }
  }
  throw 'Helium user data folder not found. Set HELIUM_SYNCER_DATA_DIR.'
}

function Find-HeliumExe {
  foreach ($base in @($env:LOCALAPPDATA, $env:ProgramFiles, ${env:ProgramFiles(x86)})) {
    if (-not $base) { continue }
    foreach ($rel in @('imput\Helium\Application\chrome.exe', 'Helium\Application\chrome.exe', 'Helium\Application\helium.exe')) {
      $p = Join-Path $base $rel
      if (Test-Path -LiteralPath $p) { return $p }
    }
  }
  return $null
}

function Get-HeliumProcesses {
  Get-Process -ErrorAction SilentlyContinue | Where-Object {
    try { $_.Path -and ($_.Path -like '*\imput\Helium\*' -or $_.Path -like '*\Helium\Application\*') } catch { $false }
  }
}

function Wait-HeliumClosed {
  if ($env:HELIUM_SYNCER_NO_WAIT -eq '1') { return }
  if (Get-HeliumProcesses) {
    Write-Host 'Helium is running. Quit Helium completely (all windows).' -ForegroundColor Yellow
    while (Get-HeliumProcesses) { Read-Host 'Press Enter once Helium is closed' | Out-Null }
  }
}

function Install-NativeHelper {
  if ($env:HELIUM_SYNCER_NO_HELPER -eq '1') {
    Write-Host 'Native helper skipped (HELIUM_SYNCER_NO_HELPER=1)'
    return
  }
  $helperDir = Join-Path $env:LOCALAPPDATA 'Heliumyncer'
  $helperExe = Join-Path $helperDir 'helper.exe'
  $arch = 'amd64'
  if ($env:PROCESSOR_ARCHITECTURE -match 'ARM64') { $arch = 'arm64' }
  $target = "windows-$arch"
  $extId = [string]$info.extensionId
  if ($extId -notmatch '^[a-p]{32}$') { throw "Invalid extension id from server: $extId" }
  New-Item -ItemType Directory -Force -Path $helperDir | Out-Null
  $tmp = Join-Path $helperDir 'helper.exe.download'
  Invoke-WebRequest -Uri "$Server/ext/helper/$target" -OutFile $tmp -TimeoutSec 60 -UseBasicParsing
  if (-not (Test-Path -LiteralPath $tmp) -or ((Get-Item -LiteralPath $tmp).Length -le 0)) {
    throw "Helper download was empty or missing ($target)"
  }
  Move-Item -LiteralPath $tmp -Destination $helperExe -Force
  $stateDir = Join-Path $helperDir 'state'
  $utf8 = New-Object System.Text.UTF8Encoding($false)
  $configPath = Join-Path $helperDir 'config.json'
  $configJson = @{ dataDir = $DataDir; stateDir = $stateDir } | ConvertTo-Json -Compress
  [IO.File]::WriteAllText($configPath, $configJson, $utf8)
  $manifestPath = Join-Path $helperDir 'com.heliumyncer.helper.json'
  $manifest = @{
    name = 'com.heliumyncer.helper'
    description = 'Heliumyncer local native helper'
    path = $helperExe
    type = 'stdio'
    allowed_origins = @("chrome-extension://$extId/")
  }
  $manifestJson = $manifest | ConvertTo-Json -Depth 5
  [IO.File]::WriteAllText($manifestPath, $manifestJson, $utf8)
  foreach ($key in @(
    'HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.heliumyncer.helper',
    'HKCU:\Software\Chromium\NativeMessagingHosts\com.heliumyncer.helper',
    'HKCU:\Software\Helium\NativeMessagingHosts\com.heliumyncer.helper'
  )) {
    try {
      New-Item -Path $key -Force | Out-Null
      Set-Item -Path $key -Value $manifestPath
    } catch {
      # Ignore individual registry registration failures.
    }
  }
  Write-Host "Native helper installed: $helperExe" -ForegroundColor Green
}

$DataDir = Find-HeliumData
$LocalState = Join-Path $DataDir 'Local State'
$Backup = "$LocalState.helium-syncer.bak"

if ($Undo -or $env:HELIUM_SYNCER_UNDO -eq '1') {
  if (-not (Test-Path -LiteralPath $Backup)) { throw "No backup found at $Backup" }
  Wait-HeliumClosed
  Copy-Item -LiteralPath $Backup -Destination $LocalState -Force
  Write-Host "Restored Local State from $Backup" -ForegroundColor Green
  return
}

if (-not $Server) { $Server = Read-Host 'Heliumyncer server address (e.g. http://192.168.1.10:8799)' }
$Server = $Server.Trim().TrimEnd('/')
if ($Server -notmatch '^https?://') { $Server = "https://$Server" }
if ($Server -notmatch '^https?://[A-Za-z0-9._:-]+(/[A-Za-z0-9._~/-]*)?$') { throw "Not a valid server address: $Server" }
$private = $Server -match '^http://(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.|100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.|[^/]+\.local(:|/|$)|[^/]+\.ts\.net(:|/|$))'
if ($Server.StartsWith('http://') -and -not $private -and $env:HELIUM_SYNCER_ALLOW_HTTP -ne '1') {
  throw "Refusing plain HTTP to a non-private address ($Server). Use https:// or set HELIUM_SYNCER_ALLOW_HTTP=1."
}

Write-Host 'Heliumyncer tweak' -ForegroundColor Cyan
Write-Host "Server: $Server"
try {
  $info = Invoke-RestMethod -Uri "$Server/api/v1/info" -TimeoutSec 15
} catch {
  throw "Cannot reach a Heliumyncer server at $Server ($($_.Exception.Message))"
}
if ($info.service -ne 'helium-syncer') { throw "$Server is not a Heliumyncer server" }
Write-Host 'OK  Server reachable' -ForegroundColor Green

Wait-HeliumClosed
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
if ((Test-Path -LiteralPath $LocalState) -and -not (Test-Path -LiteralPath $Backup)) {
  Copy-Item -LiteralPath $LocalState -Destination $Backup -Force
}

$raw = if (Test-Path -LiteralPath $LocalState) { [IO.File]::ReadAllText($LocalState) } else { '{}' }
if ($raw.Trim() -eq '') { $raw = '{}' }

if ($PSVersionTable.PSVersion.Major -ge 6) {
  $state = $raw | ConvertFrom-Json -AsHashtable
  if ($null -eq $state) { $state = @{} }
  if (-not $state.ContainsKey('browser') -or $null -eq $state['browser']) { $state['browser'] = @{} }
  $flags = @($state['browser']['enabled_labs_experiments'] | Where-Object { $_ -and -not $_.StartsWith('extension-mime-request-handling@') })
  $state['browser']['enabled_labs_experiments'] = @($flags + $Flag)
  $json = $state | ConvertTo-Json -Depth 100 -Compress
} else {
  Add-Type -AssemblyName System.Web.Extensions
  $ser = New-Object System.Web.Script.Serialization.JavaScriptSerializer
  $ser.MaxJsonLength = [int]::MaxValue
  $ser.RecursionLimit = 1000
  $state = $ser.DeserializeObject($raw)
  if ($null -eq $state) { $state = @{} }
  if (-not $state.ContainsKey('browser') -or $null -eq $state['browser']) { $state['browser'] = @{} }
  $existing = @()
  if ($state['browser'].ContainsKey('enabled_labs_experiments') -and $state['browser']['enabled_labs_experiments']) {
    $existing = @($state['browser']['enabled_labs_experiments'] | Where-Object { $_ -and -not "$_".StartsWith('extension-mime-request-handling@') })
  }
  $state['browser']['enabled_labs_experiments'] = @($existing + $Flag)
  $json = $ser.Serialize($state)
}
[IO.File]::WriteAllText($LocalState, $json, (New-Object System.Text.UTF8Encoding($false)))
Write-Host "Enabled Helium flag: $Flag" -ForegroundColor Green

try {
  Install-NativeHelper
} catch {
  Write-Host "Native helper not installed (optional): $($_.Exception.Message)" -ForegroundColor Yellow
}

if (-not $NoLaunch) {
  $exe = Find-HeliumExe
  if ($exe) {
    Start-Process -FilePath $exe -ArgumentList "`"$Server/install`""
    Write-Host "Opened $Server/install in Helium. Click 'Install extension' and approve 'Add extension'." -ForegroundColor Green
  } else {
    Write-Host "Helium executable not found automatically. Open $Server/install in Helium." -ForegroundColor Yellow
  }
}
