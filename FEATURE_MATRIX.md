# FEATURE_MATRIX.md — Termi Verification Matrix (Phase 1 & Phase 2)

Status legend: `PASS` | `FAIL` | `BLOCKED` | `NOT RUN` | `PARTIAL`

## Phase 1 — Foundation, Terminal Core & Premium UI
| Area / Feature | Status | Platform Evidence | Verification Notes |
| :--- | :--- | :--- | :--- |
| **Electron Hardening (`contextIsolation`, `sandbox`, `nodeIntegration=false`, CSP, `senderFrame`, Zod IPC)** | `PASS` | Windows 11 x64 | Re-verified in Phase 2 regression E2E (`termi.spec.ts` Test 1). |
| **Real PTY Core (`node-pty@1.1.0` ConPTY, bounded queues, flow-control ack)** | `PASS` | Windows 11 x64 | Verified across 8 live E2E tests + 423 KB burst benchmark (0 dropped bytes). |
| **Shell Discovery (PowerShell 7, Windows PowerShell, CMD, Git Bash, WSL)** | `PASS` | Windows 11 x64 | Discovers 4 local shells (`pwsh` 7.7.1, `powershell` 5.1, `cmd`, Git Bash); 0 WSL distros present. |
| **macOS & Linux Shell Discovery / Adapters / CI** | `NOT RUN` | macOS / Ubuntu | Adapters + `.github/workflows/ci.yml` prepared; not yet executed on macOS/Ubuntu runners. |
| **Unicode 11, UTF-8, Vietnamese Text & IME Compatibility** | `PASS` | Windows 11 x64 | Verified `Xin chào Termi — Tiếng Việt UTF-8 ✓` & Vietnamese path completions (`tài liệu dự án`). |
| **Interactive CLI & Alternate-Screen Compatibility** | `PASS` | Windows 11 x64 | Verified `git`, DECSET/DECRST `1049h/l`, and interactive `node -i` REPL isolation. |
| **Tabs, Recursive Horizontal & Vertical Split Panes, Focus & Resize** | `PASS` | Windows 11 x64 | Verified 4 simultaneous independent PTYs, nested splits, HiDPI top-left prompt alignment (`01`, `02`, `06`). |
| **Process Tree Cleanup (Termi-Owned PIDs Only)** | `PASS` | Windows 11 x64 | Verified in E2E `afterAll` (`stillAlive = []`). |
| **GPU Rendering (WebGL2) + DPR Sync + Tested DOM Fallback** | `PASS` | Windows 11 x64 | WebGL2 active with HiDPI DPR-sync guard + live DOM fallback verified without recreating PTYs. |
| **Apple-Inspired Graphite Glass UI, Themer Engine (7 Themes + Import/Export) & Modes** | `PASS` | Windows 11 x64 | Unit tests + E2E verified zero PTY reset across theme switches, Clean/Focus/Reduced-Motion/Performance modes. |
| **Optional Default Terminal Policy & Windows Terminal Non-Interference** | `PASS` | Windows 11 x64 | E2E verified `HKCU:\Console\%%Startup` untouched; no fake toggle. |
| **Unsigned Local Packaging (`electron-builder --dir`)** | `PASS` | Windows 11 x64 | Built `release/win-unpacked/Termi.exe` with `node-pty` unpacked. |
| **Memory Target (<= 200 MB Idle Process-Tree RAM)** | `PARTIAL` | Windows 11 x64 | Measured 359–366 MB Electron 38 working set; startup (759 ms) & input echo (15.0 ms) beat targets. |

## Phase 2 — IDE-Quality IntelliSense Engine
| Area / Feature | Status | Platform Evidence | Verification Notes |
| :--- | :--- | :--- | :--- |
| **Modular Engine (`@termi/intellisense`): Parser, Fuzzy Scorer, LRU Cache, Timeout/Error Isolation, Stale Rejection** | `PASS` | Windows 11 x64 | Verified in `intellisense-engine.test.ts` (8 tests) + 0 errors / 0 timeouts under real workload benchmark. |
| **Shell-Specific Escaping & Mid-Command / Multiline Replacement** | `PASS` | Windows 11 x64 | Verified PowerShell/Bash/CMD quoting for spaces & Vietnamese paths, mid-command edit (`git ch --dry-run`), chained/multiline segments. |
| **Providers: Commands, Declarative CLI Specs (Git/PS/npm/pnpm/Python/pip/uv/Docker/gh), Flags, Paths, Git Refs, Project Scripts, Env Names, Sanitized History, Snippets** | `PASS` | Windows 11 x64 | Verified via unit tests + live E2E (`07` Git subcommands, `08` Git branch, `09` `package.json` scripts, `11` Docker, Vietnamese paths). |
| **Cursor-Anchored Popup, Ghost Text, Documentation Flyout, Boundary Clamping & Theme Adaptation** | `PASS` | Windows 11 x64 | Verified in Graphite Glass (`07`, `08`, `09`) & Porcelain Light (`11`); `Tab` inserts without executing; `Esc` dismisses. |
| **Input Ownership & Non-Interference (REPLs, Secret Prompts, Alternate Screen, OFF/BASIC/SMART Modes)** | `PASS` | Windows 11 x64 | Verified live suppression inside `node -i` REPL (`OSC 133;C`), on `--token=sk-...`, and in `OFF` mode (`10-settings-intellisense.png`). |
| **IntelliSense Latency Targets (Cached <= 10 ms, Uncached <= 50 ms, Zero Idle CPU Overhead)** | `PASS` | Windows 11 x64 | Measured IPC round-trip: cached **p50 0.30 ms / p95 1.10 ms**, uncached **p50 0.80 ms / p95 18.30 ms**, idle CPU **0.0%**. |
| **Unix Shell Runtime Integration (Bash/Zsh/Fish on macOS/Linux) & WSL Live Testing** | `NOT RUN` | macOS / Linux / WSL | Session-only scripts implemented; awaiting macOS/Linux CI runners & WSL distro test host. |
| **Phase 3–4 Modules (Automation Studio, Tool Store, Git/SSH/GPG Managers, AI Hub, MCP)** | `NOT RUN` | N/A | Extension interfaces prepared; Phase 4 `AI ENHANCED` mode strictly non-operational with zero remote calls. |
