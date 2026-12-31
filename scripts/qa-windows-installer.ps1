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
  $appVer = "1.0.0"
  $rootPkgPath = Join-Path $RepoRoot "package.json"
  if (Test-Path $rootPkgPath) {
    try {
      $rootPkg = Get-Content -Raw -Path $rootPkgPath | ConvertFrom-Json
      if ($rootPkg.version) { $appVer = [string]$rootPkg.version }
    } catch {}
  }
  $InstallerPath = Join-Path $RepoRoot "release\Termi-$appVer-win-x64-setup-unsigned-rc.exe"
}
if (-not $ChecksumsPath) {
  $ChecksumsPath = Join-Path $RepoRoot "release\SHA256SUMS.txt"
}
if (-not $ReportOutPath) {
  $ReportOutPath = Join-Path $RepoRoot "reports\clean-vm-qa-result.json"
}

$reportDir = Split-Path -Parent $ReportOutPath
if ($reportDir) {
  New-Item -ItemType Directory -Force -Path $reportDir | Out-Null
}
$logPath = Join-Path $reportDir "clean-vm-qa.log"
$utf8NoBom = [System.Text.UTF8Encoding]::new($false)

function Write-QaLog([string]$Message) {
  $line = "[{0}] {1}" -f (Get-Date).ToString("o"), $Message
  Write-Host $line
  try {
    [System.IO.File]::AppendAllText($logPath, $line + [Environment]::NewLine, $utf8NoBom)
  } catch {
    # Non-fatal if mapped folder write temporarily fails
  }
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

function Get-TermiUninstallEntry {
  return Get-ChildItem "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall" -ErrorAction SilentlyContinue |
    ForEach-Object { Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue } |
    Where-Object { ($_.DisplayName -eq "Termi" -or $_.DisplayName -like "Termi *") } |
    Select-Object -First 1
}

function Get-UserPathRaw {
  $prop = Get-ItemProperty -Path "HKCU:\Environment" -Name Path -ErrorAction SilentlyContinue
  if ($null -eq $prop -or $null -eq $prop.Path) { return "" }
  return [string]$prop.Path
}

function Test-UserPathContains([string]$DirPath) {
  $needle = $DirPath.TrimEnd('\').ToLowerInvariant()
  $raw = Get-UserPathRaw
  if (-not $raw) { return $false }
  return @($raw -split ';' | Where-Object { $_.Trim().TrimEnd('\').ToLowerInvariant() -eq $needle }).Count -gt 0
}

$steps = [System.Collections.Generic.List[object]]::new()
function Add-StepResult([string]$Name, [string]$Status, [string]$Detail) {
  Write-QaLog "[$Status] $Name — $Detail"
  $steps.Add([ordered]@{
    step   = $Name
    status = $Status
    detail = $Detail
  })
}

$installerLeaf = Split-Path -Leaf $InstallerPath
$actualHash = $null
$fatalError = $null
$modeLabel = if ($DryRun) { "dry-run" } else { "clean-vm-full" }

try {
  Write-QaLog "=== Termi Clean-VM QA Start (mode=$modeLabel, os=$([System.Environment]::OSVersion.VersionString)) ==="
  Write-QaLog "InstallerPath=$InstallerPath"
  Write-QaLog "ChecksumsPath=$ChecksumsPath"
  Write-QaLog "ReportOutPath=$ReportOutPath"

  # Step 1: SHA-256 verification against release/SHA256SUMS.txt
  if (-not (Test-Path $InstallerPath)) {
    Add-StepResult "sha256-verify" "FAIL" "Installer not found: $InstallerPath"
    throw "Installer not found: $InstallerPath"
  }
  $actualHash = (Get-FileHash -Algorithm SHA256 -Path $InstallerPath).Hash.ToLower()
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

  # Step 2: Pre-install snapshot of HKCU:\Console\%%Startup, Windows Terminal & HKCU:\Environment\Path
  $beforeConsole = Get-ConsoleStartupSnapshot
  $beforeWt = Get-WindowsTerminalSettingsHash
  $shimDir = Join-Path $env:LOCALAPPDATA "Termi\bin"
  $shimFile = Join-Path $shimDir "termi.cmd"
  $beforePathHadShim = Test-UserPathContains $shimDir
  Add-StepResult "pre-install-snapshot" "PASS" "Captured HKCU:\Console\%%Startup (exists=$($beforeConsole.exists)), Windows Terminal hash, and User PATH (hadShim=$beforePathHadShim)"

  if ($DryRun) {
    Add-StepResult "silent-nsis-install" "SKIPPED" "DryRun enabled; host OS untouched."
    Add-StepResult "launch-and-exit-smoke" "SKIPPED" "DryRun enabled; host OS untouched."
    Add-StepResult "cli-shim-and-hkcu-context-menu" "SKIPPED" "DryRun enabled; host OS untouched."
    Add-StepResult "silent-uninstall-and-residue" "SKIPPED" "DryRun enabled; host OS untouched."
  } else {
    # Step 3: Silent per-user NSIS install
    $installDir = Join-Path $env:LOCALAPPDATA "Programs\Termi"
    $installProc = Start-Process -FilePath $InstallerPath -ArgumentList "/S" -Wait -PassThru
    if ($installProc.ExitCode -ne 0) {
      Add-StepResult "silent-nsis-install" "FAIL" "NSIS exited with code $($installProc.ExitCode)"
      throw "Silent NSIS install failed with exit code $($installProc.ExitCode)."
    }

    $installedExe = Join-Path $installDir "Termi.exe"
    $bundledCliShim = Join-Path $installDir "resources\cli\termi.cmd"
    $uninstallerExe = Join-Path $installDir "Uninstall Termi.exe"
    $startMenuLnk = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\Termi.lnk"
    $uninstallReg = Get-TermiUninstallEntry

    if ((Test-Path $installedExe) -and (Test-Path $bundledCliShim) -and (Test-Path $uninstallerExe) -and ($null -ne $uninstallReg)) {
      Add-StepResult "silent-nsis-install" "PASS" "Installed to $installedExe; bundledCliShim=present; StartMenu=$(Test-Path $startMenuLnk); UninstallReg=present"
    } else {
      Add-StepResult "silent-nsis-install" "FAIL" "exe=$(Test-Path $installedExe) bundledCliShim=$(Test-Path $bundledCliShim) uninstaller=$(Test-Path $uninstallerExe) reg=$($null -ne $uninstallReg)"
      throw "Post-install verification failed."
    }

    # Step 4: Direct launch smoke test + clean exit + 0 leaked Termi processes
    $testUserData = Join-Path $env:TEMP ("termi-sandbox-qa-" + [guid]::NewGuid().ToString("N"))
    $env:TERMI_USER_DATA_DIR = $testUserData
    $appProc = Start-Process -FilePath $installedExe -PassThru
    Start-Sleep -Seconds 6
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
      Add-StepResult "launch-and-exit-smoke" "PASS" "Installed Termi.exe stayed live for 6s and exited with 0 leaked processes"
    } else {
      Add-StepResult "launch-and-exit-smoke" "FAIL" "stillRunning=$stillRunning, leaked=$($leaked.Count)"
    }

    # Step 5: Opt-in per-user CLI shim (`termi` in PATH) & HKCU Explorer context menu verification
    # (Matches apps/desktop/src/main/windows-shell/integration.ts; strictly HKCU-only)
    $hkcuDirKey = "HKCU:\Software\Classes\Directory\shell\Termi"
    $hkcuBgKey = "HKCU:\Software\Classes\Directory\Background\shell\Termi"
    New-Item -ItemType Directory -Force -Path $shimDir | Out-Null
    $shimContent = @(
      "@echo off",
      "rem Termi CLI Launcher Shim (per-user, reversible, non-conflicting with wt.exe)",
      "start `"`" `"$installedExe`" %*",
      ""
    ) -join "`r`n"
    [System.IO.File]::WriteAllText($shimFile, $shimContent, $utf8NoBom)

    $existingUserPath = Get-UserPathRaw
    $pathParts = @($existingUserPath -split ';' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
    if (-not (Test-UserPathContains $shimDir)) {
      $pathParts += $shimDir
      Set-ItemProperty -Path "HKCU:\Environment" -Name Path -Value ($pathParts -join ';') -Type ExpandString
    }
    $env:Path = "$shimDir;$env:Path"

    foreach ($k in @($hkcuDirKey, $hkcuBgKey)) {
      New-Item -Path "$k\command" -Force | Out-Null
      Set-ItemProperty -Path $k -Name "(default)" -Value "Open in Termi"
      Set-ItemProperty -Path $k -Name "Icon" -Value "$installedExe,0"
      Set-ItemProperty -Path "$k\command" -Name "(default)" -Value "`"$installedExe`" --cwd `"%V`""
    }

    $resolvedCmd = Get-Command termi -ErrorAction SilentlyContinue
    $shimResolved = ($null -ne $resolvedCmd) -and ($resolvedCmd.Source.ToLowerInvariant() -eq $shimFile.ToLowerInvariant())
    $pathHasShimNow = Test-UserPathContains $shimDir
    $dirKeyExists = Test-Path "$hkcuDirKey\command"
    $bgKeyExists = Test-Path "$hkcuBgKey\command"

    $shimLaunchOk = $false
    $shimLeaked = 0
    if ($shimResolved) {
      $shimUserData = Join-Path $env:TEMP ("termi-sandbox-shim-" + [guid]::NewGuid().ToString("N"))
      $env:TERMI_USER_DATA_DIR = $shimUserData
      Start-Process -FilePath "cmd.exe" -ArgumentList "/c", "termi" -WindowStyle Hidden | Out-Null
      Start-Sleep -Seconds 5
      $shimProcs = @(Get-Process -Name "Termi" -ErrorAction SilentlyContinue)
      $shimLaunchOk = $shimProcs.Count -gt 0
      foreach ($p in $shimProcs) {
        $null = $p.CloseMainWindow()
      }
      Start-Sleep -Seconds 2
      foreach ($p in @(Get-Process -Name "Termi" -ErrorAction SilentlyContinue)) {
        Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
      }
      Start-Sleep -Seconds 1
      $shimLeaked = @(Get-Process -Name "Termi" -ErrorAction SilentlyContinue).Count
      Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $shimUserData
      Remove-Item Env:\TERMI_USER_DATA_DIR -ErrorAction SilentlyContinue
    }

    if ($shimResolved -and $pathHasShimNow -and $dirKeyExists -and $bgKeyExists -and $shimLaunchOk -and $shimLeaked -eq 0) {
      Add-StepResult "cli-shim-and-hkcu-context-menu" "PASS" "termi resolved to $shimFile, PATH updated, launched via shim OK (0 leaked), HKCU Directory & Background keys verified"
    } else {
      Add-StepResult "cli-shim-and-hkcu-context-menu" "FAIL" "shimResolved=$shimResolved pathHasShim=$pathHasShimNow dirKey=$dirKeyExists bgKey=$bgKeyExists shimLaunchOk=$shimLaunchOk shimLeaked=$shimLeaked"
    }

    # Step 6: Unattended uninstall + zero residue (dir, shim, PATH, HKCU keys) + zero diff in Windows Terminal / Console\%%Startup
    $uninstProc = Start-Process -FilePath $uninstallerExe -ArgumentList "/currentuser", "/S" -Wait -PassThru
    for ($i = 0; $i -lt 20; $i++) {
      $stillReg = Get-TermiUninstallEntry
      $stillPath = Test-UserPathContains $shimDir
      if ((-not (Test-Path $installedExe)) -and (-not (Test-Path $shimFile)) -and (-not $stillPath) -and ($null -eq $stillReg)) { break }
      Start-Sleep -Seconds 1
    }

    $afterConsole = Get-ConsoleStartupSnapshot
    $afterWt = Get-WindowsTerminalSettingsHash
    $consoleMatch = (($beforeConsole | ConvertTo-Json -Compress) -eq ($afterConsole | ConvertTo-Json -Compress))
    $wtMatch = ($beforeWt.sha256 -eq $afterWt.sha256)
    $exeRemoved = -not (Test-Path $installedExe)
    $installDirRemoved = -not (Test-Path $installDir)
    $cliRemoved = -not (Test-Path $bundledCliShim)
    $shimRemoved = -not (Test-Path $shimFile)
    $shimDirRemoved = -not (Test-Path $shimDir)
    $pathCleaned = -not (Test-UserPathContains $shimDir)
    $lnkRemoved = -not (Test-Path $startMenuLnk)
    $ctxDirRemoved = -not (Test-Path $hkcuDirKey)
    $ctxBgRemoved = -not (Test-Path $hkcuBgKey)
    $regRemoved = ($null -eq (Get-TermiUninstallEntry))

    if (
      $uninstProc.ExitCode -eq 0 -and
      $exeRemoved -and
      $installDirRemoved -and
      $cliRemoved -and
      $shimRemoved -and
      $shimDirRemoved -and
      $pathCleaned -and
      $lnkRemoved -and
      $regRemoved -and
      $ctxDirRemoved -and
      $ctxBgRemoved -and
      $consoleMatch -and
      $wtMatch
    ) {
      Add-StepResult "silent-uninstall-and-residue" "PASS" "Clean uninstall verified; zero residue (installDir, termi.cmd, PATH entry, HKCU Explorer keys, uninstall reg) and zero diff in HKCU:\Console\%%Startup & Windows Terminal"
    } else {
      Add-StepResult "silent-uninstall-and-residue" "FAIL" "exit=$($uninstProc.ExitCode) exeRemoved=$exeRemoved installDirRemoved=$installDirRemoved cliRemoved=$cliRemoved shimRemoved=$shimRemoved shimDirRemoved=$shimDirRemoved pathCleaned=$pathCleaned lnkRemoved=$lnkRemoved regRemoved=$regRemoved ctxDirRemoved=$ctxDirRemoved ctxBgRemoved=$ctxBgRemoved consoleMatch=$consoleMatch wtMatch=$wtMatch"
    }
  }
} catch {
  $fatalError = $_.Exception.Message
  Write-QaLog "[FATAL] $fatalError"
} finally {
  $failedCount = @($steps | Where-Object { $_.status -eq "FAIL" }).Count
  $overall = if ($DryRun) {
    if ($fatalError -or $failedCount -gt 0) { "FAIL" } else { "DRY_RUN_PASS" }
  } else {
    if ($fatalError -or $failedCount -gt 0 -or $steps.Count -eq 0) { "FAIL" } else { "PASS" }
  }

  $result = [ordered]@{
    mode          = $modeLabel
    timestamp     = (Get-Date).ToString("o")
    osVersion     = [System.Environment]::OSVersion.VersionString
    installer     = $installerLeaf
    sha256        = $actualHash
    overallStatus = $overall
    fatalError    = $fatalError
    logFile       = $logPath
    steps         = $steps
  }

  try {
    $json = $result | ConvertTo-Json -Depth 6
    [System.IO.File]::WriteAllText($ReportOutPath, $json + [Environment]::NewLine, $utf8NoBom)
    Write-QaLog "Wrote report to $ReportOutPath (overallStatus=$overall)"
    Write-Host $json
  } catch {
    Write-Host "ERROR: Failed to write report to ${ReportOutPath}: $($_.Exception.Message)"
  }
}

if ($overall -eq "FAIL") { exit 1 }
exit 0
