# PRODUCT_SPEC.md — Termi

**Name:** Termi  
**Tagline:** Your command universe.  
**Positioning:** Intelligent Command-Line IDE (cross-platform Electron desktop application).

## Target Platforms
- Windows 11 x64 *(verified locally in Phase 1)*
- macOS ARM64 & Intel *(platform adapter & CI workflow configured; runtime testing pending macOS runner)*
- Ubuntu 24.04 LTS x64 *(platform adapter & CI workflow configured; runtime testing pending Linux runner)*

## Phase 1 Product Scope
1. **Terminal Core:** Real PTY sessions via `node-pty`, automatic installed-shell discovery, interactive I/O, resizing, UTF-8/Unicode/Vietnamese/IME, ANSI/VT & alternate-screen compatibility (`vim`, `nano`, `git`, AI CLIs), scrollback, output search, copy/paste, tabs, horizontal & vertical split panes, profiles, exit status, bounded output queues, PTY backpressure, and Termi-owned process cleanup.
2. **Apple-Inspired Interface:** Minimal, calm Graphite Glass aesthetic keeping the terminal viewport as the primary workspace, with collapsible sidebar, refined tab bar, platform-adaptive title bar, status bar, Spotlight Command Palette, Settings dialog, Clean Mode, Focus Mode, Reduced Motion, and Performance Mode.
3. **Themer-Inspired Theme Engine:** Versioned JSON-only theme schema separating application tokens from terminal ANSI 16-color palettes, 7 built-in themes, live preview, follow-system appearance, font & opacity settings, import/export, and validation without interrupting live PTYs.
4. **IntelliSense Readiness:** OSC 133/633/7 stream parser, prompt/CWD/exit-code tracking, alternate-screen & secret-prompt suspension, session-only reversible shell integration, and Phase 2 completion provider contracts.
5. **Security & Coexistence:** Hardened Electron runtime, local-first storage, zero telemetry, OS-backed credential protection adapter, and strict non-interference with Windows Terminal and OS default terminal settings.

## Explicit Non-Goals
- No Terminal Academy, lessons, quizzes, educational scoring, practice sandboxes, or simulated terminals.
- No secondary desktop runtimes (no Tauri, no Qt).
- No nonfunctional placeholder UI navigation items for Phase 2–4 modules.
- No automatic or silent default-terminal registration.
