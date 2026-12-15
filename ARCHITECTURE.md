# ARCHITECTURE.md — Termi System Architecture & Research Decisions

## 1. Monorepo Layout
Termi uses a focused `pnpm` workspace monorepo with three cohesive packages (no empty placeholder packages):

- `packages/shared` (`@termi/shared`): Typed IPC channel definitions & Zod validation schemas, terminal & split-pane domain models, versioned Themer-inspired theme schema & palette generator, OSC 133/633/7 integration parser, IntelliSense contracts, security authorization policies, and Phase 2–4 extension interfaces.
- `packages/platform` (`@termi/platform`): Cross-platform adapters (`WindowsPlatformAdapter`, `MacOsPlatformAdapter`, `LinuxPlatformAdapter`) for shell discovery, standard directories, keyboard conventions, window chrome behavior, session-only shell integration plans, environment sanitization, and default-terminal policy declarations.
- `apps/desktop` (`@termi/desktop`):
  - `src/main/`: Hardened Electron main process, `PtyService` (`node-pty` + bounded queues + backpressure + owned-PID cleanup), `SettingsStore` (atomic JSON persistence), `CredentialVaultService` (`safeStorage`), IPC handlers with `senderFrame` & Zod validation.
  - `src/preload/`: Minimal explicit `contextBridge` API (`window.termi`).
  - `src/renderer/`: Sandboxed React 19 + Zustand UI, `TerminalInstanceManager` (persistent `@xterm/xterm` v6 instances decoupled from React re-renders so theme/font/split changes never recreate PTYs), WebGL2 + DOM fallback renderer, and semantic CSS design tokens.

## 2. Repository Research & Dependency Decisions

| Reference / Library | License | Decision | Rationale |
| :--- | :--- | :--- | :--- |
| `xtermjs/xterm.js` (`@xterm/xterm@6.0.0`, addons) | MIT | **Adopted** | Industry-standard VT/ANSI emulator with WebGL2 glyph atlas (`@xterm/addon-webgl`), built-in DOM fallback (canvas addon removed in v6), Unicode 11, Search, Fit, and WebLinks. |
| `microsoft/node-pty@1.1.0` | MIT | **Adopted** | Official N-API (`node-addon-api`) PTY binding shipping Windows ConPTY (`conpty.dll` + `OpenConsole.exe`) and Unix PTY prebuilds. |
| `mjswensen/themer` | MIT | **Pattern Adopted** | Adopted palette-driven `ColorSet` (`shade0..7`, `accent0..7` with automatic shade interpolation) strictly as validated JSON (zero JS execution). |
| `microsoft/terminal` & `microsoft/vscode` | MIT | **Pattern Adopted** | Adopted OSC 133 / OSC 633 / OSC 9;9 semantic prompt & CWD protocols, ConPTY flow-control patterns, and strict separation of screen text vs. structured shell context. |
| `microsoft/inshellisense`, `withfig/autocomplete`, `carapace-sh/carapace-bin`, `PowerShell/PSReadLine` | MIT / Apache-2.0 | **Phase 2 Contracts** | Informed `ShellInputContext`, `CompletionProvider`, `AbortSignal` cancellation, `sequenceId` staleness rejection, and secret/alt-screen suspension contracts. |
| `wavetermdev/waveterm` (Apache-2.0), `Eugeny/tabby` (MIT), `wezterm/wezterm` (MIT), `ghostty-org/ghostty` (MIT) | Permissive | **Design Reference** | Studied calm chrome proportions, GPU rendering fallback, split-pane ergonomics, and native window integration without merging repos or copying branding. |
| `catppuccin/catppuccin`, `tokyo-night-vscode-theme` | MIT | **Visual Inspiration** | Inspired built-in `Tokyo Night` and `Nord` themes alongside original `Graphite Glass`, `Porcelain Light`, `Midnight Glass`, `Pure OLED`, and `High Contrast`. |
| Future productivity references (`atuin`, `tldr`, `navi`, `mise`, `winget-cli`, `brew`, `openssh`, `gnupg`) | Various | **Deferred to Phases 2–4** | Represented only via typed extension interfaces in `packages/shared/src/extensions/contracts.ts`; zero placeholder UI shipped in Phase 1. |

## 3. Local Environment Audit (Windows 11 Pro x64)
- **OS & Hardware:** Windows 11 Pro 10.0.22631 x64, 12th Gen Intel Core i7-12700H (14C/20T), NVIDIA GeForce RTX 3060 Laptop GPU + Intel Iris Xe, 15.7 GB RAM, 54.65 GB free on `C:`.
- **Toolchains Reused:** Node.js `v24.18.0`, npm `11.16.0`, Corepack `0.35.0` (`pnpm@10.34.10`), Python `3.14.6`, Git `2.55.0.windows.2`, Visual Studio Professional 2026 (`VC++` toolset) + Windows 10/11 SDK `10.0.26100.0`.
- **Discovered System Tools (Read-Only):** PowerShell 7 (`7.7.1`), Windows PowerShell (`5.1.22621`), CMD, Git Bash (`C:\Program Files\Git\bin\bash.exe`), OpenSSH `9.5p1`, GnuPG `2.5.21`, Windows Terminal (`wt.exe`, untouched). WSL installed with 0 Linux distributions configured.

## 4. PTY Flow Control & Lifecycle
- `PtyService` buffers incoming output per session with a 256 KB high watermark (`pty.pause()`), 64 KB low watermark (`pty.resume()` on renderer `pty:ack`), and a 2 MB hard overflow ceiling so runaway stdout cannot exhaust main-process memory.
- Small interactive echoes (<= 512 B) flush immediately to keep local input latency near ~15 ms; bursts coalesce in 6 ms / 64 KB slices.
- Shutdown (`killSession` / `disposeAll` / `before-quit` / `SIGINT` / `SIGTERM`) terminates only Termi-tracked PIDs (`pty.kill()` + Windows `taskkill /PID <pid> /T /F` exclusively for owned PIDs).

## 5. IntelliSense-Ready Shell Integration (Phase 2 Foundation)
- Never scrapes terminal screen text as an authoritative command buffer.
- `OscIntegrationParser` incrementally parses `OSC 133` (`A`/`B`/`C`/`D;<exit>`), `OSC 633` (`E;<cmd>`, `P;Cwd=<path>`), `OSC 7`, `OSC 9;9`, `DECSET/DECRST 1049/47` (alternate screen), and secret/password prompt patterns.
- Optional, session-scoped integration (`termi-pwsh-integration.ps1` for PowerShell 7/5.1 and `PROMPT_COMMAND` env overlay for Bash) wraps existing user prompts in memory without editing `$PROFILE`, `.bashrc`, or `.zshrc`.
- `evaluateIntelliSenseEligibility()` automatically suspends completion in alternate-screen TUIs (`vim`, `nano`), on password/passphrase prompts, or when shell integration is unavailable.
