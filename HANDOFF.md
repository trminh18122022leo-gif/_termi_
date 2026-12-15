# HANDOFF.md — Termi Phase 2 → Phase 3 Handoff

## 1. Exact Local Commands (Run Inside `C:\termi`)
Always `cd C:\termi` first (do not run from `C:\Users\Admin`):

```powershell
cd C:\termi

# Install / link workspaces
corepack pnpm install

# Typecheck all 4 packages (@termi/shared, @termi/intellisense, @termi/platform, @termi/desktop)
corepack pnpm typecheck

# Full production build
corepack pnpm build

# Launch Termi in development mode (Vite HMR on 127.0.0.1:5173 + Electron)
corepack pnpm dev

# Launch built production Electron app directly
corepack pnpm --filter @termi/desktop start

# Run all Vitest unit tests (24 tests across 4 suites)
corepack pnpm test

# Run all live Electron Playwright E2E acceptance suites (8 tests: Phase 1 + Phase 2)
corepack pnpm test:e2e

# Run real benchmarks (Phase 1 terminal + Phase 2 IntelliSense)
corepack pnpm bench
corepack pnpm bench:intellisense

# Build unsigned unpacked Windows desktop directory (release/win-unpacked/Termi.exe)
$env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'
corepack pnpm package:dir
```

## 2. Key Phase 2 Architecture Decisions
- **Clean Renderer/Main Separation (`@termi/intellisense/parser`):** All filesystem, `.git`, `package.json`, `PATH`, and history providers execute in the Electron main process behind Zod + `senderFrame`-validated IPC (`termi:intellisense:query`). The sandboxed renderer imports only pure string/edit helpers from `@termi/intellisense/parser` (zero Node modules).
- **Zero-Subprocess Contextual Providers:** `GitContextProvider` parses `.git/HEAD`, `refs/heads`, `refs/tags`, `packed-refs`, and `.git/config` via read-only `fs.promises`, and `ProjectScriptsProvider` parses `package.json` / `pyproject.toml` read-only — achieving sub-millisecond p50 completion latency without executing project code or git hooks.
- **Authoritative Input Ownership (`OSC 133;B` → `OSC 133;C`):** `termi-pwsh-integration.ps1` wraps `PSConsoleHostReadLine` per-session (never modifying `$PROFILE`) to emit `OSC 633;E` and `OSC 133;C`. `CommandBufferTracker` immediately yields control on `Enter`, `OSC 133;C`, `Up/Down`, `Ctrl+R`, native `Tab`, alternate-screen, or secret prompts so Vim, Nano, Node/Python REPLs, AI CLIs, SSH, and password prompts work unmodified.
- **Safe Non-Executing Insertion:** Accepting a suggestion via `Tab` (or `ArrowRight` for inline ghost text at end of line) computes minimal cursor/backspace/text writes and never appends `\r` or executes commands.

## 3. Next Milestone (Phase 3 — Workflows, Tool Store, Environments, Git, SSH & GPG)
1. Implement **Automation Studio** with explicit command preview and mandatory user approval (never auto-executing imported workflows).
2. Implement **Project DNA**, **Environment/Runtime Manager**, **Library Manager**, and **Developer Tool Store** using read-only discovery + explicitly confirmed mutations.
3. Implement **Git Center**, **SSH Manager**, and **GPG Manager** leveraging Phase 1's `CredentialVaultService` (`safeStorage`) and OS agent forwarding without exposing private key material.
4. Execute `.github/workflows/ci.yml` on macOS (`macos-14`, `macos-15-intel`) and Ubuntu (`ubuntu-24.04`) runners to verify Unix PTY and Bash/Zsh/Fish integration end to end.
