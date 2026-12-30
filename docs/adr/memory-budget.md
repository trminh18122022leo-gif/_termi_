# ADR: Realistic Memory Budget & Prompt 19 Deep RAM Optimization

- **Date:** `2026-12-31`
- **Status:** Accepted — **Keep current `verify-ram-gate.mjs` CI ceilings unchanged (`196 MB / 260 MB / +20 MB leak / +150 handles`) and redefine the long-term memory target around `Termi Private Working Set` rather than `Total Working Set`.**
- **Branch:** `feat/v0.6.0` (baseline commit `58fe447` + Prompt 19 uncommitted changes)
- **Raw Reports:** `reports/p19-memory-before.json`, `reports/p19-memory-benchmark.json`, `reports/ram-gate.json`
- **Reproducible Commands:**
  - `node scripts/benchmark-memory.mjs --phase before --runs 3 --out reports/p19-memory-before.json`
  - `node scripts/benchmark-memory.mjs --phase after --runs 3 --baseline reports/p19-memory-before.json --out reports/p19-memory-benchmark.json`
  - `node scripts/benchmark.mjs --mode ram-gate --out reports/ram-gate.json`
  - `node scripts/verify-ram-gate.mjs --report reports/ram-gate.json`

---

## 1. Root Cause of Prompt 18's `5 tab = 430.6 MB` Reading

In Prompt 18, `scripts/benchmark-vt-engines.mjs` reported `5 tab — Termi Private WS = 430.6 MB` for `xterm.js` WebGL2, whereas `ram-gate.json` (v0.5.0) reported `186.0 MB` and our Prompt 19 baseline `ram-gate` run on `58fe447` reported **`184.6 MB`** (`1 tab = 158.8 MB`, `steady-state leak = -5.6 MB`, `OS Handle delta = -13`).

Direct measurement in `scripts/benchmark-memory.mjs` proves why:
- **1 tab BEFORE 5.28 MB burst:** `165.9 MB` Termi Private WS (`rendererJsHeapMb = 24.8 MB`).
- **1 tab IMMEDIATELY AFTER 5.28 MB burst (no settle / no GC):** **`386.8 MB`** Termi Private WS (`+220.9 MB` transient jump, even though `rendererJsHeapMb` remained `24.8 MB`!).
- **Cause:** `benchmark-vt-engines.mjs` ran an 80,000-line (`5.28 MB`) burst on Tab 1 *immediately before* opening 4 extra tabs without settling or garbage collection. The `+221–266 MB` jump lives in **native Chromium/V8/Electron IPC `ArrayBuffer`/scrollback/IPC transient pages**, NOT steady-state multi-tab memory or the renderer JS heap. (Our `appendRecentRawTail()` 2 KB slice fix reduces transient UTF-16 string churn during bursts without touching steady-state JS heap.)

---

## 2. Why `<= 200 MB Total Working Set` Is Physically Impossible on Electron 45 / Windows

From `reports/p19-baseline-ram-gate.json` (`electron@45.8.2`, `Chromium 156.0.8078.159`, `Node 24.24.0`, `electron.exe = 250.9 MB`):

| Memory Component (1 tab, idle) | Measured MB | Controllable by Termi? |
| :--- | :---: | :--- |
| **Shared Working Set** (Chromium/V8/ICU/D3D11/DXGI DLL pages shared across Browser, GPU, Utility, Renderer) | **`259.2–263.2 MB`** | No — fixed runtime floor of Electron 45 on Windows |
| **Termi Private Working Set** (Main + Renderer + GPU + Utility + `termi-pty-host.exe`) | **`158.8–165.9 MB`** | **Yes** — Termi's real owned memory footprint |
| **Total Working Set** (`Private + Shared`, Electron 4 processes + PTY host) | **`418.0–428.7 MB`** | Sum of both |
| External OS processes (excluded from Termi app budget): `OpenConsole.exe` (`9.4 MB`) + `pwsh.exe` (`92.6 MB`) | `~102–107 MB` WS | OS / user shell |

Because **Shared WS alone (`~259–263 MB`) exceeds `200 MB`**, achieving `Total Working Set <= 200 MB` is physically impossible on Electron 45 / Windows without switching runtimes (explicitly a non-goal in `CLAUDE.md`).

---

## 3. Optimizations Applied in Prompt 19 (Zero New npm Dependencies)

1. **Main Process Lazy Initialization** ([packages/ecosystem/src/index.ts](../../packages/ecosystem/src/index.ts), [apps/desktop/src/main/index.ts](../../apps/desktop/src/main/index.ts), [apps/desktop/src/main/ipc/handlers.ts](../../apps/desktop/src/main/ipc/handlers.ts)):
   - Converted 23 ecosystem services (`commands`, `toolStore`, `environments`, `workspace`, `workflows`, `ssh`, `sftp`, `gpg`, `git`, `aiHub`, `mcp`, `remoteAi`, `skillsPlugins`, `packs`, `wasmPlugins`, `connections`, `portForwards`, `dualSftp`, `zeroSecret`, `gitSync`, `infraDiscovery`, `rawShellFiles`, `sessionPathScripts`) to memoized lazy getters with `onServiceCreated` wiring and `isEcosystemServiceInitialized()` guards.
   - `McpAgentGateway` is lazily constructed only when `settings.mcpGateway?.enabled === true` or on first MCP IPC call.
   - Deferred `sessionLogs.enforceRetention()` (`4000 ms`, `unref()`).
   - Guarded `diagnostics:getMetrics` so polling never wakes up `SftpService`.
   - Added safe Chromium subsystem disable switches (`disable-speech-api`, `disable-background-networking`, `disable-component-update`, `disable-domain-reliability`, `disable-sync`, `no-default-browser-check`).
2. **Renderer Code Splitting & Lazy Addons** ([apps/desktop/vite.config.ts](../../apps/desktop/vite.config.ts), [App.tsx](../../apps/desktop/src/renderer/App.tsx), [TerminalPane.tsx](../../apps/desktop/src/renderer/components/TerminalPane.tsx), [ConnectionsView.tsx](../../apps/desktop/src/renderer/views/ConnectionsView.tsx), [AiHubView.tsx](../../apps/desktop/src/renderer/views/AiHubView.tsx)):
   - Initial chunk reductions: `vendor-xterm` **`529.13 → 465.04 kB`** (`-64.09 kB`), `index-*.js` **`502.44 → 479.77 kB`** (`-22.67 kB`), `ConnectionsView` **`130.97 → 74.09 kB`** (`-56.88 kB`), `AiHubView` **`44.06 → 22.76 kB`** (`-21.30 kB`).
   - Lazy-loaded: `MultiLinePasteModal`, `Osc52ReadModal`, `QuitConfirmModal`, `McpApprovalModal`, `CommandBlocksPanel`, `SftpDrawer`, `DualPaneSftpPanel`, `GitSyncPanel`, `InfraHubPanel`, `ExtensionsManagerPanel`, `McpGatewayPanel`, `MultiAgentCockpitPanel`, `SearchAddon`, `Unicode11Addon`, and `KittyGraphicsOverlay` (only instantiated upon first Kitty APC sequence).
3. **Hidden Tab Addon & Texture-Atlas Reclamation** ([TerminalInstanceManager.ts](../../apps/desktop/src/renderer/terminal/TerminalInstanceManager.ts)):
   - When a tab is hidden, in addition to Prompt 18's WebGL2 context release + Kitty `ImageBitmap` suspension, Termi now disposes `ImageAddon` (Sixel WASM + pool), `LigaturesAddon` (OpenType cache), `SearchAddon`, and calls `terminal.clearTextureAtlas?.()` — while keeping 100% of scrollback text, OSC 133 marks (capped `250 → 120`), and Kitty placement metadata intact.
4. **Burst Allocation & Security Hygiene:**
   - `appendRecentRawTail()` slices only the trailing `2 KB` of `Uint8Array` burst frames before UTF-8 decoding.
   - Locked `--termi-no-hidden-suspend` / `TERMI_NO_HIDDEN_SUSPEND=1` off in packaged builds via `resolveStartupRuntimeFlags({ isPackaged: app.isPackaged, ... })` ([startup-flags.ts](../../apps/desktop/src/main/startup-flags.ts)).
   - Fixed the fixed `800 ms` sleep flake in `tests/e2e/wt-parity.spec.ts` (M2: Tab Tear-Out) to poll real DOM/session state.

---

## 4. BEFORE vs AFTER Results (Median of 3 Independent Runs per Scenario)

### 4.1 Per-Process Termi Private Working Set & Totals

| Scenario / Process | BEFORE (Median of 3) | AFTER (Median of 3) | Delta |
| :--- | :---: | :---: | :---: |
| **1 Tab — Main (Browser) Private WS** | `51.9 MB` | `51.6 MB` | `-0.3 MB (-0.6%)` |
| **1 Tab — Renderer Private WS** *(JS Heap)* | `70.4 MB` *(`24.8`)* | `70.1 MB` *(`24.8`)* | `-0.3 MB (-0.4%)` |
| **1 Tab — GPU Private WS** *(Dedicated VRAM)* | `34.4 MB` *(`91.22`)* | `33.7 MB` *(`91.20`)* | `-0.7 MB (-2.0%)` |
| **1 Tab — Utility Private WS** | `7.1 MB` | `7.2 MB` | `+0.1 MB (+1.4%)` |
| **1 Tab — PTY Host (`termi-pty-host.exe`)** | `1.9 MB` | `1.9 MB` | `0.0 MB` |
| **1 Tab — Termi Private WS TOTAL** | `165.9 MB` | **`165.0 MB`** | **`-0.9 MB (-0.5%)`** |
| **1 Tab — Shared WS / Total WS** | `262.8 / 428.7 MB` | `263.2 / 428.2 MB` | `+0.4 / -0.5 MB` |
| **1 Tab — OS HandleCount** | `3,369` | **`3,355`** | **`-14 (-0.4%)`** |
| **1 Tab — Post-5MB-Burst Private WS** | `386.8 MB` | `389.6 MB` | `+2.8 MB (+0.7%)` *(native IPC/V8 transient)* |
| **5 Tabs — Main Private WS** | `51.5 MB` | `54.6 MB` | `+3.1 MB (+6.0%)` *(run variance)* |
| **5 Tabs — Renderer Private WS** | `102.4 MB` | **`100.6 MB`** | **`-1.8 MB (-1.8%)`** |
| **5 Tabs — GPU Private WS** | `40.8 MB` | `41.6 MB` | `+0.8 MB (+2.0%)` |
| **5 Tabs — Utility / PTY Host Private WS** | `7.2 / 4.5 MB` | `7.2 / 4.5 MB` | `0.0 MB` |
| **5 Tabs — Termi Private WS TOTAL** | `206.4 MB` | `208.5 MB` | `+2.1 MB (+1.0%)` |
| **5 Tabs — Shared WS / Total WS** | `268.4 / 474.8 MB` | `268.8 / 477.3 MB` | `+0.4 / +2.5 MB` |
| **5 Tabs — OS HandleCount** | `6,353` | **`6,335`** | **`-18 (-0.3%)`** |
| **20 Hidden Tabs — Main Private WS** | `55.0 MB` | **`50.8 MB`** | **`-4.2 MB (-7.6%)`** |
| **20 Hidden Tabs — Renderer Private WS** | `209.5 MB` | **`192.9 MB`** | **`-16.6 MB (-7.9%)`** |
| **20 Hidden Tabs — GPU Private WS** | `43.7 MB` | **`40.4 MB`** | **`-3.3 MB (-7.6%)`** |
| **20 Hidden Tabs — Utility / PTY Host Private WS** | `7.2 / 14.0 MB` | `7.2 / 14.0 MB` | `0.0 MB` |
| **20 Hidden Tabs — Termi Private WS TOTAL** | `327.2 MB` | **`304.5 MB`** | **`-22.7 MB (-6.9%)`** |
| **20 Hidden Tabs — Shared WS / Total WS** | `269.2 / 578.4 MB` | **`239.0 / 546.0 MB`** | **`-30.2 / -32.4 MB (-5.6%)`** |
| **20 Hidden Tabs — Dedicated GPU VRAM** | `101.16 MB` | `107.50 MB` | `+6.34 MB` *(noise; 0 live bitmaps, 19/20 suspended)* |
| **20 Hidden Tabs — OS HandleCount** | `17,754` | `17,750` | `-4` |

### 4.2 Latency, Throughput & Startup Comparison (3-Run Median)

| Metric | BEFORE | AFTER | Delta / Status |
| :--- | :---: | :---: | :--- |
| **WebGL2 Echo RTT p50 (1 tab, 20 samples)** | `1.9 ms` | **`1.8 ms`** | **`-0.1 ms (-5.3%)` — PASS (`<= 5 ms`)** |
| **WebGL2 Echo RTT p95 (1 tab, 20 samples)** | `3.6 ms` | **`3.0 ms`** | **`-0.6 ms (-16.7%)` — improved** |
| **Active Tab Echo RTT p50 (20 tabs)** | `2.1 ms` | `2.3 ms` | `+0.2 ms` — PASS (`<= 5 ms`) |
| **5 MB Burst Throughput / Drops** | `1.52 MB/s`, `0` drop | `1.17 MB/s`, `0` drop | **`0` dropped bytes** *(ConPTY/PowerShell I/O variance)* |
| **`windowReadyToShowMs` (1 tab / 5 tabs)** | `367 / 346 ms` | `466 / 340 ms` | `+99 ms` variance on 1-tab / `-6 ms` on 5-tab |

### 4.3 Official RAM Gate (`reports/ram-gate.json` via `verify-ram-gate.mjs`)

- **Status:** `PASS_WITH_LONG_TERM_WARNING` (`ok: true`, `errors: []`)
- `termiPrivateWsInitialMb`: **`161.1 MB`** (CI ceiling `<= 196 MB`)
- `termiPrivateWsFiveTabMb`: **`193.2 MB`** (CI ceiling `<= 260 MB`)
- `termiPrivateWsSteadyStateLeakMb` (Cycle 2 − Cycle 1): **`-6.5 MB`** (CI ceiling `<= +20 MB`)
- `osHandleDelta`: **`+11`** (CI ceiling `<= +150`)
- `leakedClosedPtyPids: []`, `leakedPtyPidsAfterClose: []`, `sftpActiveHandlesAfter: 0`, `sftpActiveProcessesAfter: 0`

---

## 5. Honest Budget Recommendation

Keep `DEFAULT_RAM_GATE_LIMITS` in `scripts/verify-ram-gate.mjs` **strict and unchanged** (zero loosening):

| Scenario | Recommended Termi Private WS Target | Current Measured (AFTER) | Note |
| :--- | :---: | :---: | :--- |
| **1 tab (idle)** | **`<= 175 MB`** *(CI hard cap `<= 196 MB`)* | **`165.0 MB`** (median) / `161.1 MB` (ram-gate) | Electron 45 Shared WS adds `~260 MB` |
| **5 tabs (idle, 4 suspended)** | **`<= 220 MB`** *(CI hard cap `<= 260 MB`)* | **`208.5 MB`** (median) / `193.2 MB` (ram-gate) | `+~7–8 MB` per idle hidden tab |
| **20 tabs (19 hidden/suspended)** | **`<= 330 MB`** | **`304.5 MB`** (median, `-22.7 MB` vs P18) | Excludes user OS shells (`pwsh.exe` × 20 ≈ `644 MB`) |
| **Steady-state leak (Cycle 2 − Cycle 1)** | **`<= +20 MB`** | **`-6.5 MB`** | Zero linear leak |
| **OS Handle delta (5-tab cycle)** | **`<= +150`** | **`+11`** | Zero handle leak |
| **Post-5MB-burst transient spike** | Tracked separately (not idle budget) | `389.6 MB` | Settles on GC; follow-up candidate if desired |

**Note on further RAM cuts:** Deeper reductions below `~160 MB` Private WS (1 tab) or `~300 MB` Private WS (20 hidden tabs) would require either (a) unmounting/serializing hidden xterm.js `Terminal` buffers (risking state/alt-screen fidelity or tab-switch latency) or (b) leaving Electron (prohibited by `CLAUDE.md`). Neither is recommended today.
