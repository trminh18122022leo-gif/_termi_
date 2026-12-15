# AGENTS.md — Termi Global Development Contract

These mandatory rules govern all development on **Termi** ("Your command universe" — Intelligent Command-Line IDE) across Phase 1 and every subsequent phase.

## 1. Engineering Integrity
- Implement actual working software. Never create fake functionality, stubbed UI toggles, or fabricated runtime statistics/benchmarks.
- Preserve all previously verified features and maintain backward compatibility for established internal contracts (IPC channels, theme schemas, platform adapters, IntelliSense interfaces) wherever practical.
- Maintain a runnable, buildable project after every milestone.
- Run relevant tests after every milestone and record actual observed evidence.
- Always distinguish verification status accurately: `PASS`, `FAIL`, `BLOCKED`, `NOT RUN`, and `PARTIAL`.
- Never claim platform compatibility (Windows, macOS, Linux) without actual test evidence on that platform.
- Never use generated mockups as implementation evidence; capture real screenshots of the running application.
- Prefer working, well-tested code over excessive speculative documentation.

## 2. Scope & Product Discipline
- Termi is an independent cross-platform Electron desktop terminal application (no Tauri, Qt, or secondary desktop runtimes).
- Do NOT implement Terminal Academy, lessons, quizzes, educational scoring, practice sandboxes, or simulated terminals.
- Every normal terminal session MUST connect to a real OS pseudo-terminal (ConPTY on Windows, Unix PTY on macOS/Linux via `node-pty`).
- Do NOT expose nonfunctional future navigation items or placeholder productivity modules in the UI.
- Treat terminal screen text as display output, never as an authoritative shell command buffer; use supported shell integration protocols (OSC 133/633) for IntelliSense context and degrade gracefully when unavailable.

## 3. Optional Default Terminal Policy
- Termi MUST NEVER automatically become the system default terminal on install, launch, update, or reinstall.
- Never modify Windows Terminal settings, `HKCU:\Console\%%Startup`, registry delegation keys, Group Policy, desktop associations, or system shell defaults silently.
- Do NOT implement or activate default-terminal registration in Phase 1, and never display a fake functional default-terminal toggle.
- Any future default-terminal integration must be optional, user-initiated, explicitly confirmed, platform-specific, reversible, enterprise-policy compatible, and implemented solely via supported OS mechanisms.

## 4. Security & Privacy Mandates
- Never weaken Electron security to increase development speed:
  - `contextIsolation: true`
  - `nodeIntegration: false`
  - `sandbox: true` in all renderers
  - Restrictive Content Security Policy (no `unsafe-inline` scripts, no `eval`, no remote code)
  - Validated IPC contracts (Zod schemas) + strict IPC `senderFrame` origin/window validation
  - Minimal explicit preload API (`contextBridge`) — no raw `ipcRenderer`, no generic `exec`/`spawn`, no unrestricted filesystem API exposed to renderer
  - Controlled external navigation (`setWindowOpenHandler` deny + `will-navigate` guard + strict URL scheme allowlist)
- Treat all terminal output as untrusted data. Never execute JavaScript from untrusted theme files or external inputs.
- Separate ordinary user-driven PTY input from any automated or AI-assisted command execution.
- Never run as administrator/root by default.
- Never persist credentials in plaintext and never log sensitive data (tokens, keys, passwords). Disable persistent secret storage if OS-backed protection (`safeStorage`) is unavailable.
- Termi is strictly local-first: zero hidden telemetry and zero default upload of terminal history.

## 5. System Safety & Approval Boundaries
- Preserve unrelated user files, projects, and uncommitted Git changes.
- Never perform destructive Git operations (`reset --hard`, force push, etc.) or push/publish releases without explicit authorization.
- Never automatically install unrelated global software or missing shells.
- Never modify global shell profiles (`.bashrc`, `.zshrc`, PowerShell `$PROFILE`), Git, SSH, GPG, or AI-agent configurations without explicit user consent.
- Never access real private keys or production credentials for tests.
- Never automatically execute imported workflows or AI-generated commands.
- Explicit user approval is required before elevated operations, sensitive system configuration changes, external publication, real signing credentials, or modifications to system defaults.
