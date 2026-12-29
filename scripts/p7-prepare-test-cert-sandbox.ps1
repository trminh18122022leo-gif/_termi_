param(
  [string]$RepoRoot = "C:\termi",
  [string]$StageDir = ""
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$utf8NoBom = [System.Text.UTF8Encoding]::new($false)
$timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
if (-not $StageDir) {
  $StageDir = Join-Path $env:TEMP "termi-p7-sandbox-$timestamp"
}
$signingTempDir = Join-Path $env:TEMP "termi-p7-signing-key-$timestamp"
$v1Dir = Join-Path $StageDir "v1"
$v2Dir = Join-Path $StageDir "v2"
$cerPath = Join-Path $StageDir "termi-p7-test-cert.cer"
$pfxPath = Join-Path $signingTempDir "termi-p7-ephemeral.pfx"
$certSubject = "CN=Termi P7 Test Signing"
$thumbprint = $null

New-Item -ItemType Directory -Force -Path $StageDir, $v1Dir, $v2Dir, $signingTempDir | Out-Null

# Save/restore env vars strictly
$savedEnv = @{}
foreach ($k in @("WIN_CSC_LINK", "WIN_CSC_KEY_PASSWORD", "WIN_CSC_PUBLISHER_NAME", "WIN_CSC_CERT_THUMBPRINT", "ELECTRON_BUILDER_OFFLINE", "TERMI_UPDATE_OWNER", "TERMI_UPDATE_REPO")) {
  $savedEnv[$k] = [System.Environment]::GetEnvironmentVariable($k, "Process")
}

try {
  Write-Host "[p7-prepare] Generating ephemeral self-signed Code Signing cert in CurrentUser\My ($certSubject)..."
  $cert = New-SelfSignedCertificate `
    -Type CodeSigningCert `
    -Subject $certSubject `
    -KeyAlgorithm RSA `
    -KeyLength 2048 `
    -HashAlgorithm SHA256 `
    -CertStoreLocation "Cert:\CurrentUser\My" `
    -NotAfter (Get-Date).AddDays(2) `
    -FriendlyName "Termi P7 Ephemeral Test Cert"
  $certThumbprint = $cert.Thumbprint
  $thumbprint = $certThumbprint

  $rawPassword = ([Guid]::NewGuid().ToString("N")) + "!A9"
  $secPassword = ConvertTo-SecureString -String $rawPassword -Force -AsPlainText

  Export-PfxCertificate -Cert "Cert:\CurrentUser\My\$thumbprint" -FilePath $pfxPath -Password $secPassword | Out-Null
  Export-Certificate -Cert "Cert:\CurrentUser\My\$thumbprint" -FilePath $cerPath -Force | Out-Null

  # Remove private key cert from host certificate store immediately after PFX export
  Remove-Item "Cert:\CurrentUser\My\$thumbprint" -DeleteKey -ErrorAction SilentlyContinue
  $thumbprint = $null
  Write-Host "[p7-prepare] Exported public cert to $cerPath and removed cert from host CurrentUser\My."

  $env:WIN_CSC_LINK = $pfxPath
  $env:WIN_CSC_KEY_PASSWORD = $rawPassword
  $env:WIN_CSC_PUBLISHER_NAME = $certSubject
  $env:WIN_CSC_CERT_THUMBPRINT = $certThumbprint
  $env:ELECTRON_BUILDER_OFFLINE = "true"
  $env:TERMI_UPDATE_OWNER = "trminh18122022leo-gif"
  $env:TERMI_UPDATE_REPO = "_termi_"

  $pkgScript = Join-Path $RepoRoot "apps\desktop\scripts\package-win.mjs"
  $verifyFusesScript = Join-Path $RepoRoot "scripts\verify-fuses.mjs"

  Write-Host "[p7-prepare] Building signed test v1 (0.2.0-test.1)..."
  & node $pkgScript --mode prod --installer-only --version-override "0.2.0-test.1" --output $v1Dir
  if ($LASTEXITCODE -ne 0) { throw "Signed build 0.2.0-test.1 failed (exit=$LASTEXITCODE)" }

  Write-Host "[p7-prepare] Building signed test v2 (0.2.0-test.2)..."
  & node $pkgScript --mode prod --installer-only --version-override "0.2.0-test.2" --output $v2Dir
  if ($LASTEXITCODE -ne 0) { throw "Signed build 0.2.0-test.2 failed (exit=$LASTEXITCODE)" }

  # Verify 6/6 Fuses on both test-signed unpacked Termi.exe binaries
  Write-Host "[p7-prepare] Verifying 6/6 Fuses on v1 & v2 unpacked Termi.exe..."
  & node $verifyFusesScript (Join-Path $v1Dir "win-unpacked\Termi.exe")
  if ($LASTEXITCODE -ne 0) { throw "verify-fuses failed on v1 Termi.exe" }
  & node $verifyFusesScript (Join-Path $v2Dir "win-unpacked\Termi.exe")
  if ($LASTEXITCODE -ne 0) { throw "verify-fuses failed on v2 Termi.exe" }

  # Confirm Authenticode signature metadata on both installers (Status=UnknownError is expected on host because ephemeral cert is NOT trusted on host!)
  $v1Exe = Join-Path $v1Dir "Termi-0.2.0-test.1-win-x64-setup.exe"
  $v2Exe = Join-Path $v2Dir "Termi-0.2.0-test.2-win-x64-setup.exe"
  $v1Sig = Get-AuthenticodeSignature -LiteralPath $v1Exe
  $v2Sig = Get-AuthenticodeSignature -LiteralPath $v2Exe
  if ($null -eq $v1Sig.SignerCertificate -or $v1Sig.SignerCertificate.Subject -notlike "*Termi P7 Test Signing*") {
    throw "v1 installer missing expected test signer certificate (subject=$($v1Sig.SignerCertificate))"
  }
  if ($null -eq $v2Sig.SignerCertificate -or $v2Sig.SignerCertificate.Subject -notlike "*Termi P7 Test Signing*") {
    throw "v2 installer missing expected test signer certificate (subject=$($v2Sig.SignerCertificate))"
  }

  # Create tampered copy of v2 (1 byte flipped in body) for Scenario (c)
  $v2Tampered = Join-Path $v2Dir "Termi-0.2.0-test.2-win-x64-setup-tampered.exe"
  $bytes = [System.IO.File]::ReadAllBytes($v2Exe)
  $flipOffset = [int][Math]::Floor($bytes.Length / 2)
  $bytes[$flipOffset] = $bytes[$flipOffset] -bxor 0xFF
  [System.IO.File]::WriteAllBytes($v2Tampered, $bytes)

  # Restore repo dist to unsigned RC build cleanly? Leave rebuilding RC/MSIX to caller step.
  $manifest = [ordered]@{
    createdAt         = (Get-Date).ToString("o")
    stageDir          = $StageDir
    certSubject       = $certSubject
    certThumbprint    = $certThumbprint
    publicCertPath    = $cerPath
    pfxDeletedOnHost  = $true
    v1Installer       = "Termi-0.2.0-test.1-win-x64-setup.exe"
    v1Sha256          = (Get-FileHash -Algorithm SHA256 -LiteralPath $v1Exe).Hash.ToLower()
    v1HostSigStatus   = [string]$v1Sig.Status
    v1HostSigner      = [string]$v1Sig.SignerCertificate.Subject
    v2Installer       = "Termi-0.2.0-test.2-win-x64-setup.exe"
    v2Sha256          = (Get-FileHash -Algorithm SHA256 -LiteralPath $v2Exe).Hash.ToLower()
    v2HostSigStatus   = [string]$v2Sig.Status
    v2HostSigner      = [string]$v2Sig.SignerCertificate.Subject
    v2TamperedFile    = "Termi-0.2.0-test.2-win-x64-setup-tampered.exe"
    v2TamperedSha256  = (Get-FileHash -Algorithm SHA256 -LiteralPath $v2Tampered).Hash.ToLower()
  }
  $manifestPath = Join-Path $StageDir "manifest.json"
  [System.IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json -Depth 4) + [Environment]::NewLine, $utf8NoBom)

  $wsbPath = Join-Path $StageDir "p7-clean-sandbox.wsb"
  $wsbXml = @"
<Configuration>
  <VGpu>Enable</VGpu>
  <Networking>Disable</Networking>
  <MappedFolders>
    <MappedFolder>
      <HostFolder>$RepoRoot</HostFolder>
      <SandboxFolder>C:\termi</SandboxFolder>
      <ReadOnly>true</ReadOnly>
    </MappedFolder>
    <MappedFolder>
      <HostFolder>$StageDir</HostFolder>
      <SandboxFolder>C:\termi-p7-stage</SandboxFolder>
      <ReadOnly>true</ReadOnly>
    </MappedFolder>
    <MappedFolder>
      <HostFolder>$RepoRoot\reports</HostFolder>
      <SandboxFolder>C:\termi-reports-out</SandboxFolder>
      <ReadOnly>false</ReadOnly>
    </MappedFolder>
  </MappedFolders>
  <LogonCommand>
    <Command>powershell.exe -NoExit -ExecutionPolicy Bypass -File C:\termi\scripts\p7-sandbox-verify.ps1 -StageDir C:\termi-p7-stage -RepoRoot C:\termi -ReportOutPath C:\termi-reports-out\p7-clean-vm-updater-result.json</Command>
  </LogonCommand>
</Configuration>
"@
  [System.IO.File]::WriteAllText($wsbPath, $wsbXml + [Environment]::NewLine, $utf8NoBom)

  Write-Host ""
  Write-Host "=== P7 Sandbox Staging Ready ==="
  Write-Host "StageDir: $StageDir"
  Write-Host "WSB File: $wsbPath"
  Write-Host "Manifest: $manifestPath"
  Write-Host "Host PFX & private key will be deleted immediately in finally block."
  Write-Host ""
  Write-Host "Launch Windows Sandbox:"
  Write-Host "  Start-Process '$wsbPath'"
  Write-Host "Cleanup staging after Sandbox completes:"
  Write-Host "  Remove-Item -Recurse -Force '$StageDir'"
} finally {
  # Restore env vars
  foreach ($k in $savedEnv.Keys) {
    if ($null -eq $savedEnv[$k]) {
      [System.Environment]::SetEnvironmentVariable($k, $null, "Process")
    } else {
      [System.Environment]::SetEnvironmentVariable($k, $savedEnv[$k], "Process")
    }
  }
  # Ensure ephemeral cert is gone from host store
  if ($thumbprint) {
    Remove-Item "Cert:\CurrentUser\My\$thumbprint" -DeleteKey -ErrorAction SilentlyContinue
  }
  # Delete PFX and private key directory unconditionally
  if (Test-Path $signingTempDir) {
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $signingTempDir
  }
  Write-Host "[p7-prepare] Deleted ephemeral PFX directory: $signingTempDir (exists=$(Test-Path $signingTempDir))"
}
