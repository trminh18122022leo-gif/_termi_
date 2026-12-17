# SECURITY.md — Security Architecture, Threat Model & Hardening Audit (`v0.1.0`)

## 1. Mandatory Electron & Binary Hardening (Verified on `electron@42.11.18`)
- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`
- `webSecurity: true`, `allowRunningInsecureContent: false`, `webviewTag: false`
- `will-attach-webview` prevented; `setWindowOpenHandler` denies all popups; `will-navigate` enforces exact `pathToFileURL` / dev origin prefix
- Session permission lockdown: `setPermissionRequestHandler` and `setPermissionCheckHandler` deny camera, microphone, geolocation, notifications, MIDI, USB, serial, HID, Bluetooth, and renderer-initiated `openExternal` (allowing only `clipboard-sanitized-write` and `clipboard-read` inside the sandboxed local renderer)
- Restrictive Content Security Policy (`script-src 'self'`, `object-src 'none'`, `connect-src 'none'` in production, `frame-ancestors 'none'`) plus `X-Content-Type-Options: nosniff`
- Minimal explicit preload bridge (`contextBridge.exposeInMainWorld('termi', ...)`) — zero raw `ipcRenderer`, zero generic `exec`/`spawn`, zero unrestricted filesystem API
- Strict IPC sender validation (`windowManager.isManagedWebContents(event.sender)` + exact `pathToFileURL(dist/renderer)` `senderFrame.url` origin check) and Zod `4.6.7` schema validation on every IPC channel (including all multi-window, Quake, elevation, Windows Shell HKCU, per-profile background image, and raw Settings JSON channels)
- Separate Windows Administrator privilege boundary: unelevated Termi windows never host elevated PTY handles; elevated profiles/actions launch a dedicated elevated Termi instance via validated UAC `runas` arguments with a persistent `ADMIN` titlebar shield badge
- Optional scrollback persistence passes every line through `redactSensitiveBufferLines()` before disk writes so tokens, API keys, passwords, and private keys are never persisted
- Per-profile background images are validated by image extension (`.png`/`.jpg`/`.webp`/`.gif`) and 8 MB size cap and delivered as base64 `data:` URLs without opening arbitrary `file://` origins
- External hyperlink scheme allowlist (`https:` and `http:` only; blocks `javascript:`, `file:`, `ms-msdt:`, `cmd:`, `data:`)
- **All 6 Electron Security Fuses verified `PASS` (`corepack pnpm verify:fuses`) on packaged `Termi.exe`:**
  - `RunAsNode`: `DISABLE`
  - `EnableCookieEncryption`: `ENABLE`
  - `EnableNodeOptionsEnvironmentVariable`: `DISABLE`
  - `EnableNodeCliInspectArguments`: `DISABLE`
  - `EnableEmbeddedAsarIntegrityValidation`: `ENABLE`
  - `OnlyLoadAppFromAsar`: `ENABLE`

## 2. Shared Execution Policy, Identity, MCP, AI & Privacy Boundaries
- **Non-Bypassable Approval Gate (`ExecutionPolicyEngine`):** Mutating operations (package install/update/uninstall, workflow runs, SSH keygen, repo-local Git signing config, `.mcp.json` registration, live MCP stdio probing) require a single-use cryptographic `ApprovalChallenge` whose SHA-256 fingerprint binds `(source, executable, args, cwd)`. Replayed or tampered tokens are rejected.
- **Structured Process Execution (`SafeProcessRunner`):** Uses `shell: false`, bounded stdout/stderr buffers, timeouts, process-tree cleanup (`taskkill /T /F` on Windows; negative-PID kill on Unix), secret redaction (`redactSensitiveText`), and audit logging. Windows `.cmd`/`.bat` shims validate against `[\r\n\0"&|<>^%!]` and invoke `cmd.exe /d /s /c` with `windowsVerbatimArguments: true`.
- **Credential Vault & Opt-In Remote AI (`CredentialVaultService` + `RemoteAiProviderService`):** Wraps Electron `safeStorage` (Windows DPAPI, macOS Keychain, Linux Secret Service). Fails closed if OS encryption is unavailable — zero plaintext fallback. Remote AI is disabled by default, requires explicit opt-in, enforces HTTPS-only external endpoints (loopback HTTP allowed for local Ollama/mock servers), and never auto-sends terminal history or credentials.
- **Identity & Secret Isolation:** OpenSSH manager inspects public keys/fingerprints only (never reads private keys; rejects `..` and leading `-`); GnuPG uses `--with-colons` full fingerprints + live `gpg-connect-agent` ping with `privateKeyExportEnabled: false`; Workspace File Inspector enforces `fs.realpath` symlink containment and blocks `.env*`, `.npmrc`, `.netrc`, `.pypirc`, `credentials.json`, `service-account*`, `id_rsa*`, `id_ed25519*`, `id_ecdsa*`, `id_dsa*`, `.pem`, `.key`, `.ppk`, `.kdbx`.
- **MCP & Local Skills Boundary:** MCP stdio live probing (`initialize` + `tools/list`) is strictly opt-in, approval-gated, timeout-bounded, and strips sensitive env vars. Theme import is JSON-only (100 KB cap). In `v0.1.0`, Termi supports **Verified Local `SKILL.md` Discovery & reviewed built-in adapters only**; third-party executable plugins are blocked and deferred to `v0.2.0` (`UtilityProcess` sandbox).
- **Dynamic CLI Spec Indexing & Community Bundle Sync:** Local `--help` introspection is restricted to a strict allowlist of read-only binaries invoked via `execFile(..., ['--help'], { shell: false })` on `.exe` targets with a 2-second timeout and bounded buffer. Community spec / tldr bundle sync is strictly opt-in (zero startup network calls), requires HTTPS (loopback HTTP allowed for local tests), enforces a 2 MB size cap, validates constant-time SHA-256 integrity before JSON/Zod parsing, and never executes JavaScript.
- **Inline Image & Tray Hygiene:** `@xterm/addon-image` (Sixel / iTerm2) enforces strict anti-DoS caps (`4,096 × 4,096` pixel limit, `32 MB` storage limit). Background tray pre-warming (`keepPreWarmedInTray`) is strictly opt-in (default `false`) and never auto-registers OS startup tasks.

## 3. Supply-Chain & Update Integrity Status
- **Production Runtime Audit (`pnpm audit --prod`):** **`0` critical, `0` high, `0` moderate, `0` low (`0` total)** on `zod@4.6.7` + `electron@42.11.18`.
- **Automated Dependency & Security Monitoring:** Configured via `.github/dependabot.yml` (weekly npm & GitHub Actions checks) and `.github/workflows/security-audit.yml` (weekly `pnpm audit --prod --audit-level=high` + CycloneDX SBOM generation). Build-time-only `electron-builder` transitive devDependencies are never shipped in packaged binaries.
- **Update Integrity Policy (`evaluateUpdateIntegrityPolicy`):** Auto-update is strictly **disabled** on `development`, `unsigned-rc`, `msix-store`, and `package-manager` channels. Signed GA builds (`package:win:prod`, which fails fast without signing credentials) permit user-controlled updates only over allowlisted HTTPS origins with Authenticode signature + constant-time SHA-512 verification.

## 4. Optional Default Terminal Policy
- Termi **never** registers itself as the system default terminal on install, launch, update, or uninstall. `HKCU:\Console\%%Startup` and Windows Terminal remain completely untouched. Optional Windows delegation (`ITerminalHandoff`) is deferred to `v0.2.0` post-Store MSIX approval.
