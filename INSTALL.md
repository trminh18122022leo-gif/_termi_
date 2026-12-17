# Termi Installation, Store Submission & Uninstall Guide (`v0.1.0`)

> **Release Channel Notice:**
> - **GitHub Releases (`.exe`):** `unsigned-rc` installer and portable executables have all 6 Electron Security Fuses enabled and in-app auto-updating disabled. Verify the SHA-256 checksums below before running.
> - **Microsoft Store (`.appx` / `.msix`):** Store-submitted packages are signed automatically by the Microsoft Store at zero cost for Individual Developer accounts, with Store-managed updates.

## 1. Windows 11 (`x64`) Artifacts (`release/SHA256SUMS.txt`)

- **Per-User NSIS Installer (GitHub Releases):** `Termi-0.1.0-win-x64-setup-unsigned-rc.exe` (`121,520,040` bytes / `115.89 MiB`)
  - SHA-256: `2e1c5da035a1de37124559db9fbe30e15250bd81af0fa8ddcd5456286b27182f`
- **Portable Executable (GitHub Releases):** `Termi-0.1.0-win-x64-portable-unsigned-rc.exe` (`106,970,956` bytes / `102.02 MiB`)
  - SHA-256: `8f0fc6f7218411bb838b78fd7290d28596bb0f4528162ff39a370b67ddcfe3a7`
- **Microsoft Store Package:** `Termi-0.1.0-win-x64-store.appx` (`170,159,604` bytes / `162.28 MiB`)
  - SHA-256: `2bffbe185e19d7d3994bc6b6a75a39b08572949e04ae85d57f14cd64103b294e`
- **Unpacked Build:** `release/win-unpacked/Termi.exe` (includes bundled `resources/cli/termi.cmd` CLI launcher)

Verify checksums locally:
```powershell
Get-FileHash -Algorithm SHA256 .\release\Termi-0.1.0-win-x64-setup-unsigned-rc.exe
```

## 2. Publishing Free to Microsoft Store (Partner Center Individual Developer)

1. Register a free **Individual Developer** account at [storedeveloper.microsoft.com](https://storedeveloper.microsoft.com) (`$0`, no credit card required; verifies with government ID + selfie) and open **Microsoft Partner Center**.
2. Reserve your app name in Partner Center and copy your exact values from **Product management → Product Identity**:
   - `Package/Identity/Name` (`WIN_STORE_IDENTITY_NAME`)
   - `Package/Identity/Publisher` (`WIN_STORE_PUBLISHER`)
   - `Package/Properties/PublisherDisplayName` (`WIN_STORE_PUBLISHER_DISPLAY_NAME`)
3. Build the Store package:
   ```powershell
   $env:WIN_STORE_IDENTITY_NAME = "<Your.Reserved.IdentityName>"
   $env:WIN_STORE_PUBLISHER = "CN=<YOUR-PARTNER-CENTER-PUBLISHER-GUID>"
   $env:WIN_STORE_PUBLISHER_DISPLAY_NAME = "<Your Display Name>"
   corepack pnpm package:win:msix
   ```
4. Optionally validate locally with Windows App Certification Kit (`appcert.exe` from the Windows 11 SDK), then upload `release/Termi-0.1.0-win-x64-store.appx` to Partner Center (the Store signs the package automatically during certification).

## 3. Publishing `.exe` on GitHub Releases

- Run `corepack pnpm package:win:rc` (or trigger `.github/workflows/release-windows.yml` via GitHub Actions / a `v*` tag) to produce the NSIS setup `.exe`, portable `.exe`, `.appx`, and `SHA256SUMS.txt`.
- If you make the repository public under the MIT [LICENSE](LICENSE), you can optionally apply for free CI/CD Authenticode code signing through **SignPath Foundation** (`signpath.org`) for open-source projects, or supply your own certificate via `corepack pnpm package:win:prod`.

## 4. Low-Memory Launch, System Non-Interference & Clean Uninstall

- **Low-Memory Mode (pure DOM renderer, 1,000-line scrollback cap):**
  ```powershell
  .\release\win-unpacked\Termi.exe --termi-low-memory
  ```
- Installing, launching, updating, or uninstalling Termi **never** modifies Windows Terminal, PowerShell `$PROFILE`, or `HKCU:\Console\%%Startup`.
- **Optional Windows Sandbox QA:** Double-click `scripts/termi-clean-sandbox.wsb` to verify silent NSIS install, launch smoke, and clean uninstall in an isolated Windows Sandbox.
- **Uninstall:** Open *Windows Settings → Apps → Installed apps → Termi → Uninstall*. User settings in `%APPDATA%\Termi` are preserved unless manually removed.

## 5. macOS & Linux
macOS (`.dmg`/`.zip`) and Linux (`AppImage`/`.deb`/`.rpm`) packaging targets are configured for future releases; `v0.1.0` targets Windows 11 `x64`.
