# Cross-Platform Code Signing, Notarization & Packaging Guide

> **Status (`feat/v1.0.0`, `2026-12-31`):** **`PARTIAL`** for macOS and Ubuntu Linux.
> Real GitHub Actions CI runs on `macos-latest` and `ubuntu-latest` (`ci-cross-platform.yml`) passed build, typecheck, unit tests, real Playwright E2E, POSIX packaging, 6/6 Electron Fuses, and zero-Windows-binary bundle checks (PR #15 green runs: [52841921755](https://github.com/trminh18122022leo-gif/_termi_/actions/runs/52841921755), [52841921669](https://github.com/trminh18122022leo-gif/_termi_/actions/runs/52841921669), [52838961423](https://github.com/trminh18122022leo-gif/_termi_/actions/runs/52838961423), [52838961381](https://github.com/trminh18122022leo-gif/_termi_/actions/runs/52838961381)).
> CI builds produced without signing secrets are **unsigned** and are **NOT** notarized or trusted by macOS Gatekeeper (`DEFERRED / BLOCKED` until Apple Developer / GPG secrets are configured).
> Never generate fake certificates, commit private keys, or claim an unsigned CI artifact is signed/notarized.

## 1. Platform Architecture Summary (Honest Parity Matrix)

| Capability | Windows (`win32`) | macOS (`darwin`) | Ubuntu Linux (`linux`) |
|---|---|---|---|
| PTY Backend | Out-of-process zero-crate Rust `termi-pty-host.exe` + ConPTY `1.25.261221001` | In-process `node-pty@1.1.0` (Unix PTY) | In-process `node-pty@1.1.0` (Unix PTY; rebuilt for Electron ABI in CI) |
| Survives Renderer Reload / Crash | Yes | Yes (while Main stays alive) | Yes (while Main stays alive) |
| Survives Main Process Kill | Yes (`termi-pty-host.exe`) | No (`node-pty` is in-process) | No (`node-pty` is in-process) |
| Main Security Pipeline | `output-shield.ts`, OSC 7501, Kitty `t=f/t/s`, Session Logs, MCP sanitizer | Same Main pipeline | Same Main pipeline |
| Process Cleanup | Job Object / `taskkill /T /F` | `SIGTERM` → `SIGKILL` process group (`-pid`) | `SIGTERM` → `SIGKILL` process group (`-pid`) |
| OS Credential Store | Windows DPAPI (`safeStorage`) | macOS Keychain (`safeStorage`) | Secret Service (`gnome_libsecret` / `kwallet*`) — **fail-closed** if `basic_text` |
| Electron Security Fuses | 6/6 verified on `Termi.exe` (`cd520caf...`) | 6/6 verified on CI runner (unsigned) | 6/6 verified on CI runner (unsigned) |
| Packaging Formats | NSIS, Portable, MSIX/AppX | `.dmg` (`arm64`, `x64`) | `.deb`, `AppImage` (`x64`) |
| Windows-only Features | Active where supported (`ITerminalHandoff` `DEFERRED`) | Hidden/disabled (`wincred://` → `PLATFORM_UNSUPPORTED`, WSL/Hyper-V hidden, Windows Policy hidden) | Hidden/disabled (`wincred://` → `PLATFORM_UNSUPPORTED`, WSL/Hyper-V hidden, Windows Policy hidden) |

## 2. Linux Secret Service Fail-Closed Behavior

On Linux, Electron's `safeStorage.getSelectedStorageBackend()` may fall back to `basic_text` (a hardcoded public key equivalent to plaintext on disk) when no desktop keyring is running. Termi **strictly blocks** `basic_text`, `unknown`, and empty backends via `evaluateOsSafeStorageSecurity()` in `apps/desktop/src/main/security/credentials.ts`.

To enable encrypted secret storage on Ubuntu Linux:

```bash
sudo apt-get install -y gnome-keyring libsecret-1-0 dbus-x11
```

Or run KWallet under KDE Plasma (`kwallet5` / `kwallet6`).

## 3. macOS Signing & Apple Notarization

macOS packaging is configured in `apps/desktop/electron-builder.yml` with:

- `hardenedRuntime: true`
- `entitlements: build-resources/entitlements.mac.plist`
- `entitlementsInherit: build-resources/entitlements.mac.plist`
- `gatekeeperAssess: false`
- `target: dmg` (`arm64`, `x64`)
- Windows binaries (`conpty.dll`, `OpenConsole.exe`, `termi-pty-host.exe`, `prebuilds/win32-*`) explicitly excluded and enforced fail-closed by `after-pack-fuses.mjs` and `verify-packaged-asar.mjs --reject-windows-binaries`.

### Entitlements (`apps/desktop/build-resources/entitlements.mac.plist`)

```xml
<key>com.apple.security.cs.allow-jit</key><true/>
<key>com.apple.security.cs.allow-unsigned-executable-memory</key><true/>
<key>com.apple.security.cs.disable-library-validation</key><true/>
```

### Required GitHub Actions Secrets (Leave Blank Until Configured)

Configure these repository/environment secrets **only** when you hold a valid Apple Developer Program membership and `Developer ID Application` certificate:

| Secret Name | Value (Leave Empty in Repo) | Purpose |
|---|---|---|
| `CSC_LINK` | *(empty — configure in GitHub Secrets)* | Base64-encoded `.p12` containing `Developer ID Application` certificate + private key |
| `CSC_KEY_PASSWORD` | *(empty — configure in GitHub Secrets)* | Password protecting the `.p12` archive |
| `APPLE_ID` | *(empty — configure in GitHub Secrets)* | Apple ID email used for `notarytool` |
| `APPLE_APP_SPECIFIC_PASSWORD` | *(empty — configure in GitHub Secrets)* | App-specific password generated in Apple ID account settings |
| `APPLE_TEAM_ID` | *(empty — configure in GitHub Secrets)* | 10-character Apple Developer Team ID |

When `CSC_LINK` and `CSC_NAME` are unset, `apps/desktop/scripts/package-posix.mjs` sets `CSC_IDENTITY_AUTO_DISCOVERY=false` so CI builds **unsigned** `.dmg` artifacts cleanly without failing on missing credentials.

### Manual Verification After Signed Build (On macOS Host)

```bash
# Verify code signature & hardened runtime
codesign --verify --deep --strict --verbose=2 "release/mac-arm64/Termi.app"

# Submit & staple notarization (requires real Apple Developer credentials)
xcrun notarytool submit "release/Termi-1.0.0-mac-arm64.dmg" \
  --apple-id "$APPLE_ID" \
  --password "$APPLE_APP_SPECIFIC_PASSWORD" \
  --team-id "$APPLE_TEAM_ID" \
  --wait
xcrun stapler staple "release/Termi-1.0.0-mac-arm64.dmg"
spctl --assess --type open --context context:primary-signature -v "release/Termi-1.0.0-mac-arm64.dmg"
```

## 4. Ubuntu Linux Signing & Checksums

Linux packaging produces `.deb` and `AppImage` (`x64`) artifacts. Linux packages in CI are **unsigned** until signed with a project GPG release key.

### Recommended Release Signing Procedure (Offline / Hardware Key)

```bash
# Generate SHA-256 checksums for all Linux artifacts
sha256sum release/Termi-*-linux-x64.deb release/Termi-*-linux-x64.AppImage > release/SHA256SUMS-linux.txt

# Detached GPG signature over checksums
gpg --armor --detach-sign --output release/SHA256SUMS-linux.txt.asc release/SHA256SUMS-linux.txt

# Verify signature
gpg --verify release/SHA256SUMS-linux.txt.asc release/SHA256SUMS-linux.txt
sha256sum -c release/SHA256SUMS-linux.txt
```

## 5. CI Matrix & Branch Protection Note

- **`.github/workflows/ci-windows.yml`** is unchanged and remains the sole required merge-blocking check referenced by `Protect main`.
- **`.github/workflows/ci-cross-platform.yml`** runs independently on `macos-latest` and `ubuntu-latest` to execute build, typecheck, unit tests, real Playwright E2E, POSIX packaging, 6/6 Fuse verification, and zero-Windows-binary bundle checks.
- Do **NOT** upgrade Linux/macOS status beyond `PARTIAL` to `FULL` or `VERIFIED` until out-of-process PTY persistence parity (if planned) and real signed/notarized artifacts are verified.
