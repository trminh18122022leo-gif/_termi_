# FEATURE_MATRIX.md — Independent Requirements Traceability Matrix (Phases 1–4)

Status legend (Final Audit): `VERIFIED` | `IMPLEMENTED BUT UNVERIFIED` | `PARTIAL` | `NOT IMPLEMENTED` | `UNSUPPORTED` | `BLOCKED` | `FAILED`

## Phase 1 — Foundation, Terminal Core & Premium UI (Phase Verdict: `PARTIAL`)
| Requirement / Capability | Status | Evidence & Notes |
| :--- | :--- | :--- |
| **Electron Hardening (`contextIsolation`, `sandbox`, `nodeIntegration=false`, CSP, `nosniff`, Permission Lockdown, Exact `pathToFileURL` IPC Origin, Zod)** | `VERIFIED` | Verified in `termi.spec.ts`, `security-hardening-phase4.test.ts`, and packaged `Termi.exe` smoke on Electron `39.8.10`. |
| **Real PTY Core (`node-pty@1.1.0` ConPTY, Bounded Queues, Backpressure Ack, Owned-PID Cleanup)** | `VERIFIED` | Verified across 13 live E2E tests, packaged `Termi.exe` smoke, and 423 KB burst (`0` drops, `0.81–0.99 MB/s`). |
| **Windows Shell Discovery (PowerShell 7, Windows PowerShell, CMD, Git Bash, WSL)** | `VERIFIED` | Discovers 4 installed local shells on Windows 11; 0 WSL distros installed locally. |
| **macOS & Linux Shell Discovery / Unix PTY / Platform Adapters** | `IMPLEMENTED BUT UNVERIFIED` | `packages/platform/src/adapters/unix.ts` & `.github/workflows/ci.yml` ready; not yet executed on macOS/Ubuntu hosts. |
| **Unicode 11, UTF-8, Vietnamese Text, IME & Alternate-Screen / Interactive CLI Compatibility** | `VERIFIED` | Verified `Xin chào Termi — Tiếng Việt UTF-8 ✓`, Vietnamese paths, `git`, DECSET/DECRST `1049h/l`, `node -i` REPL. |
| **Tabs, Recursive Vertical/Horizontal Split Panes, Focus, Output Search, Clipboard & Resize** | `VERIFIED` | Verified 4 simultaneous PTYs, nested splits, search, `1024×680` & `1440×900` resizing (`01`, `02`, `06`, `17`). |
| **GPU Rendering (WebGL2) + HiDPI DPR Sync + Tested DOM Fallback** | `VERIFIED` | Verified WebGL2 active + live DOM fallback without recreating PTYs. |
| **Apple-Inspired Graphite Glass UI, Themer Engine (7 Built-In Themes + JSON Import/Export) & Interface Modes** | `VERIFIED` | Verified zero PTY reset across theme switches, Clean Mode, Focus Mode, Reduced Motion, Performance Mode. |
| **Optional Default Terminal Policy & Windows Terminal Non-Interference** | `VERIFIED` | Verified `HKCU:\Console\%%Startup` untouched; default-terminal registration intentionally `UNSUPPORTED`/disabled in RC (no fake toggle). |
| **Idle Process-Tree Memory Target (`<= 200 MB`)** | `PARTIAL` | Measured `369.5 MB` cold / `368.0 MB` warm on Electron 39; cold startup (`1123 ms`) & input echo (`14.8 ms`) beat targets. |

## Phase 2 — IDE-Quality IntelliSense Engine (Phase Verdict: `PARTIAL`)
| Requirement / Capability | Status | Evidence & Notes |
| :--- | :--- | :--- |
| **Modular Engine (`@termi/intellisense`): Shell Lexer/Parser, Fuzzy Scorer, LRU Cache, Cancellation, Timeout/Error Isolation, Stale Rejection** | `VERIFIED` | Verified in `intellisense-engine.test.ts` (8 tests) + benchmark (`0` errors, `0` timeouts). |
| **8 Local Zero-Network Providers (Commands, CLI Specs, Flags, Paths, Git Refs, Scripts, Env Names, Sanitized History, Snippets)** | `VERIFIED` | Verified in unit + live E2E (`07`–`11`), including Vietnamese/spaced paths & shell-specific escaping. |
| **Cursor-Anchored Popup, Ghost Text, Docs Flyout, Non-Executing Tab Insertion & Input Ownership (`OSC 133/633`)** | `VERIFIED` | Verified live in Graphite Glass & Porcelain Light; suppressed inside `node -i` REPL, on secret inputs, and in `OFF` mode. |
| **Completion Latency Targets (Cached `<= 10 ms`, Uncached `<= 50 ms`, `0%` Idle CPU)** | `VERIFIED` | Measured IPC: cached **`p50 0.30 / p95 0.50 ms`**, uncached **`p50 1.00 / p95 23.00 ms`**, idle CPU **`0.0%`**. |
| **Unix Shell Session Scripts (Bash/Zsh/Fish) & WSL Live Runtime Verification** | `IMPLEMENTED BUT UNVERIFIED` | Session scripts (`termi-bash/zsh/fish-integration.*`) shipped; awaiting macOS/Linux CI & WSL distro test host. |

## Phase 3 — Developer Productivity Ecosystem (Phase Verdict: `PARTIAL`)
| Requirement / Capability | Status | Evidence & Notes |
| :--- | :--- | :--- |
| **Shared Execution Policy (`ExecutionPolicyEngine` + `SafeProcessRunner`: Single-Use SHA-256 Token, `shell: false`, `.cmd` Safety, Redaction, Audit, Tree Cleanup)** | `VERIFIED` | Verified tamper/replay rejection, `.cmd` space/metacharacter safety, and cancellation (`ecosystem-phase3.test.ts`). |
| **3A — Command Intelligence (Offline Library, Inspector, Risk Badges, Shell Translation w/ Caveats, Error Doctor, Favorites, Insert-Only)** | `VERIFIED` | Verified unit + live E2E (`12-phase3-command-intelligence.png`). |
| **3B — Tool Store Adapters (WinGet Verified; Scoop/Choco/Brew/APT/DNF/Pacman/mise Implemented)** | `PARTIAL` | WinGet live discovery + package-ID validation + no-leak approval flow `VERIFIED`; `apt`/`mise` list parsers added; non-Windows/absent managers `IMPLEMENTED BUT UNVERIFIED`. |
| **3B — Environment Manager (21 Runtimes), Static Project DNA & Safe Workspace Inspector (Files/Ports/Processes)** | `VERIFIED` | 12/21 local runtimes verified (`npm 11.16.0`, etc., `14`); symlink-safe containment + expanded secret blocklist + macOS `lsof` / Linux `ss` parsers unit-verified. |
| **3C — Automation Studio (Versioned DAG, Typed Params, Parallel/Retry/Timeout, Approval Gate, Cancellation, Recorder, JSON Import/Export)** | `VERIFIED` | Verified live multi-step execution, failure skip, abort cancellation, and explicit in-app-only scheduling notice (`13`). |
| **3D — OpenSSH Manager, GnuPG (`--with-colons` + Live Agent Ping) & Git Center / Repo-Local Signing** | `PARTIAL` | Isolated SSH Ed25519 keygen (no private-key leak, `..`/flag rejection), GnuPG inspection (`privateKeyExportEnabled: false`), and repo-local Git signing `VERIFIED`; interactive Pinentry GPG keygen `IMPLEMENTED BUT UNVERIFIED`. |
| **3E — AI Hub (Local CLI Discovery/Launch, Prompt Library, Offline Workflow Drafter)** | `VERIFIED` | Live detected `Claude Code`, draft-only workflows, zero remote telemetry (`15`); opt-in remote AI provider `NOT IMPLEMENTED` (safely disabled). |
| **3E — MCP Manager (Read-Only Config Discovery, Secret Env Masking, Approved `.mcp.json` Write)** | `PARTIAL` | Discovery, secret masking & approved `.mcp.json` registration `VERIFIED`; live stdio JSON-RPC tool probing `NOT IMPLEMENTED`. |
| **3E — Skills & Capability-Based Plugins (`SKILL.md` Discovery, Strict Untrusted Plugin Blocking)** | `PARTIAL` | Local skill scan & untrusted third-party plugin blocking `VERIFIED`; out-of-process `UtilityProcess` plugin sandbox `NOT IMPLEMENTED` (safely blocked). |

## Phase 4 — Production Optimization, Security Hardening & Cross-Platform Release (Phase Verdict: `PARTIAL`)
| Requirement / Capability | Status | Evidence & Notes |
| :--- | :--- | :--- |
| **Cohesive EN/VI UI Localization (Preserving Raw Terminal Output & Identifiers)** | `VERIFIED` | All chrome & Settings sections localized and verified live in `16-phase4-vietnamese-studio.png` with zero PTY reset. |
| **Advanced Appearance Studio (Custom Palette Studio, Live WCAG Contrast, Cursor Blink, Read-Only WT Scheme Export)** | `VERIFIED` | Verified live (`Studio Slate`, `WCAG 15.44:1`), zero PTY reset, unit-tested WT JSON export (`16`, `17`). |
| **Vite Code Splitting & Startup/Throughput Optimization** | `VERIFIED` | `index.js` `948 kB` → `115.7 kB`; cold startup `1647 ms` → `1123 ms`; PTY burst `0.81–0.99 MB/s`. |
| **Update Integrity Policy (`evaluateUpdateIntegrityPolicy`, HTTPS Allowlist, Constant-Time Digest)** | `VERIFIED` | Unit-tested + verified in packaged `Termi.exe` smoke (`channel: unsigned-rc`, `autoUpdateEnabled: false`, `18`). |
| **Supply Chain Audit, CycloneDX SBOM & Third-Party License Notices** | `PARTIAL` | `0` critical advisories (`81` → `43`), `reports/sbom.cdx.json` (454 components), `THIRD_PARTY_NOTICES.md` `VERIFIED`; `1` mitigated prod `zod` advisory & dev/Electron 42+ updates tracked. |
| **Windows x64 Unsigned RC Packaging (NSIS Setup + Portable + Unpacked + Icons + SHA-256 Checksums)** | `PARTIAL` | Artifacts built, checksummed (`release/SHA256SUMS.txt`), and unpacked `Termi.exe` live-smoke `VERIFIED`; clean-VM NSIS install/uninstall QA `IMPLEMENTED BUT UNVERIFIED`. |
| **Code Signing, Apple Notarization, Microsoft Store MSIX & macOS/Linux CI Execution** | `BLOCKED` | Requires authorized signing credentials, Store Publisher registration, and remote macOS/Ubuntu CI runners. |
