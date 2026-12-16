# SECURITY.md — Security Architecture, Threat Model & Hardening Audit

## 1. Mandatory Electron & Renderer Hardening (Verified in E2E)
- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`
- `webSecurity: true`, `allowRunningInsecureContent: false`, `webviewTag: false`
- `will-attach-webview` prevented; `setWindowOpenHandler` denies all popups; `will-navigate` enforces exact `pathToFileURL` / dev origin prefix
- Session permission lockdown: `setPermissionRequestHandler` and `setPermissionCheckHandler` deny camera, microphone, geolocation, notifications, MIDI, USB, serial, HID, Bluetooth, and renderer-initiated `openExternal` (allowing only `clipboard-sanitized-write`)
- Restrictive Content Security Policy (`script-src 'self'`, `object-src 'none'`, `connect-src 'none'` in production, `frame-ancestors 'none'`) plus `X-Content-Type-Options: nosniff`
- Minimal explicit preload bridge (`contextBridge.exposeInMainWorld('termi', ...)`) — zero raw `ipcRenderer`, zero generic `exec`/`spawn`, zero unrestricted filesystem API
- Strict IPC sender validation (`event.sender === mainWindow.webContents` + `event.senderFrame.url` origin check) and Zod schema validation on every IPC channel
- External hyperlink scheme allowlist (`https:` and `http:` only; blocks `javascript:`, `file:`, `ms-msdt:`, `cmd:`, `data:`)

## 2. Shared Execution Policy, Identity & Privacy Boundaries
- **Non-Bypassable Approval Gate (`ExecutionPolicyEngine`):** Mutating operations (package install/update/uninstall, workflow runs, SSH key generation, repo-local Git signing config, `.mcp.json` registration) require a single-use cryptographic `ApprovalChallenge` whose SHA-256 fingerprint binds `(source, executable, args, cwd)`. Replayed or tampered tokens are rejected.
- **Structured Process Execution (`SafeProcessRunner`):** Uses `shell: false`, bounded stdout/stderr buffers, timeouts, process-tree cleanup (`taskkill /T /F` on Windows; negative-PID kill on Unix), secret redaction (`redactSensitiveText`), and audit logging. Windows `.cmd`/`.bat` shims validate against `[\r\n\0"&|<>^%!]` and invoke `cmd.exe /d /s /c` with `windowsVerbatimArguments: true`.
- **Credential Vault (`CredentialVaultService`):** Wraps Electron `safeStorage` (Windows DPAPI, macOS Keychain, Linux Secret Service). If OS encryption is unavailable, persistent secret storage is disabled; Termi never falls back to plaintext storage.
- **Identity & Secret Isolation:** OpenSSH manager inspects public keys and fingerprints only (never reads or exposes private keys); GnuPG uses `--with-colons` full fingerprints with `privateKeyExportEnabled: false` and native Pinentry; Workspace File Inspector blocks path traversal and `.env`/`id_ed25519`/`.pem`/`.key` previews; MCP discovery masks secret env var values; IntelliSense suppresses suggestions and history on secret prompts/tokens.
- **Untrusted Plugins & Themes:** Theme import is strictly JSON-only (100 KB ceiling, zero JS evaluation). Untrusted third-party plugin execution is blocked (`trusted: false` rejected) because a permission manifest alone is not an enforceable sandbox.

## 3. Update Integrity Policy
- Evaluated by `evaluateUpdateIntegrityPolicy()` (`packages/shared/src/security/update-integrity.ts`).
- Auto-update is strictly **disabled** for `development`, `unsigned-rc`, `msix-store`, and `package-manager` channels.
- Candidate update URLs must use `https:` on an allowlisted release origin (`TRUSTED_UPDATE_ORIGINS`), and artifact verification uses constant-time hex digest checks (`verifyExpectedHexDigest`). Termi never silently executes unverified downloads.

## 4. Audited Threat Model & Residual Risks

| Threat Surface | Risk | Implemented Controls | Residual Risk / Follow-Up |
| :--- | :--- | :--- | :--- |
| **Malicious Terminal Escape Sequences** | Spoofing, hyperlink/clipboard abuse | `xterm.js` VT parser, `https:`/`http:` hyperlink allowlist, bounded OSC payloads, untrusted stdout separation. | Arbitrary ANSI rendering quirks upstream in `xterm.js`; keep `@xterm/xterm` patched. |
| **IPC Abuse / Renderer Compromise** | Privileged RCE or FS access via XSS | Sandbox + CSP + `nosniff` + `senderFrame` + Zod + permission handler lockdown. | Enable Electron Fuses during signed production release packaging. |
| **Command Injection & Automation Abuse** | Destructive commands via workflows/AI/packages | Single-use SHA-256 `ApprovalChallenge`, `shell: false`, strict package-ID & `.cmd` metacharacter checks, insert-only UI, no auto-run on import. | Arbitrary user-authored shell script steps cannot be statically proven safe; clearly warned before approval. |
| **SSH / GPG Key & Secret Exposure** | Private key theft or token leaks | Never read SSH private keys; GPG private export disabled; secret file & env masking; `safeStorage` required; isolated tests never touch real keys. | User interactive shell retains normal OS user permissions (by design for a real terminal). |
| **MCP & Third-Party Plugins** | Malicious tool output or privileged code execution | MCP output treated as untrusted; secret env values masked; untrusted third-party plugin execution blocked. | Out-of-process Electron `UtilityProcess` plugin sandbox deferred until post-RC audit. |
| **Supply Chain & Dependencies** | Vulnerable runtime or build dependencies | Pinned lockfile, CycloneDX SBOM (`reports/sbom.cdx.json`), 0 critical advisories; removed unused `@electron/rebuild` & 4 Radix packages; upgraded Electron `39.8.10`, Vite `6.4.6`, Vitest `4.1.12`. | 1 prod advisory (`zod <4.6.6` oversized-collection DoS, mitigated by strict schema bounds) and dev-only `electron-builder`/`electron <42.11.6` advisories tracked for next major upgrade. |
| **Unsigned Release Candidates** | SmartScreen / Gatekeeper warnings or tampering | Explicitly labeled `unsigned-rc`, accompanied by `release/SHA256SUMS.txt`; updater disabled. | Requires authorized Authenticode + Apple Developer ID notarization before public GA release. |

## 5. Optional Default Terminal Policy
- Termi **never** automatically registers itself as the system default terminal on install, launch, update, or reinstall.
- Windows Terminal, PowerShell, CMD, Git Bash, macOS Terminal.app, and Linux defaults remain completely untouched.
- Default-terminal registration is intentionally **deferred/disabled** in this release candidate (no fake toggle in UI). Future Windows integration requires packaged MSIX identity + COM `ITerminalHandoff` and explicit user selection in Windows Settings (*Privacy & security → For developers → Terminal*).
