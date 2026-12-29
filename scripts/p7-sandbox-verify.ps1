param(
  [string]$StageDir = "C:\termi-p7-stage",
  [string]$RepoRoot = "C:\termi",
  [string]$ReportOutPath = "C:\termi-reports-out\p7-clean-vm-updater-result.json",
  [switch]$ElevatedRetry
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$reportDir = Split-Path -Parent $ReportOutPath
if ($reportDir) {
  New-Item -ItemType Directory -Force -Path $reportDir | Out-Null
}
$logPath = Join-Path $reportDir "p7-clean-vm-updater.log"
$utf8NoBom = [System.Text.UTF8Encoding]::new($false)

$currentIdentity = [Security.Principal.WindowsIdentity]::GetCurrent()
$currentPrincipal = [Security.Principal.WindowsPrincipal]::new($currentIdentity)
$isAdmin = $currentPrincipal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

# Windows Sandbox <LogonCommand> starts medium-integrity PowerShell even though WDAGUtilityAccount
# is an administrator with ConsentPromptBehaviorAdmin=0. Self-elevate cleanly before LocalMachine cert import.
if (-not $isAdmin -and -not $ElevatedRetry) {
  $relaunchLine = "[{0}] Non-elevated Sandbox logon shell detected; relaunching elevated (-Verb RunAs)..." -f (Get-Date).ToString("o")
  Write-Host $relaunchLine
  try {
    [System.IO.File]::WriteAllText($logPath, $relaunchLine + [Environment]::NewLine, $utf8NoBom)
  } catch {}
  Start-Process -FilePath "powershell.exe" -Verb RunAs -ArgumentList @(
    "-NoExit",
    "-ExecutionPolicy", "Bypass",
    "-File", $PSCommandPath,
    "-StageDir", $StageDir,
    "-RepoRoot", $RepoRoot,
    "-ReportOutPath", $ReportOutPath,
    "-ElevatedRetry"
  ) | Out-Null
  exit 0
}

# Start fresh log for the elevated verification run
[System.IO.File]::WriteAllText($logPath, "", $utf8NoBom)

function Write-P7Log([string]$Message) {
  $line = "[{0}] {1}" -f (Get-Date).ToString("o"), $Message
  Write-Host $line
  try {
    [System.IO.File]::AppendAllText($logPath, $line + [Environment]::NewLine, $utf8NoBom)
  } catch {}
}

$scenarios = [System.Collections.Generic.List[object]]::new()
function Add-Scenario([string]$Id, [string]$Status, [string]$Detail) {
  Write-P7Log "[$Status] $Id — $Detail"
  $scenarios.Add([ordered]@{
    scenario = $Id
    status   = $Status
    detail   = $Detail
  })
}

function Get-Sha512Base64([string]$FilePath) {
  $sha = [System.Security.Cryptography.SHA512]::Create()
  $stream = [System.IO.File]::OpenRead($FilePath)
  try {
    return [Convert]::ToBase64String($sha.ComputeHash($stream))
  } finally {
    $stream.Dispose()
    $sha.Dispose()
  }
}

function Write-LatestYml([string]$OutFile, [string]$Version, [string]$ArtifactName, [string]$Sha512B64, [long]$Size) {
  $lines = @(
    "version: $Version",
    "files:",
    "  - url: $ArtifactName",
    "    sha512: $Sha512B64",
    "    size: $Size",
    "path: $ArtifactName",
    "sha512: $Sha512B64",
    "releaseDate: '$((Get-Date).ToUniversalTime().ToString('o'))'",
    ""
  )
  [System.IO.File]::WriteAllText($OutFile, ($lines -join "`n"), $utf8NoBom)
}

function Invoke-TermiUpdaterSmoke([string]$ExePath, [string]$Mode, [string]$FeedUrl, [string]$UserDataDir) {
  if (Test-Path $UserDataDir) { Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $UserDataDir }
  New-Item -ItemType Directory -Force -Path $UserDataDir | Out-Null

  $saved = @{}
  foreach ($k in @("TERMI_USER_DATA_DIR", "TERMI_UPDATER_SMOKE", "TERMI_UPDATE_FEED_URL")) {
    $saved[$k] = [System.Environment]::GetEnvironmentVariable($k, "Process")
  }
  try {
    $env:TERMI_USER_DATA_DIR = $UserDataDir
    $env:TERMI_UPDATER_SMOKE = $Mode
    if ($FeedUrl) { $env:TERMI_UPDATE_FEED_URL = $FeedUrl } else { Remove-Item Env:\TERMI_UPDATE_FEED_URL -ErrorAction SilentlyContinue }

    $proc = Start-Process -FilePath $ExePath -PassThru
    if (-not $proc.WaitForExit(90000)) {
      Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
      throw "Termi updater smoke ($Mode) timed out after 90s."
    }
    Start-Sleep -Milliseconds 500
    $resFile = Join-Path $UserDataDir "updater-smoke-result.json"
    if (-not (Test-Path $resFile)) {
      throw "Missing updater-smoke-result.json after mode=$Mode (exit=$($proc.ExitCode))."
    }
    return (Get-Content -Raw -LiteralPath $resFile | ConvertFrom-Json)
  } finally {
    foreach ($k in $saved.Keys) {
      [System.Environment]::SetEnvironmentVariable($k, $saved[$k], "Process")
    }
  }
}

$localStageDir = Join-Path $env:TEMP "termi-p7-local"
$feedDir = Join-Path $env:TEMP "termi-p7-feed"
$serverProc = $null
$serverScriptPath = Join-Path $env:TEMP "termi-p7-feed-server.ps1"
$modeFlagPath = Join-Path $feedDir "server-mode.txt"
$fatalError = $null
$manifestObj = $null
$installDir = Join-Path $env:LOCALAPPDATA "Programs\Termi"
$installedExe = Join-Path $installDir "Termi.exe"
$uninstallerExe = Join-Path $installDir "Uninstall Termi.exe"
$port = 49321
$feedBaseUrl = "http://127.0.0.1:$port/"

function Test-CertInLocalMachineStores([string]$Thumbprint) {
  $inRoot = Test-Path "Cert:\LocalMachine\Root\$Thumbprint"
  $inPub = Test-Path "Cert:\LocalMachine\TrustedPublisher\$Thumbprint"
  return [ordered]@{ inRoot = $inRoot; inTrustedPublisher = $inPub; ok = ($inRoot -and $inPub) }
}

function Install-SandboxTestCert([string]$LocalCerPath, [string]$ExpectedThumbprint) {
  $exists = Test-Path -LiteralPath $LocalCerPath -PathType Leaf
  $fileLen = if ($exists) { (Get-Item -LiteralPath $LocalCerPath).Length } else { -1 }
  Write-P7Log "Install-SandboxTestCert: path=$LocalCerPath exists=$exists bytes=$fileLen expectedThumbprint=$ExpectedThumbprint"
  if (-not $exists -or $fileLen -le 0) {
    throw "Local test certificate missing or empty at $LocalCerPath"
  }

  # Method 1: certutil.exe -addstore -f Root / TrustedPublisher
  $certutilOk = $true
  foreach ($storeName in @("Root", "TrustedPublisher")) {
    try {
      $prevEap = $ErrorActionPreference
      $ErrorActionPreference = "Continue"
      $out = & certutil.exe -addstore -f $storeName $LocalCerPath 2>&1
      $exitCode = $LASTEXITCODE
      $ErrorActionPreference = $prevEap
      $outText = ($out | ForEach-Object { [string]$_ }) -join " | "
      Write-P7Log "certutil -addstore -f $storeName exit=$exitCode output=$outText"
      if ($exitCode -ne 0) { $certutilOk = $false }
    } catch {
      $ErrorActionPreference = "Stop"
      Write-P7Log "certutil -addstore -f $storeName threw: $($_.Exception.Message)"
      $certutilOk = $false
    }
  }

  $check1 = Test-CertInLocalMachineStores $ExpectedThumbprint
  Write-P7Log "Post-certutil store check: inRoot=$($check1.inRoot) inTrustedPublisher=$($check1.inTrustedPublisher)"
  if ($certutilOk -and $check1.ok) {
    Write-P7Log "Installed test cert via certutil.exe into LocalMachine\Root & TrustedPublisher."
    return
  }

  # Method 2 (fallback): Raw bytes -> X509Certificate2 -> X509Store.Open('ReadWrite')
  Write-P7Log "Falling back to .NET X509Certificate2(ReadAllBytes) + X509Store('LocalMachine', ReadWrite)..."
  $method2Error = $null
  try {
    $cerBytes = [System.IO.File]::ReadAllBytes($LocalCerPath)
    $x509 = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new($cerBytes)
    Write-P7Log "Loaded X509Certificate2 subject=$($x509.Subject) thumbprint=$($x509.Thumbprint)"
    foreach ($storeName in @("Root", "TrustedPublisher")) {
      $store = [System.Security.Cryptography.X509Certificates.X509Store]::new($storeName, [System.Security.Cryptography.X509Certificates.StoreLocation]::LocalMachine)
      try {
        $store.Open([System.Security.Cryptography.X509Certificates.OpenFlags]::ReadWrite)
        $store.Add($x509)
        Write-P7Log "X509Store($storeName, LocalMachine).Add succeeded."
      } finally {
        $store.Close()
      }
    }
  } catch {
    $method2Error = $_.Exception.Message
    Write-P7Log "Method 2 (.NET X509Store) failed: $method2Error"
  }

  $check2 = Test-CertInLocalMachineStores $ExpectedThumbprint
  Write-P7Log "Post-X509Store check: inRoot=$($check2.inRoot) inTrustedPublisher=$($check2.inTrustedPublisher)"
  if ($check2.ok) {
    Write-P7Log "Installed test cert via .NET X509Store into LocalMachine\Root & TrustedPublisher."
    return
  }

  # Total failure diagnostics (never bypass signature verification)
  Write-P7Log "=== CERT IMPORT FAILURE DIAGNOSTICS ==="
  try {
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    $wg = (& whoami.exe /groups 2>&1 | ForEach-Object { [string]$_ }) -join "`n"
    $ErrorActionPreference = $prevEap
    Write-P7Log "whoami /groups:`n$wg"
  } catch {
    $ErrorActionPreference = "Stop"
    Write-P7Log "whoami /groups failed: $($_.Exception.Message)"
  }
  Write-P7Log "LocalCer check: path=$LocalCerPath exists=$(Test-Path -LiteralPath $LocalCerPath) bytes=$((Get-Item -LiteralPath $LocalCerPath -ErrorAction SilentlyContinue).Length)"
  try {
    $aclText = (Get-Acl "HKLM:\SOFTWARE\Microsoft\SystemCertificates\Root").Access | Format-Table -AutoSize | Out-String
    Write-P7Log "ACL HKLM:\SOFTWARE\Microsoft\SystemCertificates\Root:`n$aclText"
  } catch {
    Write-P7Log "Get-Acl failed: $($_.Exception.Message)"
  }
  throw "Failed to import test certificate into LocalMachine\Root & TrustedPublisher (certutilOk=$certutilOk, inRoot=$($check2.inRoot), inTrustedPublisher=$($check2.inTrustedPublisher), method2Error=$method2Error)"
}

try {
  Write-P7Log "=== Termi P7 Clean-VM Updater & Test-Cert Verification Start ==="
  Write-P7Log "OS=$([System.Environment]::OSVersion.VersionString) IsElevated=$isAdmin StageDir=$StageDir"

  $manifestPath = Join-Path $StageDir "manifest.json"
  if (-not (Test-Path $manifestPath)) { throw "Missing manifest.json in $StageDir" }
  $manifestObj = Get-Content -Raw -LiteralPath $manifestPath | ConvertFrom-Json

  $cerSrcPath = Join-Path $StageDir "termi-p7-test-cert.cer"
  $v1SrcExe = Join-Path $StageDir "v1\$($manifestObj.v1Installer)"
  $v2SrcExe = Join-Path $StageDir "v2\$($manifestObj.v2Installer)"
  $v2SrcLatestYml = Join-Path $StageDir "v2\latest.yml"
  $v2SrcTampered = Join-Path $StageDir "v2\$($manifestObj.v2TamperedFile)"
  $unsignedRcSrcExe = Join-Path $RepoRoot "release\Termi-0.2.0-win-x64-setup-unsigned-rc.exe"

  # Copy all inputs off read-only mapped folders onto real local NTFS inside Sandbox
  if (Test-Path $localStageDir) { Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $localStageDir }
  New-Item -ItemType Directory -Force -Path $localStageDir | Out-Null

  $cerPath = Join-Path $localStageDir "termi-p7-test-cert.cer"
  $v1Exe = Join-Path $localStageDir $manifestObj.v1Installer
  $v2Exe = Join-Path $localStageDir $manifestObj.v2Installer
  $v2LatestYml = Join-Path $localStageDir "latest.yml"
  $v2Tampered = Join-Path $localStageDir $manifestObj.v2TamperedFile
  $unsignedRcExe = Join-Path $localStageDir "Termi-0.2.0-win-x64-setup-unsigned-rc.exe"

  [System.IO.File]::WriteAllBytes($cerPath, [System.IO.File]::ReadAllBytes($cerSrcPath))
  Copy-Item -LiteralPath $v1SrcExe -Destination $v1Exe -Force
  Copy-Item -LiteralPath $v2SrcExe -Destination $v2Exe -Force
  Copy-Item -LiteralPath $v2SrcLatestYml -Destination $v2LatestYml -Force
  Copy-Item -LiteralPath $v2SrcTampered -Destination $v2Tampered -Force
  if (Test-Path -LiteralPath $unsignedRcSrcExe) {
    Copy-Item -LiteralPath $unsignedRcSrcExe -Destination $unsignedRcExe -Force
  }
  Write-P7Log "Copied staged cert/binaries from mapped folders to local NTFS: $localStageDir"

  # Determine expected thumbprint from manifest or local .cer bytes
  $expectedThumbprint = if ($manifestObj.PSObject.Properties.Name -contains "certThumbprint" -and $manifestObj.certThumbprint) {
    [string]$manifestObj.certThumbprint
  } else {
    ([System.Security.Cryptography.X509Certificates.X509Certificate2]::new([System.IO.File]::ReadAllBytes($cerPath))).Thumbprint
  }

  # Import ephemeral public test cert into Sandbox Root & TrustedPublisher (isolated disposable VM)
  Install-SandboxTestCert -LocalCerPath $cerPath -ExpectedThumbprint $expectedThumbprint

  # Start local loopback HTTP feed server (supports normal & abort-40 modes)
  New-Item -ItemType Directory -Force -Path $feedDir | Out-Null
  [System.IO.File]::WriteAllText($modeFlagPath, "normal", $utf8NoBom)
  $serverScript = @"
param([int]`$Port, [string]`$FeedDir)
`$listener = [System.Net.HttpListener]::new()
`$listener.Prefixes.Add("http://127.0.0.1:`$Port/")
`$listener.Start()
while (`$listener.IsListening) {
  try {
    `$ctx = `$listener.GetContext()
    `$rel = `$ctx.Request.Url.AbsolutePath.TrimStart('/')
    if (`$rel -eq '__health') {
      `$okBytes = [System.Text.Encoding]::UTF8.GetBytes('OK')
      `$ctx.Response.StatusCode = 200
      `$ctx.Response.ContentType = 'text/plain; charset=utf-8'
      `$ctx.Response.ContentLength64 = `$okBytes.Length
      `$ctx.Response.OutputStream.Write(`$okBytes, 0, `$okBytes.Length)
      `$ctx.Response.Close()
      continue
    }
    `$target = Join-Path `$FeedDir `$rel
    if (-not `$rel -or -not (Test-Path `$target -PathType Leaf)) {
      `$ctx.Response.StatusCode = 404
      `$ctx.Response.Close()
      continue
    }
    `$modeFile = Join-Path `$FeedDir "server-mode.txt"
    `$mode = if (Test-Path `$modeFile) { (Get-Content -Raw `$modeFile).Trim() } else { "normal" }
    `$bytes = [System.IO.File]::ReadAllBytes(`$target)
    `$ctx.Response.ContentType = if (`$rel.EndsWith('.yml')) { 'text/plain; charset=utf-8' } else { 'application/octet-stream' }
    `$ctx.Response.ContentLength64 = `$bytes.Length
    if (`$mode -eq 'abort-40' -and -not `$rel.EndsWith('.yml')) {
      `$partial = [int][Math]::Floor(`$bytes.Length * 0.4)
      `$ctx.Response.OutputStream.Write(`$bytes, 0, `$partial)
      `$ctx.Response.OutputStream.Flush()
      `$ctx.Response.Abort()
      continue
    }
    `$ctx.Response.OutputStream.Write(`$bytes, 0, `$bytes.Length)
    `$ctx.Response.Close()
  } catch {
    # ignore aborted client connections
  }
}
"@
  [System.IO.File]::WriteAllText($serverScriptPath, $serverScript, $utf8NoBom)
  $serverProc = Start-Process -FilePath "powershell.exe" -ArgumentList @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", $serverScriptPath, "-Port", "$port", "-FeedDir", $feedDir) -PassThru -WindowStyle Hidden
  $serverReady = $false
  for ($try = 0; $try -lt 20; $try++) {
    Start-Sleep -Milliseconds 300
    try {
      $health = Invoke-WebRequest -Uri ($feedBaseUrl + "__health") -UseBasicParsing -TimeoutSec 2
      if ($health.StatusCode -eq 200) { $serverReady = $true; break }
    } catch {}
  }
  if (-not $serverReady) { throw "Local loopback feed server failed health check at $feedBaseUrl" }
  Write-P7Log "Local loopback feed server healthy at $feedBaseUrl"

  # === Scenario (a): Valid Authenticode signature & silent install of 0.2.0-test.1 ===
  $sigV1 = Get-AuthenticodeSignature -LiteralPath $v1Exe
  $sigV2 = Get-AuthenticodeSignature -LiteralPath $v2Exe
  $instV1 = Start-Process -FilePath $v1Exe -ArgumentList "/S" -Wait -PassThru
  $sigInstalled = Get-AuthenticodeSignature -LiteralPath $installedExe
  $udA = Join-Path $env:TEMP "termi-p7-ud-a"
  $statusA = Invoke-TermiUpdaterSmoke -ExePath $installedExe -Mode "status" -FeedUrl "" -UserDataDir $udA

  if (
    $sigV1.Status -eq "Valid" -and
    $sigV2.Status -eq "Valid" -and
    $sigInstalled.Status -eq "Valid" -and
    $instV1.ExitCode -eq 0 -and
    $statusA.finalState.currentVersion -eq "0.2.0-test.1" -and
    $statusA.finalState.channel -eq "signed-release" -and
    $statusA.finalState.autoUpdateEnabled -eq $true
  ) {
    Add-Scenario "a-valid-signature-and-install" "PASS" "v1/v2/installed Termi.exe Authenticode Status=Valid (signer=$($sigInstalled.SignerCertificate.Subject)); version=$($statusA.finalState.currentVersion); autoUpdateEnabled=true"
  } else {
    Add-Scenario "a-valid-signature-and-install" "FAIL" "sigV1=$($sigV1.Status) sigV2=$($sigV2.Status) sigInstalled=$($sigInstalled.Status) instExit=$($instV1.ExitCode) ver=$($statusA.finalState.currentVersion) auto=$($statusA.finalState.autoUpdateEnabled)"
  }

  # === Scenario (b): Real upgrade 0.2.0-test.1 -> 0.2.0-test.2 via loopback latest.yml ===
  Get-ChildItem $feedDir -File | Where-Object { $_.Name -ne "server-mode.txt" } | Remove-Item -Force -ErrorAction SilentlyContinue
  Copy-Item -LiteralPath $v2Exe -Destination (Join-Path $feedDir $manifestObj.v2Installer) -Force
  Copy-Item -LiteralPath $v2LatestYml -Destination (Join-Path $feedDir "latest.yml") -Force
  [System.IO.File]::WriteAllText($modeFlagPath, "normal", $utf8NoBom)

  $udB = Join-Path $env:TEMP "termi-p7-ud-b"
  $dlB = Invoke-TermiUpdaterSmoke -ExePath $installedExe -Mode "check-and-download" -FeedUrl $feedBaseUrl -UserDataDir $udB
  if ($dlB.finalState.phase -eq "ready" -and $dlB.finalState.stagedFilePath -and (Test-Path $dlB.finalState.stagedFilePath)) {
    $instV2 = Start-Process -FilePath $dlB.finalState.stagedFilePath -ArgumentList "/S" -Wait -PassThru
    Start-Sleep -Seconds 2
    $udB2 = Join-Path $env:TEMP "termi-p7-ud-b-after"
    $statusB = Invoke-TermiUpdaterSmoke -ExePath $installedExe -Mode "status" -FeedUrl "" -UserDataDir $udB2
    if ($instV2.ExitCode -eq 0 -and $statusB.finalState.currentVersion -eq "0.2.0-test.2") {
      Add-Scenario "b-upgrade-v1-to-v2" "PASS" "Downloaded, verified SHA-512 & Authenticode ($($dlB.finalState.verifiedSigner)), upgraded cleanly to v$($statusB.finalState.currentVersion)"
    } else {
      Add-Scenario "b-upgrade-v1-to-v2" "FAIL" "instV2Exit=$($instV2.ExitCode) postVersion=$($statusB.finalState.currentVersion)"
    }
  } else {
    Add-Scenario "b-upgrade-v1-to-v2" "FAIL" "downloadPhase=$($dlB.finalState.phase) errorCode=$($dlB.finalState.errorCode) detail=$($dlB.finalState.errorDetail)"
  }

  # === Scenario (c1): Tampered byte with original SHA-512 -> SHA512_MISMATCH ===
  $goodV2Sha512 = Get-Sha512Base64 $v2Exe
  $v2Size = (Get-Item -LiteralPath $v2Exe).Length
  Get-ChildItem $feedDir -File | Where-Object { $_.Name -ne "server-mode.txt" } | Remove-Item -Force -ErrorAction SilentlyContinue
  Copy-Item -LiteralPath $v2Tampered -Destination (Join-Path $feedDir "Termi-0.2.0-test.3-win-x64-setup.exe") -Force
  Write-LatestYml -OutFile (Join-Path $feedDir "latest.yml") -Version "0.2.0-test.3" -ArtifactName "Termi-0.2.0-test.3-win-x64-setup.exe" -Sha512B64 $goodV2Sha512 -Size $v2Size
  $udC1 = Join-Path $env:TEMP "termi-p7-ud-c1"
  $resC1 = Invoke-TermiUpdaterSmoke -ExePath $installedExe -Mode "check-and-download" -FeedUrl $feedBaseUrl -UserDataDir $udC1
  if ($resC1.finalState.errorCode -eq "SHA512_MISMATCH" -and @($resC1.remainingStagingFiles).Count -eq 0) {
    Add-Scenario "c1-reject-tampered-sha512" "PASS" "Rejected tampered installer with SHA512_MISMATCH and deleted .part file"
  } else {
    Add-Scenario "c1-reject-tampered-sha512" "FAIL" "phase=$($resC1.finalState.phase) errorCode=$($resC1.finalState.errorCode) remaining=$($resC1.remainingStagingFiles -join ',')"
  }

  # === Scenario (c2): Tampered byte with attacker-recomputed SHA-512 -> SIGNATURE_INVALID (HashMismatch, never VerifierError/ParserError) ===
  $tamperedSha512 = Get-Sha512Base64 $v2Tampered
  Write-LatestYml -OutFile (Join-Path $feedDir "latest.yml") -Version "0.2.0-test.3" -ArtifactName "Termi-0.2.0-test.3-win-x64-setup.exe" -Sha512B64 $tamperedSha512 -Size (Get-Item -LiteralPath $v2Tampered).Length
  $udC2 = Join-Path $env:TEMP "termi-p7-ud-c2"
  $resC2 = Invoke-TermiUpdaterSmoke -ExePath $installedExe -Mode "check-and-download" -FeedUrl $feedBaseUrl -UserDataDir $udC2
  $c2Detail = [string]$resC2.finalState.errorDetail
  if (
    $resC2.finalState.errorCode -eq "SIGNATURE_INVALID" -and
    $c2Detail -match "HashMismatch" -and
    $c2Detail -notmatch "ParserError|UnknownError|VerifierError" -and
    @($resC2.remainingStagingFiles).Count -eq 0
  ) {
    Add-Scenario "c2-reject-tampered-recomputed-sha" "PASS" "Rejected tampered binary with recomputed SHA-512 via SIGNATURE_INVALID (HashMismatch) and deleted .part file; detail=$c2Detail"
  } else {
    Add-Scenario "c2-reject-tampered-recomputed-sha" "FAIL" "phase=$($resC2.finalState.phase) errorCode=$($resC2.finalState.errorCode) remaining=$($resC2.remainingStagingFiles -join ',') detail=$c2Detail"
  }

  # === Scenario (c3): Unsigned RC installer with matching SHA-512 -> SIGNATURE_INVALID (NotSigned, never VerifierError/ParserError) ===
  if (Test-Path $unsignedRcExe) {
    $rcSha512 = Get-Sha512Base64 $unsignedRcExe
    $rcSize = (Get-Item -LiteralPath $unsignedRcExe).Length
    Copy-Item -LiteralPath $unsignedRcExe -Destination (Join-Path $feedDir "Termi-0.2.0-test.3-win-x64-setup.exe") -Force
    Write-LatestYml -OutFile (Join-Path $feedDir "latest.yml") -Version "0.2.0-test.3" -ArtifactName "Termi-0.2.0-test.3-win-x64-setup.exe" -Sha512B64 $rcSha512 -Size $rcSize
    $udC3 = Join-Path $env:TEMP "termi-p7-ud-c3"
    $resC3 = Invoke-TermiUpdaterSmoke -ExePath $installedExe -Mode "check-and-download" -FeedUrl $feedBaseUrl -UserDataDir $udC3
    $c3Detail = [string]$resC3.finalState.errorDetail
    if (
      $resC3.finalState.errorCode -eq "SIGNATURE_INVALID" -and
      $c3Detail -match "NotSigned" -and
      $c3Detail -notmatch "ParserError|UnknownError|VerifierError" -and
      @($resC3.remainingStagingFiles).Count -eq 0
    ) {
      Add-Scenario "c3-reject-unsigned-rc" "PASS" "Rejected unsigned RC installer with SIGNATURE_INVALID (NotSigned) and deleted .part file; detail=$c3Detail"
    } else {
      Add-Scenario "c3-reject-unsigned-rc" "FAIL" "phase=$($resC3.finalState.phase) errorCode=$($resC3.finalState.errorCode) remaining=$($resC3.remainingStagingFiles -join ',') detail=$c3Detail"
    }
  } else {
    Add-Scenario "c3-reject-unsigned-rc" "FAIL" "Unsigned RC installer not found at $unsignedRcExe"
  }

  # === Scenario (d1): Interrupted mid-download (TCP abort at 40%) -> DOWNLOAD_INTERRUPTED & healthy app ===
  Copy-Item -LiteralPath $v2Exe -Destination (Join-Path $feedDir "Termi-0.2.0-test.3-win-x64-setup.exe") -Force
  Write-LatestYml -OutFile (Join-Path $feedDir "latest.yml") -Version "0.2.0-test.3" -ArtifactName "Termi-0.2.0-test.3-win-x64-setup.exe" -Sha512B64 $goodV2Sha512 -Size $v2Size
  [System.IO.File]::WriteAllText($modeFlagPath, "abort-40", $utf8NoBom)
  $udD1 = Join-Path $env:TEMP "termi-p7-ud-d1"
  $resD1 = Invoke-TermiUpdaterSmoke -ExePath $installedExe -Mode "check-and-download" -FeedUrl $feedBaseUrl -UserDataDir $udD1
  [System.IO.File]::WriteAllText($modeFlagPath, "normal", $utf8NoBom)
  if ($resD1.finalState.phase -eq "rolled-back" -and $resD1.finalState.errorCode -eq "DOWNLOAD_INTERRUPTED" -and @($resD1.remainingStagingFiles).Count -eq 0) {
    Add-Scenario "d1-interrupted-download-recovery" "PASS" "Aborted 40% transfer cleaned .part file and transitioned to rolled-back (DOWNLOAD_INTERRUPTED)"
  } else {
    Add-Scenario "d1-interrupted-download-recovery" "FAIL" "phase=$($resD1.finalState.phase) errorCode=$($resD1.finalState.errorCode) remaining=$($resD1.remainingStagingFiles -join ',')"
  }

  # === Scenario (d2): Interrupted install journal rollback reconciliation ===
  $udD2 = Join-Path $env:TEMP "termi-p7-ud-d2"
  $resD2 = Invoke-TermiUpdaterSmoke -ExePath $installedExe -Mode "rollback-install" -FeedUrl "" -UserDataDir $udD2
  if ($resD2.staleCleaned -eq $true -and $resD2.finalState.phase -eq "rolled-back" -and $resD2.finalState.errorCode -eq "INSTALL_FAILED_ROLLED_BACK" -and $resD2.finalState.currentVersion -eq "0.2.0-test.2") {
    Add-Scenario "d2-interrupted-install-rollback" "PASS" "Cleaned stale .part & journal, reported rolled-back (INSTALL_FAILED_ROLLED_BACK), kept healthy v0.2.0-test.2"
  } else {
    Add-Scenario "d2-interrupted-install-rollback" "FAIL" "staleCleaned=$($resD2.staleCleaned) phase=$($resD2.finalState.phase) errorCode=$($resD2.finalState.errorCode) ver=$($resD2.finalState.currentVersion)"
  }

  # Uninstall Termi cleanly from Sandbox
  if (Test-Path $uninstallerExe) {
    Start-Process -FilePath $uninstallerExe -ArgumentList "/currentuser", "/S" -Wait | Out-Null
    Start-Sleep -Seconds 2
  }
} catch {
  $fatalError = $_.Exception.Message
  Write-P7Log "[FATAL] $fatalError"
  if ($_.InvocationInfo -and $_.InvocationInfo.PositionMessage) {
    Write-P7Log "[FATAL_POS] $($_.InvocationInfo.PositionMessage.Trim())"
  }
} finally {
  if ($serverProc -and -not $serverProc.HasExited) {
    Stop-Process -Id $serverProc.Id -Force -ErrorAction SilentlyContinue
  }
  Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $feedDir
  Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $localStageDir
  Remove-Item -Force -ErrorAction SilentlyContinue $serverScriptPath

  $failedCount = @($scenarios | Where-Object { $_.status -eq "FAIL" }).Count
  $overall = if ($fatalError -or $failedCount -gt 0 -or $scenarios.Count -eq 0) { "FAIL" } else { "PASS" }

  $result = [ordered]@{
    mode          = "clean-vm-test-cert-updater"
    certKind      = "ephemeral-self-signed-test-cert"
    timestamp     = (Get-Date).ToString("o")
    osVersion     = [System.Environment]::OSVersion.VersionString
    v1Sha256      = if ($manifestObj) { $manifestObj.v1Sha256 } else { $null }
    v2Sha256      = if ($manifestObj) { $manifestObj.v2Sha256 } else { $null }
    overallStatus = $overall
    fatalError    = $fatalError
    logFile       = $logPath
    scenarios     = $scenarios
  }

  $json = $result | ConvertTo-Json -Depth 6
  [System.IO.File]::WriteAllText($ReportOutPath, $json + [Environment]::NewLine, $utf8NoBom)
  Write-P7Log "Wrote P7 report to $ReportOutPath (overallStatus=$overall)"
  Write-Host $json
}

if ($overall -eq "FAIL") { exit 1 }
exit 0
