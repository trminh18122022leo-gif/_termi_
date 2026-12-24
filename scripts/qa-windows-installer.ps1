param(
  [string]$RepoRoot = "C:\termi",
  [string]$InstallerPath = "",
  [string]$ChecksumsPath = "",
  [string]$ReportOutPath = "",
  [switch]$DryRun
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

if (-not $InstallerPath) {
  $InstallerPath = Join-Path $RepoRoot "release\Termi-0.2.0-win-x64-setup-unsigned-rc.exe"
}
if (-not $ChecksumsPath) {
  $ChecksumsPath = Join-Path $RepoRoot "release\SHA256SUMS.txt"
}
if (-not $ReportOutPath) {
  $ReportOutPath = Join-Path $RepoRoot "reports\clean-vm-qa-result.json"
}

function Get-ConsoleStartupSnapshot {
  $regPath = "HKCU:\Console\%%Startup"
  if (-not (Test-Path $regPath)) {
    return @{ exists = $false; values = @{} }
  }
  $props = Get-ItemProperty -Path $regPath
  $map = @{}
  foreach ($p in $props.PSObject.Properties) {
    if ($p.Name -notmatch '^PS') {
      $map[$p.Name] = [string]$p.Value
    }
  }
  return @{ exists = $true; values = $map }
}

function Get-WindowsTerminalSettingsHash {
  $wtPath = Join-Path $env:LOCALAPPDATA "Packages\Microsoft.WindowsTerminal_8wekyb3d8bbwe\LocalState\settings.json"
  if (-not (Test-Path $wtPath)) {
    return @{ exists = $false; sha256 = $null }
  }
  $h = (Get-FileHash -Algorithm SHA256 -Path $wtPath).Hash.ToLower()
  return @{ exists = $true; sha256 = $h }
}

$steps = [System.Collections.Generic.List[object]]::new()
function Add-StepResult([string]$Name, [string]$Status, [string]$Detail) {
  $steps.Add([ordered]@{
    step   = $Name
    status = $Status
    detail = $Detail
  })
}

# Step 1: SHA-256 verification against release/SHA256SUMS.txt
if (-not (Test-Path $InstallerPath)) {
  Add-StepResult "sha256-verify" "FAIL" "Installer not found: $InstallerPath"
  throw "Installer not found: $InstallerPath"
}
$actualHash = (Get-FileHash -Algorithm SHA256 -Path $InstallerPath).Hash.ToLower()
$installerLeaf = Split-Path -Leaf $InstallerPath
$expectedLine = $null
if (Test-Path $ChecksumsPath) {
  $expectedLine = Get-Content $ChecksumsPath | Where-Object { $_ -match [regex]::Escape($installerLeaf) } | Select-Object -First 1
}
if ($expectedLine -and ($expectedLine.ToLower().StartsWith($actualHash))) {
  Add-StepResult "sha256-verify" "PASS" "Matched SHA-256 $actualHash"
} else {
  Add-StepResult "sha256-verify" "FAIL" "SHA-256 mismatch or missing entry in $ChecksumsPath (actual=$actualHash)"
  throw "SHA-256 checksum verification failed."
}

# Step 2: Pre-install snapshot of HKCU:\Console\%%Startup & Windows Terminal
$beforeConsole = Get-ConsoleStartupSnapshot
$beforeWt = Get-WindowsTerminalSettingsHash
Add-StepResult "pre-install-snapshot" "PASS" "Captured HKCU:\Console\%%Startup (exists=$($beforeConsole.exists)) and Windows Terminal hash"

if ($DryRun) {
  Add-StepResult "silent-nsis-install" "SKIPPED" "DryRun enabled; host OS untouched."
  Add-StepResult "launch-and-conpty-smoke" "SKIPPED" "DryRun enabled; host OS untouched."
  Add-StepResult "silent-uninstall-and-residue" "SKIPPED" "DryRun enabled; host OS untouched."

  $summary = [ordered]@{
    mode          = "dry-run"
    timestamp     = (Get-Date).ToString("o")
    installer     = $installerLeaf
    sha256        = $actualHash
    overallStatus = "DRY_RUN_PASS"
    steps         = $steps
  }
  $summary | ConvertTo-Json -Depth 6
  exit 0
}

# Step 3: Silent per-user NSIS install
$installDir = Join-Path $env:LOCALAPPDATA "Programs\Termi"
$installProc = Start-Process -FilePath $InstallerPath -ArgumentList "/S" -Wait -PassThru
if ($installProc.ExitCode -ne 0) {
  Add-StepResult "silent-nsis-install" "FAIL" "NSIS exited with code $($installProc.ExitCode)"
  throw "Silent NSIS install failed."
}

$installedExe = Join-Path $installDir "Termi.exe"
$bundledCliShim = Join-Path $installDir "resources\cli\termi.cmd"
$uninstallerExe = Join-Path $installDir "Uninstall Termi.exe"
$startMenuLnk = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\Termi.lnk"
$uninstallReg = Get-ChildItem "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall" -ErrorAction SilentlyContinue |
  ForEach-Object { Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue } |
  Where-Object { ($_.DisplayName -eq "Termi" -or $_.DisplayName -like "Termi *") } |
  Select-Object -First 1

if ((Test-Path $installedExe) -and (Test-Path $bundledCliShim) -and (Test-Path $uninstallerExe) -and ($null -ne $uninstallReg)) {
  Add-StepResult "silent-nsis-install" "PASS" "Installed to $installedExe; CliShim=present; StartMenu=$(Test-Path $startMenuLnk); UninstallReg=present"
} else {
  Add-StepResult "silent-nsis-install" "FAIL" "Missing expected binary, termi.cmd shim, or uninstall registration"
  throw "Post-install verification failed."
}

# Step 4: Launch smoke test + clean exit + 0 leaked Termi processes
$testUserData = Join-Path $env:TEMP ("termi-sandbox-qa-" + [guid]::NewGuid().ToString("N"))
$env:TERMI_USER_DATA_DIR = $testUserData
$appProc = Start-Process -FilePath $installedExe -PassThru
Start-Sleep -Seconds 5
$stillRunning = -not $appProc.HasExited
if ($stillRunning) {
  $null = $appProc.CloseMainWindow()
  Start-Sleep -Seconds 2
  if (-not $appProc.HasExited) {
    Stop-Process -Id $appProc.Id -Force -ErrorAction SilentlyContinue
  }
}
Start-Sleep -Seconds 1
$leaked = @(Get-Process -Name "Termi" -ErrorAction SilentlyContinue)
Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $testUserData
Remove-Item Env:\TERMI_USER_DATA_DIR -ErrorAction SilentlyContinue

if ($stillRunning -and $leaked.Count -eq 0) {
  Add-StepResult "launch-and-exit-smoke" "PASS" "Installed Termi.exe stayed live for 5s and exited with 0 leaked processes"
} else {
  Add-StepResult "launch-and-exit-smoke" "FAIL" "stillRunning=$stillRunning, leaked=$($leaked.Count)"
}

# Step 5: Unattended uninstall + zero residue + zero diff in Windows Terminal / Console\%%Startup
$uninstProc = Start-Process -FilePath $uninstallerExe -ArgumentList "/currentuser", "/S" -Wait -PassThru
for ($i = 0; $i -lt 15; $i++) {
  $stillReg = Get-ChildItem "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall" -ErrorAction SilentlyContinue |
    ForEach-Object { Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue } |
    Where-Object { $_.DisplayName -eq "Termi" -or $_.DisplayName -like "Termi *" } |
    Select-Object -First 1
  if ((-not (Test-Path $installedExe)) -and ($null -eq $stillReg)) { break }
  Start-Sleep -Seconds 1
}

$afterConsole = Get-ConsoleStartupSnapshot
$afterWt = Get-WindowsTerminalSettingsHash
$consoleMatch = (($beforeConsole | ConvertTo-Json -Compress) -eq ($afterConsole | ConvertTo-Json -Compress))
$wtMatch = ($beforeWt.sha256 -eq $afterWt.sha256)
$exeRemoved = -not (Test-Path $installedExe)
$cliRemoved = -not (Test-Path $bundledCliShim)
$lnkRemoved = -not (Test-Path $startMenuLnk)
$ctxDirRemoved = -not (Test-Path "HKCU:\Software\Classes\Directory\shell\Termi")
$ctxBgRemoved = -not (Test-Path "HKCU:\Software\Classes\Directory\Background\shell\Termi")
$regAfter = Get-ChildItem "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall" -ErrorAction SilentlyContinue |
  ForEach-Object { Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue } |
  Where-Object { ($_.DisplayName -eq "Termi" -or $_.DisplayName -like "Termi *") } |
  Select-Object -First 1
$regRemoved = ($null -eq $regAfter)

if ($uninstProc.ExitCode -eq 0 -and $exeRemoved -and $cliRemoved -and $lnkRemoved -and $regRemoved -and $ctxDirRemoved -and $ctxBgRemoved -and $consoleMatch -and $wtMatch) {
  Add-StepResult "silent-uninstall-and-residue" "PASS" "Clean uninstall verified; zero residue (exe, termi.cmd, HKCU Explorer keys) and zero diff in HKCU:\Console\%%Startup & Windows Terminal"
} else {
  Add-StepResult "silent-uninstall-and-residue" "FAIL" "exit=$($uninstProc.ExitCode) exeRemoved=$exeRemoved cliRemoved=$cliRemoved lnkRemoved=$lnkRemoved regRemoved=$regRemoved ctxDirRemoved=$ctxDirRemoved ctxBgRemoved=$ctxBgRemoved consoleMatch=$consoleMatch wtMatch=$wtMatch"
}

$allPass = @($steps | Where-Object { $_.status -ne "PASS" }).Count -eq 0
$result = [ordered]@{
  mode          = "clean-vm-full"
  timestamp     = (Get-Date).ToString("o")
  osVersion     = [System.Environment]::OSVersion.VersionString
  installer     = $installerLeaf
  sha256        = $actualHash
  overallStatus = if ($allPass) { "PASS" } else { "FAIL" }
  steps         = $steps
}

$reportDir = Split-Path -Parent $ReportOutPath
if ($reportDir) {
  New-Item -ItemType Directory -Force -Path $reportDir | Out-Null
}
$result | ConvertTo-Json -Depth 6 | Out-File -Encoding utf8 -FilePath $ReportOutPath
$result | ConvertTo-Json -Depth 6

if (-not $allPass) { exit 1 }


