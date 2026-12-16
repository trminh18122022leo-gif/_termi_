# Termi — Your command universe

**Intelligent Command-Line IDE** built with Electron, React, TypeScript, `xterm.js` v6, and `node-pty`.

Termi combines a real OS pseudo-terminal (ConPTY on Windows, Unix PTY on macOS/Linux), a restrained Apple-inspired **Graphite Glass** interface, local IDE-quality **IntelliSense**, and an integrated developer productivity ecosystem — strictly local-first, with zero telemetry and zero modification to your existing system terminals.

## Key Capabilities
- **Real Terminal Core:** Native `node-pty` sessions across PowerShell 7, Windows PowerShell, CMD, Git Bash, WSL, Zsh, Bash, and Fish; WebGL2 GPU rendering with tested DOM fallback; recursive vertical/horizontal split panes; UTF-8, Unicode 11, Vietnamese text, IME, and full-screen TUI/REPL compatibility.
- **IDE-Quality IntelliSense (`@termi/intellisense`):** Sub-millisecond cached local completion (`p50 < 1 ms`) across commands, declarative CLI specs, flags, CWD paths (with spaces & Unicode), `.git` refs, `package.json`/`pyproject.toml` scripts, safe env var names, sanitized local history, and snippets — with cursor-anchored popup, ghost text, docs flyout, and `OSC 133/633` input-ownership safety.
- **Developer Productivity Ecosystem (`@termi/ecosystem`):**
  - **Command Intelligence:** Offline curated library, command inspector, risk badges, cross-shell translation with behavioral caveats, Error Doctor, and insert-only terminal injection.
  - **Developer Tools & Project DNA:** Package-manager adapters (WinGet, Scoop, Choco, Brew, APT, DNF, Pacman, mise), 21 local runtime probes, static Project DNA, and safe read-only Workspace File/Port/Process inspectors.
  - **Automation Studio:** Versioned DAG workflow engine with typed parameters, bounded concurrency, timeouts, retries, mandatory pre-execution approval preview, cancellation, and Command Recorder.
  - **Security, Identity & Git:** Native OpenSSH public-key/agent manager (never exposing private keys), GnuPG `--with-colons` full-fingerprint inspection, and Git Center with approved repo-local signing configuration.
  - **AI Hub, MCP & Skills:** Local CLI agent discovery (`Claude Code`, `Codex CLI`, `Gemini CLI`, `OpenCode`, `AutoTask`, `Ollama`), Prompt Library, draft-only Workflow Drafter, read-only MCP config inspection with secret masking, and strict blocking of untrusted third-party plugins.
- **Appearance Studio & Localization:** 7 built-in Themer-inspired themes, live Custom Palette Studio with WCAG contrast checks, JSON-only import/export, read-only Windows Terminal scheme copy, English (`en`) and Vietnamese (`vi`) UI localization, Clean Mode, Focus Mode, Reduced Motion, and Performance Mode.

## Platform Verification Status (`v0.1.0-rc.1`)

| Platform | Arch | Build | Unit & E2E Tests | Packaging | Signing |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Windows 11** | `x64` | `PASS` | `PASS` (34 unit / 13 E2E) | `PASS` (Unsigned RC NSIS + Portable) | `NOT RUN` (Unsigned RC) |
| **macOS** | `arm64` / `x64` | `NOT RUN` | `NOT RUN` | Configured (`.dmg`/`.zip`) | `NOT RUN` (No Apple Dev ID) |
| **Ubuntu 24.04** | `x64` | `NOT RUN` | `NOT RUN` | Configured (`AppImage`/`.deb`/`.rpm`) | `NOT RUN` |

## Development Commands (Inside `C:\termi`)
```powershell
corepack pnpm install
corepack pnpm build
corepack pnpm typecheck
corepack pnpm test        # Vitest unit & security hardening suites (34 tests)
corepack pnpm test:e2e    # Playwright live Electron acceptance suites (13 tests)
corepack pnpm bench       # Terminal startup, memory, latency & throughput benchmarks
corepack pnpm bench:intellisense
corepack pnpm dev         # Vite HMR + Electron dev mode
```

## Governing & Release Documentation
- [AGENTS.md](AGENTS.md) · [ARCHITECTURE.md](ARCHITECTURE.md) · [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md)
- [SECURITY.md](SECURITY.md) · [PRIVACY.md](PRIVACY.md) · [INSTALL.md](INSTALL.md) · [CHANGELOG.md](CHANGELOG.md)
- [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) · [FEATURE_MATRIX.md](FEATURE_MATRIX.md) · [HANDOFF.md](HANDOFF.md)
- Phase Reports: [PHASE_01.md](reports/PHASE_01.md) · [PHASE_02.md](reports/PHASE_02.md) · [PHASE_03.md](reports/PHASE_03.md) · [PHASE_04.md](reports/PHASE_04.md)
