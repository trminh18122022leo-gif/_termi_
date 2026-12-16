# FEATURE_MATRIX.md — Synchronized Verification Matrix (`v0.1.0` Windows 11 x64 GA)

Status legend: `VERIFIED` | `IMPLEMENTED BUT UNVERIFIED` | `DEFERRED (v0.2.0)` | `CONFIGURED (DEFERRED OS)` | `BLOCKED (USER CREDENTIALS)`

## Phase 1 — Foundation, Terminal Core & Premium UI (Windows 11 x64: `VERIFIED`)
| Requirement / Capability | Status | Evidence & Notes |
| :--- | :--- | :--- |
| **Electron `42.11.18` Hardening + 6/6 Security Fuses (`contextIsolation`, `sandbox`, `nodeIntegration=false`, CSP, `nosniff`, Permission Lockdown, Exact `pathToFileURL` IPC Origin, Zod `4.6.7`)** | `VERIFIED` | `termi.spec.ts`, `security-hardening-phase4.test.ts`, `verify:fuses` (`6/6 PASS`), direct fused `Termi.exe` smoke (`PASS`). |
| **Real PTY Core (`node-pty@1.1.0` ConPTY, Bounded Queues, Backpressure Ack, Owned-PID Cleanup)** | `VERIFIED` | 14 live E2E tests, 4-cycle tab leak check (`activePtysAfter: 1`), 423 KB burst (`0` drops). |
| **Windows Shell Discovery (PowerShell 7, Windows PowerShell, CMD, Git Bash, WSL)** | `VERIFIED` | 4 local shells live-verified; WSL `wsl.exe -l -v` UTF-16LE parser + path quoting unit-verified (`windows-ga-workstream3.test.ts`). |
| **macOS & Linux Shell Discovery / Unix PTY / Platform Adapters** | `CONFIGURED (DEFERRED OS)` | `unix.ts` & parsers type-safe and unit-tested on Windows; Unix CI gated behind `workflow_dispatch` `enable_unix_ci`. |
| **Unicode 11, UTF-8, Vietnamese Text, IME & Interactive CLI / Alternate-Screen Compatibility** | `VERIFIED` | Verified `Xin chào Termi — Tiếng Việt UTF-8 ✓`, `git`, `1049h/l`, `node -i` REPL, and `cmd.exe` live I/O. |
| **Tabs, Recursive Split Panes, Focus, Output Search, Clipboard & Responsive Resize** | `VERIFIED` | Verified 4 simultaneous PTYs, nested splits, search, `1024×680` & `1440×900` viewports. |
| **GPU Rendering (WebGL2) + DOM Fallback + Lightweight Low-Memory Mode (`--termi-low-memory`)** | `VERIFIED` | WebGL2 + DOM live fallback + configurable scrollback cap (`1,000–25,000`); app JS heap `26.6–29.7 MB` (`343.5–379.0 MB` Chromium OS working set). |
| **Optional Default Terminal Policy & Windows Terminal Non-Interference** | `VERIFIED` | `HKCU:\Console\%%Startup` & Windows Terminal verified untouched; `ITerminalHandoff` cleanly `DEFERRED (v0.2.0)`. |

## Phase 2 — IDE-Quality IntelliSense Engine (Windows 11 x64: `VERIFIED`)
| Requirement / Capability | Status | Evidence & Notes |
| :--- | :--- | :--- |
| **Modular Engine (`@termi/intellisense`): Parser, Fuzzy Scorer, LRU Cache, Cancellation, Timeout/Error Isolation, Stale Rejection** | `VERIFIED` | `intellisense-engine.test.ts` (8 tests) + benchmark (`0` errors, `0` timeouts). |
| **8 Local Zero-Network Providers, Cursor-Anchored Popup, Ghost Text, Non-Executing Tab Insert, `OSC 133/633` Input Ownership** | `VERIFIED` | Verified live in PowerShell 7 (`07`–`11`), suppressed in `node -i` REPL, secret inputs, `OFF` mode, and `cmd.exe` (`Native PTY` E2E). |
| **Completion Latency Targets (Cached `<= 10 ms`, Uncached `<= 50 ms`, `0%` Idle CPU)** | `VERIFIED` | Measured IPC (`Electron 42.11.18`): cached **`p50 0.8 / p95 1.1 ms`**, uncached **`p50 2.2 / p95 36.0 ms`**, idle CPU **`0.0%`**. |
| **Unix Shell Session Scripts (Bash/Zsh/Fish on macOS/Linux)** | `CONFIGURED (DEFERRED OS)` | Session scripts shipped & type-checked; deferred from `v0.1.0` Windows GA. |

## Phase 3 — Developer Productivity Ecosystem (Windows 11 x64: `VERIFIED`)
| Requirement / Capability | Status | Evidence & Notes |
| :--- | :--- | :--- |
| **Shared Execution Policy & `SafeProcessRunner` (Single-Use SHA-256 `ApprovalChallenge`, `shell: false`, `.cmd` Safety, Redaction, Audit, Tree Cleanup)** | `VERIFIED` | `ecosystem-phase3.test.ts` + `security-hardening-phase4.test.ts` (`40/40` Vitest `PASS`). |
| **3A — Command Intelligence (Offline Docs, Inspector, Risk Badges, Translation w/ Caveats, Error Doctor, Favorites, Insert-Only)** | `VERIFIED` | Unit + live E2E (`12-phase3-command-intelligence.png`). |
| **3B — Tool Store (WinGet Live + Scoop & Chocolatey Unit-Verified; Non-Windows Deferred)** | `VERIFIED` (Windows) / `CONFIGURED (DEFERRED OS)` (Unix) | WinGet live discovery + `Scoop`/`Chocolatey` list parsers, arg builders, and traversal/flag rejection verified (`windows-ga-workstream3.test.ts`). |
| **3B — Environment Manager (21 Runtimes), Project DNA & Symlink-Safe Workspace Inspector** | `VERIFIED` | 12/21 local runtimes live (`14`), `fs.realpath` symlink containment + expanded secret blocklist + `lsof`/`ss` parsers verified. |
| **3C — Automation Studio (DAG Engine, Typed Params, Approval Gate, Cancellation, Recorder, JSON Import/Export)** | `VERIFIED` | Unit + live E2E (`13-phase3-automation-studio.png`); explicit in-app-only scheduling notice. |
| **3D — OpenSSH Manager, GnuPG (`--with-colons` + Live Agent Ping) & Git Center / Repo-Local Signing** | `VERIFIED` | Isolated SSH/GPG/Git signing verified with zero private-key leak; manual Pinentry/YubiKey runbook in `docs/QA_WINDOWS_MANUAL.md`. |
| **3E — AI Hub (Local CLI Agents + Opt-In `safeStorage` Remote AI Provider)** | `VERIFIED` | `Claude Code` detected live; `RemoteAiProviderService` fail-closed & verified against loopback HTTP mock (`windows-ga-workstream3.test.ts`). |
| **3E — MCP Manager (Config Discovery + Secret Masking + Opt-In Approved Live Stdio Probe)** | `VERIFIED` | Live `initialize` + `tools/list` probe verified against `tests/fixtures/mock-mcp-server.mjs` in Vitest & Playwright E2E. |
| **3E — Local `SKILL.md` Discovery & Plugin Boundary** | `VERIFIED` (Local Skills) / `DEFERRED (v0.2.0)` (Executable Plugins) | v0.1.0 explicitly scoped to Verified Local `SKILL.md` Discovery & built-in adapters; third-party executable plugins blocked & deferred to `v0.2.0`. |

## Phase 4 — Production Optimization, Hardening & Windows Release (`v0.1.0`)
| Requirement / Capability | Status | Evidence & Notes |
| :--- | :--- | :--- |
| **EN/VI UI Localization & Advanced Appearance Studio (Custom Palette Studio, WCAG Contrast, Cursor Blink, Read-Only WT Scheme Copy)** | `VERIFIED` | Full Vietnamese Settings verified (`16-phase4-vietnamese-studio.png`), zero PTY reset, unit-tested WT scheme JSON export. |
| **Vite Code Splitting & Lazy Modals (`SettingsModal`, `CommandPalette`, Phase 3 Views)** | `VERIFIED` | Entry `index.js` shrunk `948.3 kB` → **`80.4 kB`** (`24.6 kB` gzip). |
| **Production Dependency Audit, CycloneDX 1.5 SBOM & License Notices** | `VERIFIED` | `pnpm audit --prod`: **`0` vulnerabilities**; `0` Electron advisories; `reports/sbom.cdx.json` (463 components) & `THIRD_PARTY_NOTICES.md`. |
| **Update Integrity Policy & Dual Channel Packaging (`package:win:rc`, Fail-Fast `package:win:prod`, `package:win:msix` + 5 Store Logos)** | `VERIFIED` | `package:win:prod` verified fail-fast without signing certs; `package:win:rc` built & checksummed (`release/SHA256SUMS.txt`); 5 Store PNGs generated. |
| **Clean-VM / Windows Sandbox Automated QA Kit (`qa-windows-installer.ps1`, `termi-clean-sandbox.wsb`)** | `IMPLEMENTED BUT UNVERIFIED` | `PSParser` 0 errors + `-DryRun` `DRY_RUN_PASS`; ready for one-click host Sandbox run. |
| **Signed Windows GA Release & Microsoft Store MSIX Submission** | `BLOCKED (USER CREDENTIALS)` | Ready in `docs/RELEASE_WINDOWS.md`; awaiting user Authenticode / Azure Trusted Signing / Partner Center Publisher ID. |
