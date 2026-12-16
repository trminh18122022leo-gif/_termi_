# RELEASE_WINDOWS.md — Termi Windows 11 x64 Production Release & Store Guide

## 1. Strict Release Channel Separation

Termi separates unsigned release candidates, signed direct GA builds, and Microsoft Store MSIX builds at compile time via `apps/desktop/scripts/package-win.mjs`:

| Command | Channel (`__TERMI_RELEASE_CHANNEL__`) | Auto-Update Policy | Signing Requirement | Output Artifacts (`release/`) |
| :--- | :--- | :--- | :--- | :--- |
| `corepack pnpm package:win:rc` | `unsigned-rc` | **Disabled** (`false`) | Explicitly unsigned (`CSC_IDENTITY_AUTO_DISCOVERY=false`) | `Termi-0.1.0-win-x64-setup-unsigned-rc.exe`, `Termi-0.1.0-win-x64-portable-unsigned-rc.exe`, `win-unpacked/Termi.exe` |
| `corepack pnpm package:win:prod` | `signed-release` | **User-controlled opt-in** (HTTPS + Authenticode + SHA-512) | **Fails fast if credentials missing** | `Termi-0.1.0-win-x64-setup.exe`, `Termi-0.1.0-win-x64-portable.exe`, `latest.yml` |
| `corepack pnpm package:win:msix` | `msix-store` | **Disabled** (`false` — Store managed) | `WIN_STORE_PUBLISHER` (`AppxManifest.xml`) | `Termi-0.1.0-win-x64-store.appx` |

All packaged executables automatically flip all 6 mandatory **Electron Security Fuses** via `apps/desktop/scripts/after-pack-fuses.mjs`, verifiable anytime via:
```powershell
corepack pnpm verify:fuses
```

## 2. Production Code Signing (Direct Windows GA)

### Option A — Standard Authenticode PFX / Hardware Token (HSM)
```powershell
$env:WIN_CSC_LINK = "C:\path\to\termi-code-signing.pfx"
$env:WIN_CSC_KEY_PASSWORD = "<certificate-password>"
corepack pnpm package:win:prod
```

### Option B — Azure Trusted Signing (Recommended for SmartScreen Reputation)
```powershell
$env:AZURE_TRUSTED_SIGNING_ENDPOINT = "https://eus.codesigning.azure.net/"
$env:AZURE_TRUSTED_SIGNING_ACCOUNT = "<your-signing-account>"
$env:AZURE_TRUSTED_SIGNING_CERT_PROFILE = "<your-cert-profile>"
$env:AZURE_TRUSTED_SIGNING_PUBLISHER = "CN=Your Publisher Name, O=Your Org, C=US"
corepack pnpm package:win:prod
```

## 3. Microsoft Store MSIX Packaging & WACK Certification
1. Regenerate all required Microsoft Store visual assets (`Square44x44Logo.png`, `StoreLogo.png`, `Square150x150Logo.png`, `Square310x310Logo.png`, `Wide310x150Logo.png`):
   ```powershell
   node scripts/generate-icons.mjs
   ```
2. Build the MSIX/AppX package with your Partner Center Publisher DN:
   ```powershell
   $env:WIN_STORE_PUBLISHER = "CN=<YOUR-PARTNER-CENTER-PUBLISHER-GUID>"
   corepack pnpm package:win:msix
   ```
3. Run the **Windows App Certification Kit (WACK)** from the Windows 11 SDK (`appcert.exe`) against the resulting `.appx` / `.msix` before uploading to Microsoft Partner Center.
4. Confirm trademark and Store display-name reservation for **Termi** (`dev.termi.desktop`) prior to submission.

## 4. Clean-VM / Windows Sandbox Automated Installer QA
To verify silent NSIS install, binary launch, clean uninstall, zero residue, and zero diff in `HKCU:\Console\%%Startup` and Windows Terminal without touching your host machine:
1. Ensure **Windows Sandbox** is enabled in *Turn Windows features on or off*.
2. Double-click `scripts/termi-clean-sandbox.wsb` (or run `scripts/qa-windows-installer.ps1` inside any disposable Windows 11 VM).
3. Inspect the generated report at `reports/clean-vm-qa-result.json`.

## 5. Optional Windows Default Terminal (`v0.2.0` Deferred)
Termi `v0.1.0` intentionally **never** modifies `HKCU:\Console\%%Startup`, Windows Terminal settings, or PowerShell `$PROFILE`. Optional user-selected default-terminal delegation via packaged MSIX identity + COM `ITerminalHandoff` is deferred to `v0.2.0` after Microsoft Store identity approval.
