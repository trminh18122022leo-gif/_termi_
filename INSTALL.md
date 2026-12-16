# INSTALL.md — Termi Installation, Uninstall & Distribution Guide

> **Notice:** Current local builds are **unsigned release-candidate (`unsigned-rc`)** artifacts for evaluation and testing. They are **not** signed with production Authenticode or Apple Developer ID certificates, and Windows SmartScreen / macOS Gatekeeper will warn until official signed releases are authorized.

## 1. Windows 11 x64 (`VERIFIED` Local Build)

### Available Unsigned RC Artifacts (`release/`)
- **Per-User NSIS Installer:** `Termi-0.1.0-win-x64-setup-unsigned-rc.exe` (non-admin per-user install, optional custom directory, Start Menu shortcut, no forced desktop shortcut).
- **Portable Executable:** `Termi-0.1.0-win-x64-portable-unsigned-rc.exe` and unpacked directory `release/win-unpacked/Termi.exe`.
- **Checksums:** Verify SHA-256 against `release/SHA256SUMS.txt`:
  ```powershell
  Get-FileHash -Algorithm SHA256 .\release\Termi-0.1.0-win-x64-setup-unsigned-rc.exe
  ```

### System & Default Terminal Safety
- Installing, launching, updating, or uninstalling Termi **never** modifies Windows Terminal, PowerShell `$PROFILE`, `HKCU:\Console\%%Startup`, or system default terminal settings.
- **Uninstall:** Use *Windows Settings → Apps → Installed apps → Termi → Uninstall* (or the NSIS uninstaller in the install folder). User settings in `%APPDATA%\Termi` are preserved by default unless manually removed.

### Microsoft Store / MSIX Evaluation
- Microsoft Store submission requires a valid Publisher Identity (`AppxManifest.xml`), MSIX packaging (`makeappx.exe` / `electron-builder --win msix`), Windows App Certification Kit (WACK) verification, and explicit store review. MSIX packaging is **not submitted** and remains deferred until production signing credentials and Publisher registration are authorized.
- Windows optional default-terminal delegation requires packaged MSIX identity + COM `ITerminalHandoff` and explicit user selection in Windows Settings. It is intentionally disabled in this RC.

## 2. macOS (ARM64 & Intel x64 — `NOT RUN` Locally; CI Configured)
- **Targets configured in `apps/desktop/electron-builder.yml`:** `.dmg` and `.zip` for `arm64` and `x64` with Hardened Runtime entitlements (`apps/desktop/build-resources/entitlements.mac.plist`).
- **Signing & Notarization Strategy:** Production macOS distribution requires Apple Developer ID Application signing + `notarytool` notarization before public release. Unsigned builds must not bypass Gatekeeper in production.

## 3. Linux / Ubuntu 24.04 x64 (`NOT RUN` Locally; CI Configured)
- **Targets configured in `apps/desktop/electron-builder.yml`:** `AppImage`, `.deb`, and `.rpm` with XDG `.desktop` entry (`Categories=Development;Utility;TerminalEmulator;`).
- **Wayland / X11 & Keyring:** Electron runs natively on X11/Wayland (`--ozone-platform-hint=auto`) and integrates with `libsecret`/Keyring via `safeStorage` (disabling persistent secret storage if unavailable).
- **Flatpak Evaluation:** Deferred — Flatpak sandboxing restricts direct host shell, PTY, and developer-tool access (`flatpak-spawn --host` workarounds weaken sandbox guarantees); native `.deb`/`.rpm`/`AppImage` remain the primary Linux targets.

## 4. Building From Source
```powershell
cd C:\termi
corepack pnpm install
corepack pnpm build
corepack pnpm --filter @termi/desktop start
```
