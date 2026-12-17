# Termi Installation, Store Submission & Uninstall Guide (`v0.1.0`)

> **Release Channel Notice:**
> - **GitHub Releases (`.exe`):** `unsigned-rc` installer and portable executables have all 6 Electron Security Fuses enabled and in-app auto-updating disabled. Verify the SHA-256 checksums below before running.
> - **Microsoft Store (`.appx` / `.msix`):** Store-submitted packages are signed automatically by the Microsoft Store at zero cost for Individual Developer accounts, with Store-managed updates.

## 1. Windows 11 (`x64`) Artifacts (`release/SHA256SUMS.txt`)

- **Per-User NSIS Installer (GitHub Releases):** `Termi-0.1.0-win-x64-setup-unsigned-rc.exe` (`121,520,082` bytes / `115.89 MiB`)
  - SHA-256: `14c8789840caec271672ccbd6538fa4d156017ea2b4556950e51a51fbc9f0d53`
- **Portable Executable (GitHub Releases):** `Termi-0.1.0-win-x64-portable-unsigned-rc.exe` (`106,952,809` bytes / `102.00 MiB`)
  - SHA-256: `573433ca54a80d509d2c4c7898c8bdddb5c669721eb5cc66c00c2dd3532428ca`
- **Microsoft Store Package (`Katarinabluu.Termi` · Store ID `9N3J79PS5J77`):** `Termi-0.1.0-win-x64-store.appx` (`170,159,608` bytes / `162.28 MiB`)
  - SHA-256: `83bc5003168e8945a697b75e3344492c30ae24ca2bc5388321813b456013b294e`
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
