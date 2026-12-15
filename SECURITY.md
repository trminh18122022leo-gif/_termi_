# SECURITY.md — Security Architecture, Threat Model & Default-Terminal Policy

## 1. Mandatory Electron Hardening (Verified in E2E)
- `contextIsolation: true`
- `nodeIntegration: false`
- `sandbox: true`
- `webSecurity: true`, `allowRunningInsecureContent: false`, `webviewTag: false`
- Restrictive Content Security Policy (`script-src 'self'`, `object-src 'none'`, `connect-src 'none'` in production, `frame-ancestors 'none'`)
- Navigation lockdown: `setWindowOpenHandler(() => ({ action: 'deny' }))` and `will-navigate` origin guard
- Explicit preload API via `contextBridge.exposeInMainWorld('termi', ...)` — no raw `ipcRenderer`, no generic `exec`/`spawn`, no unrestricted filesystem API
- Strict IPC sender validation (`event.sender === mainWindow.webContents` + `event.senderFrame.url` origin check) and Zod schema validation on every IPC channel
- External hyperlink scheme allowlist (`https:` and `http:` only; blocks `javascript:`, `file:`, `ms-msdt:`, `cmd:`, `data:`)
- Local-first privacy: zero hidden telemetry and zero default upload of terminal history

## 2. Credential Protection & Logging Hygiene
- `CredentialVaultService` wraps Electron `safeStorage` (Windows DPAPI, macOS Keychain, Linux Secret Service).
- If OS encryption is unavailable, persistent secret storage is explicitly disabled; Termi never falls back to plaintext persistence.
- `redactSensitiveText()` scrubs API tokens, GitHub tokens, passwords, and private key blocks prior to diagnostic logging.

## 3. Initial Threat Model

| Threat Surface | Risk | Phase 1 Mitigation | Phase 2–4 Hardening |
| :--- | :--- | :--- | :--- |
| **Malicious Terminal Escape Sequences** | Title/hyperlink spoofing, OSC injection, clipboard abuse | Terminal output treated as untrusted data; `xterm.js` parses VT safely; hyperlinks validated via `https:`/`http:` allowlist before `shell.openExternal`; OSC payloads length-bounded. | Optional click confirmation modal for untrusted links; configurable OSC 52 clipboard write policy. |
| **IPC Abuse / Renderer Compromise** | Privileged command execution or arbitrary file access if XSS occurs | Sandboxed renderer, strict CSP, `senderFrame` origin check, Zod payload validation, no generic `exec`/`fs` IPC channels. | Electron Fuses enforcement on release builds. |
| **Command Injection & Automated Execution** | Unintended destructive commands from workflows, AI agents, or plugins | `DEFAULT_AUTHORIZATION_POLICIES` separates `user-interactive` input from `workflow-automation`, `ai-agent`, `package-operation`, and `plugin` origins (`allowAutoExecute: false`). | Mandatory interactive approval diffs, scoped risk warnings, and audit logs. |
| **Untrusted Theme Files** | Arbitrary JS execution via crafted theme packages | Strictly JSON-only parser (`JSON.parse` + Zod schema + 100 KB size ceiling); zero JS evaluation. | Signed theme bundles if marketplace sharing is added. |
| **AI Prompt Injection (Future)** | Terminal output tricking AI agents into running commands | Terminal output never auto-executes; secret prompts trigger `isSecretInput` suspension. | Strict context isolation between untrusted stdout and agent tool execution + human approval gate. |
| **SSH / GPG Key Exposure (Future)** | Leaking private keys or passphrases | Tests never access real keys; secret-prompt detection suspends IntelliSense; `safeStorage` required for persistence. | Hardware key / agent forwarding (`ssh-agent`, `gpg-agent`) without copying private key material. |
| **Updates & Supply Chain** | Compromised dependencies or unsigned installers | Pinned versions, pnpm lockfile, minimal dependency graph, unsigned local builds explicitly marked non-release. | Code signing, notarization, SBOM generation, and signature-verified auto-updates (explicit approval required). |

## 4. Optional Default Terminal Policy
- **Phase 1 Rule:** Termi **never** registers itself as the system default terminal during installation, launch, update, or reinstall. Default-terminal registration is intentionally **not implemented** in Phase 1 and no fake toggle is shown in the UI.
- **Preservation:** Windows Terminal, PowerShell, CMD, Git Bash, macOS Terminal.app, and Linux terminal defaults remain completely untouched.
- **Future Strategy (Opt-In Only):**
  - **Windows:** Requires packaged identity (MSIX / AppExecutionAlias) and COM `ITerminalHandoff` support so users can opt in via Windows Settings (*Privacy & security → For developers → Terminal*). ConPTY alone does not make an app eligible, and Termi will never silently edit `HKCU:\Console\%%Startup` or Group Policy.
  - **macOS:** User-selected LaunchServices handler for `.command`/`.tool` files via Finder / System Settings.
  - **Linux:** Explicit user-confirmed `update-alternatives` or `xdg-terminal-exec` configuration with one-click revert.
