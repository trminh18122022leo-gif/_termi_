# Termi — Your Command Universe

**Intelligent Command-Line IDE** built as a secure, local-first, cross-platform Electron desktop terminal with an Apple-inspired Graphite Glass interface.

> **Phase 1 Status:** Foundation, real PTY terminal core, tabs/split panes, Themer-inspired theme engine, IntelliSense-ready shell integration architecture, security hardening, automated tests, and cross-platform packaging configuration.

## Key Capabilities (Phase 1)
- **Real OS Pseudo-Terminals:** Connects every session to an actual PTY (`node-pty` with ConPTY on Windows, Unix PTY on macOS/Linux) with bounded output queues, flow-control backpressure, and Termi-owned process tree cleanup.
- **Automatic Shell Discovery:** Discovers installed shells without auto-installing missing software or modifying system defaults (Windows: PowerShell 7, Windows PowerShell, Command Prompt, Git Bash, installed WSL distros; macOS/Linux: Zsh, Bash, Fish, POSIX sh).
- **Tabs & Split Panes:** Unlimited tabs, recursive horizontal/vertical splits with interactive drag dividers, keyboard navigation, and workspace layout restoration (geometry, profiles, and directories — never faking live process state).
- **GPU Rendering + Tested Fallback:** `@xterm/xterm` v6 with `@xterm/addon-webgl` (WebGL2 glyph atlas) and automatic + user-selectable DOM renderer fallback, Unicode 11, UTF-8, Vietnamese text, and IME support.
- **Apple Design + Graphite Glass UI:** Platform-adaptive title bar (native Windows 11 Snap Layouts via `titleBarOverlay`, native macOS traffic lights via `hiddenInset`, Linux frame fallback), compact collapsible sidebar, Spotlight-style Command Palette (`Ctrl+K` / `Ctrl+Shift+P`), Clean Mode, Focus Mode, Reduced Motion, and Performance Mode.
- **Themer-Inspired Theme Engine:** 7 built-in validated themes (`Graphite Glass`, `Porcelain Light`, `Midnight Glass`, `Tokyo Night`, `Nord`, `Pure OLED`, `High Contrast`), live preview, follow-system appearance, JSON-only import/export (`TermiTheme` v1 & `ThemerColorSet`), and zero PTY interruption on theme switches.
- **IntelliSense Architecture Foundation:** Session-only, reversible OSC 133 / OSC 633 / OSC 7 parser, alternate-screen detection, secret-prompt suspension, and typed Phase 2 completion provider contracts — never modifying persistent user shell dotfiles.
- **Strict Security & Coexistence:** `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, restrictive CSP, Zod-validated IPC with `senderFrame` verification, OS-backed `safeStorage` wrapper, zero telemetry, and **never** alters Windows Terminal or OS default-terminal settings.

## Quick Start

Requires Node.js >= 20 (`corepack` included).

```bash
# Install workspace dependencies
corepack pnpm install

# Build all workspaces (shared, platform, desktop)
corepack pnpm build

# Launch Termi in development mode (Vite HMR + Electron)
corepack pnpm dev

# Run unit tests (Vitest)
corepack pnpm test

# Run real Electron E2E acceptance suite (Playwright)
corepack pnpm test:e2e

# Run real performance benchmarks
corepack pnpm bench
```

## Documentation
- [AGENTS.md](./AGENTS.md) — Mandatory global development contract
- [PRODUCT_SPEC.md](./PRODUCT_SPEC.md) — Product scope, principles, and non-goals
- [ARCHITECTURE.md](./ARCHITECTURE.md) — Monorepo design, repository research, dependency/license decisions, IntelliSense foundation
- [DESIGN_SYSTEM.md](./DESIGN_SYSTEM.md) — Graphite Glass tokens, typography, motion, and Themer-inspired theme schema
- [SECURITY.md](./SECURITY.md) — Electron hardening, initial threat model, and Optional Default Terminal Policy
- [FEATURE_MATRIX.md](./FEATURE_MATRIX.md) — Verified feature status and test evidence
- [ROADMAP.md](./ROADMAP.md) — Phase 1–4 progression
- [HANDOFF.md](./HANDOFF.md) — Launch commands, key decisions, and Phase 2 handoff
- [reports/PHASE_01.md](./reports/PHASE_01.md) — Concise Phase 1 verification report & real screenshots
