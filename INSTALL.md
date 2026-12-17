# Termi Installation & Uninstall Guide (`v0.1.0`)

> **Release Channel Notice:** Current release-candidate (`unsigned-rc`) builds have all 6 Electron Security Fuses enabled and in-app auto-updating disabled. Signed production builds (`package:win:prod`) and Microsoft Store MSIX packages (`package:win:msix`) require your own signing credentials.

## 1. Windows 11 (`x64`)

### Release Candidate Artifacts (`release/SHA256SUMS.txt`)
- **Per-User NSIS Installer:** `Termi-0.1.0-win-x64-setup-unsigned-rc.exe` (`121,183,563` bytes / `115.57 MiB`)
  - SHA-256: `99093145b28b6fa340c4011ce5456acb2c20385117afe685583ba8fe813ae0d5`
- **Portable Executable:** `Termi-0.1.0-win-x64-portable-unsigned-rc.exe` (`106,679,997` bytes / `101.74 MiB`)
  - SHA-256: `f6dbcb87e25ee30779edaeca58822f5135e2d94be4afb3b78ae612a774160d38`
- **Unpacked Build:** `release/win-unpacked/Termi.exe` (includes bundled `resources/cli/termi.cmd` CLI launcher)

Verify the checksum before running:
```powershell
Get-FileHash -Algorithm SHA256 .\release\Termi-0.1.0-win-x64-setup-unsigned-rc.exe
```

### Low-Memory Launch Option
Start Termi in pure DOM Low-Memory mode (skips WebGL2 context allocation, caps scrollback to 1,000 lines):
```powershell
.\release\win-unpacked\Termi.exe --termi-low-memory
```

### System Non-Interference & Clean Uninstall
- Installing, launching, updating, or uninstalling Termi **never** modifies Windows Terminal, PowerShell `$PROFILE`, or `HKCU:\Console\%%Startup`.
- **Optional Windows Sandbox Verification:** Double-click `scripts/termi-clean-sandbox.wsb` (or run `scripts/qa-windows-installer.ps1`) to test silent install, launch smoke, and clean uninstall in an isolated Windows Sandbox.
- **Uninstall:** Open *Windows Settings → Apps → Installed apps → Termi → Uninstall*. User settings in `%APPDATA%\Termi` are preserved unless manually deleted.

### Building Signed or MSIX Packages
- **Signed Direct Installer:** Set `WIN_CSC_LINK` + `WIN_CSC_KEY_PASSWORD` (or Azure Trusted Signing environment variables) and run `corepack pnpm package:win:prod`.
- **Microsoft Store MSIX:** Set `WIN_STORE_PUBLISHER` and run `corepack pnpm package:win:msix`.

## 2. macOS & Linux
macOS (`.dmg`/`.zip`) and Linux (`AppImage`/`.deb`/`.rpm`) packaging targets are configured for future releases; `v0.1.0` targets Windows 11 `x64`.
