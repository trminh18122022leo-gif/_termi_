# INSTALL.md — Termi Installation, Uninstall & Windows Release Guide (`v0.1.0`)

> **Release Channel Notice:** Current local builds in `release/` are **unsigned release-candidate (`unsigned-rc`)** binaries with all 6 Electron Security Fuses verified (`corepack pnpm verify:fuses`) and in-app auto-updating strictly disabled. Signed production GA builds (`package:win:prod`) and Microsoft Store MSIX builds (`package:win:msix`) require user-provisioned signing credentials (see [docs/RELEASE_WINDOWS.md](docs/RELEASE_WINDOWS.md)).

## 1. Windows 11 x64 (`VERIFIED` Local RC Artifacts)

### Synchronized Artifacts (`release/SHA256SUMS.txt`)
- **Per-User NSIS Installer:** `Termi-0.1.0-win-x64-setup-unsigned-rc.exe` (`120,260,015` bytes / `114.69 MiB`)
  - SHA-256: `b356539f94b1bb17d7c955204cad2d7776b5f1bea598b35970b882d7b648708c`
- **Portable Executable:** `Termi-0.1.0-win-x64-portable-unsigned-rc.exe` (`106,067,452` bytes / `101.15 MiB`)
  - SHA-256: `05d67d49d9ee4d04b9f5738230700a875d9a3cf2389201cbb215b98c72720d44`
- **Unpacked Directory:** `release/win-unpacked/Termi.exe` (6/6 Electron Security Fuses verified `PASS`; direct fused live smoke `PASS`)

Verify checksum before running:
```powershell
Get-FileHash -Algorithm SHA256 .\release\Termi-0.1.0-win-x64-setup-unsigned-rc.exe
```

### Low-Memory Launch Option
To start Termi in pure DOM Low-Memory mode (skips WebGL2 context allocation, caps scrollback to 1,000 lines):
```powershell
.\release\win-unpacked\Termi.exe --termi-low-memory
```

### System Non-Interference & Clean Uninstall
- Installing, launching, updating, or uninstalling Termi **never** modifies Windows Terminal, PowerShell `$PROFILE`, or `HKCU:\Console\%%Startup`.
- **Automated Clean-VM / Sandbox Verification:** Double-click `scripts/termi-clean-sandbox.wsb` (or run `scripts/qa-windows-installer.ps1`) to run unattended SHA-256 verification, silent NSIS `/S` install, launch smoke, unattended uninstall, and zero-residue / zero-diff verification into `reports/clean-vm-qa-result.json`.
- **Manual Uninstall:** *Windows Settings → Apps → Installed apps → Termi → Uninstall*. User settings in `%APPDATA%\Termi` are preserved unless manually deleted.

### Microsoft Store MSIX Packaging & WACK
MSIX packaging (`corepack pnpm package:win:msix`) and all 5 Store visual assets (`apps/desktop/build-resources/appx/`) are ready. See [docs/RELEASE_WINDOWS.md](docs/RELEASE_WINDOWS.md) for `WIN_STORE_PUBLISHER` setup and Windows App Certification Kit (WACK) steps.

## 2. macOS & Linux (`CONFIGURED — DEFERRED FROM v0.1.0 WINDOWS GA`)
macOS (`.dmg`/`.zip` with Hardened Runtime plist) and Linux (`AppImage`/`.deb`/`.rpm` + XDG `.desktop`) packaging configurations and Unix adapters remain maintained and unit-tested, gated behind manual `workflow_dispatch` (`enable_unix_ci: true`) in `.github/workflows/ci.yml` until dedicated Unix releases are scheduled.
