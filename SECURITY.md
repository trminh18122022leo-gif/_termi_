# SECURITY.md — Security Architecture, Threat Model & Hardening Audit (`v0.1.0`)

## 1. Mandatory Electron & Binary Hardening (Verified on `electron@42.11.18`)
- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`
- `webSecurity: true`, `allowRunningInsecureContent: false`, `webviewTag: false`
- `will-attach-webview` prevented; `setWindowOpenHandler` denies all popups; `will-navigate` enforces exact `pathToFileURL` / dev origin prefix
- Session permission lockdown: `setPermissionRequestHandler` and `setPermissionCheckHandler` deny camera, microphone, geolocation, notifications, MIDI, USB, serial, HID, Bluetooth, and renderer-initiated `openExternal` (allowing only `clipboard-sanitized-write`)
- Restrictive Content Security Policy (`script-src 'self'`, `object-src 'none'`, `connect-src 'none'` in production, `frame-ancestors 'none'`) plus `X-Content-Type-Options: nosniff`
- Minimal explicit preload bridge (`contextBridge.exposeInMainWorld('termi', ...)`) — zero raw `ipcRenderer`, zero generic `exec`/`spawn`, zero unrestricted filesystem API
- Strict IPC sender validation (`event.sender === mainWindow.webContents` + exact `pathToFileURL(dist/renderer)` `senderFrame.url` origin check) and Zod `4.6.7` schema validation on every IPC channel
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

## 3. Supply-Chain & Update Integrity Status
- **Production Runtime Audit (`pnpm audit --prod`):** **`0` critical, `0` high, `0` moderate, `0` low (`0` total)** on `zod@4.6.7` + `electron@42.11.18`.
- **Full Lockfile Audit (`reports/audit-phase4.json`):** `0` critical, `0` Electron advisories; remaining `21` high + `7` moderate advisories are build-time-only `electron-builder` transitive devDependencies (`tar`, `minimatch`, `glob`, `semver`) never shipped in Termi.
- **Update Integrity Policy (`evaluateUpdateIntegrityPolicy`):** Auto-update is strictly **disabled** on `development`, `unsigned-rc`, `msix-store`, and `package-manager` channels. Signed GA builds (`package:win:prod`, which fails fast without signing credentials) permit user-controlled updates only over allowlisted HTTPS origins with Authenticode signature + constant-time SHA-512 verification.

## 4. Optional Default Terminal Policy
- Termi **never** registers itself as the system default terminal on install, launch, update, or uninstall. `HKCU:\Console\%%Startup` and Windows Terminal remain completely untouched. Optional Windows delegation (`ITerminalHandoff`) is deferred to `v0.2.0` post-Store MSIX approval.
