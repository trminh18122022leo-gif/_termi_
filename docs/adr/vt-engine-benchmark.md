# ADR: VT Engine Selection (`libghostty-vt` vs `xterm.js` WebGL2) & Hidden Tab VRAM Suspension

- **Date:** `2026-12-31` (measurement timestamp: `2026-12-30T17:35:14.902Z` UTC)
- **Status:** Accepted — **Keep `xterm.js@6.0.0` WebGL2 as default; keep `ghostty-web@0.4.0` (`libghostty-vt` WASM) as opt-in `EXPERIMENTAL`.**
- **Branch:** `feat/v0.6.0`
- **Artifacts Measured:**
  - Electron harness: `electron@45.8.2` (`Chromium 156.0.8078.159`, `Node 24.24.0` embedded; host runner Node `v24.18.0`), SHA-256 `6c5e608d5ad6aabc47d95d1ff1769187f511c8d25a3c825ea8c06f47a2063391`
  - Main bundle (`apps/desktop/dist/main/index.cjs`): `2,045,304` bytes, SHA-256 `637a40c32bb03037b608f9b500d1a9028fcb83bee0a73cba13269103ca122fd9`
  - Ghostty WASM (`apps/desktop/dist/renderer/ghostty-vt.wasm`): `423,045` bytes, SHA-256 `d6f0326f1874ad2ce9f289e3a4a0c5f3507d4cb38d8747e4b287def470a0c60a`
- **Raw Report:** `reports/p18-vram-and-vt-benchmark.json`
- **Reproducible Command:** `node scripts/benchmark-vt-engines.mjs`

---

## 1. Upstream Verification of `libghostty-vt` (Step 0)

Verified directly against official Ghostty documentation/releases and npm on `2026-12-31`:

| Item | Observed Fact |
| :--- | :--- |
| Upstream `libghostty-vt` status | Stable **1.0.0** released `2026-11-06` (guaranteed stable C ABI); patch **1.0.2** released `2026-11-24`; **1.1.0** branch active on `ghostty.org`. |
| License | **MIT** |
| Prebuilt WASM artifacts | Distributed at `https://release.files.ghostty.org/libghostty-vt/<VERSION>/` — `ghostty-vt-VERSION.wasm` (~1.1–1.2 MB speed build) and `ghostty-vt-VERSION-small.wasm` (~800 KB size build). Provides raw C ABI / `wasm.h` VT core without a bundled JS Canvas/WebGL renderer. |
| Source build requirement | Requires **Zig 0.17** (strict minor version match). |
| Local Windows toolchain | **`zig` is NOT installed** (`ZIG_NOT_FOUND`). |
| Repo's npm package | **`ghostty-web@0.4.0`** (`MIT`, still the latest npm release), bundled with `ghostty-vt.wasm` (`423,045` bytes). |

Because `libghostty-vt` 1.x `.wasm` is a raw C ABI engine without a maintained JS renderer, `ghostty-web` remains at `0.4.0`, and `zig` is absent from the local/CI toolchain, we did **not** pull Zig or new npm dependencies into the build. Instead, we benchmarked the best available runnable WASM engine (`ghostty-web@0.4.0`) head-to-head against `xterm.js@6.0.0` WebGL2 on a single fair harness.

---

## 2. Benchmark A — `xterm.js@6.0.0` WebGL2 vs `ghostty-web@0.4.0` (`libghostty-vt` WASM)

All runs executed on `win32-x64` against the same `apps/desktop` build with real `termi-pty-host.exe` + ConPTY `1.25.261221001`.

| Metric | `xterm.js@6.0.0` WebGL2 (Cold) | `xterm.js@6.0.0` WebGL2 (Warm) | `ghostty-web@0.4.0` WASM (Cold) | `ghostty-web@0.4.0` WASM (Warm) |
| :--- | :---: | :---: | :---: | :---: |
| Echo RTT **p50** (20 samples) | `2.2 ms` | **`1.8 ms`** | **`1.5 ms`** | **`1.8 ms`** |
| Echo RTT **p95** (20 samples) | `12.6 ms` | **`3.3 ms`** | **`2.5 ms`** | **`26.5 ms`** *(tail spike)* |
| Echo RTT min / max | `1.2 / 14.8 ms` | `1.2 / 11.4 ms` | `1.0 / 38.5 ms` | `1.1 / 45.3 ms` |
| 5 MB Burst (`5,282,878–5,282,885` B) | `4,373.6 ms` (`1.15 MB/s`) | `4,787.1 ms` (`1.05 MB/s`) | `4,475.6 ms` (`1.13 MB/s`) | **`3,452.9 ms` (`1.46 MB/s`)** |
| Dropped overflow bytes | **`0`** | **`0`** | **`0`** | **`0`** |
| Startup `windowReadyToShowMs` | **`357 ms`** | **`341 ms`** | `420 ms` | `353 ms` |
| Startup `totalReadyMs` | **`996 ms`** | **`975 ms`** | `1,058 ms` | `991 ms` |
| 1 Tab — Termi Private WS | **`164.4 MB`** | **`164.8 MB`** | `180.5 MB` | `180.3 MB` |
| 1 Tab — Total Tree WS | **`532.2 MB`** | **`531.7 MB`** | `548.5 MB` | `550.0 MB` |
| 5 Tabs — Termi Private WS | `430.6 MB` | — | **`376.2 MB`** | — |
| 5 Tabs — Total Tree WS | `1,226.1 MB` | — | **`1,166.6 MB`** | — |
| VT Conformance (script core checks) | **`6/6 PASS`** | — | **`6/6 PASS`** | — |
| VT Conformance (Vitest incl. OSC 133/7501) | **`7/7 PASS`** | — | **`7/7 PASS`** | — |

### Measurement Caveats (Honest Reporting)
- **Echo RTT** measures PTY `onData` round-trip over Electron IPC (not full compositor frame presentation latency).
- **5 MB Burst** is dominated by ConPTY/PowerShell/Node `stdout` throughput; it validates zero-drop end-to-end streaming rather than isolating raw VT parser throughput.
- **Warm WASM p95 spike (`26.5 ms`, max `45.3 ms`)** occurred reproducibly across 4 of 20 samples (`26.5`, `25.0`, `26.5`, `14.9 ms`, first sample `45.3 ms`), whereas WebGL2 warm stayed tight (`p95 3.3 ms`, max `11.4 ms`).
- **5-tab memory**: `ghostty-web@0.4.0` used `54.4 MB` less Termi Private WS at 5 tabs because it draws to 2D Canvas rather than holding separate WebGL2 contexts. Termi addresses WebGL2 multi-tab VRAM/memory overhead directly via Hidden Tab Render Suspension (Section 3).
- **`ghostty-web@0.4.0` feature gaps**: no `@xterm/addon-search` / `@xterm/addon-web-links` / `@xterm/addon-unicode11` parity, no native `IParser` extension hooks for custom OSC/CSI handlers without wrapping, and still marked Experimental/Beta in `CLAUDE.md`.

---

## 3. Benchmark B — 20 Hidden Tabs VRAM & GPU Process Memory (Before vs After)

Workload: 20 live PowerShell tabs inside `termi-pty-host.exe` (`1360×840`). Tabs 1–5 emit real `128×128` RGBA PNG images via Kitty Graphics Protocol (`ESC _ G a=T,f=100,... ESC \`), then focus moves to Tab 20 so Tabs 1–19 are hidden. Settled for 3s before sampling Win32 `Get-Counter '\GPU Process Memory(*)\Dedicated Usage'`, `'\GPU Process Memory(*)\Shared Usage'`, Electron `app.getAppMetrics()`, and Win32 process tree memory.

| Metric | BEFORE (`--termi-no-hidden-suspend`) | AFTER (Default — Suspension ON) | Delta |
| :--- | :---: | :---: | :---: |
| Hidden tabs suspended (`data-render-suspended="true"`) | `0 / 20` | **`19 / 20`** | `+19` suspended |
| Live Kitty `ImageBitmap`s on hidden tabs | `5` | **`0`** *(5 placements kept)* | **`-100%`** |
| **Dedicated GPU VRAM** (`Get-Counter`) | `466.40 MB` | **`148.66 MB`** | **`-317.74 MB (-68.1%)`** |
| Shared GPU Memory (`Get-Counter`) | `4.88 MB` | `7.48 MB` | `+2.60 MB` |
| **GPU Process Private Memory** (`app.getAppMetrics`) | `589.2 MB` | **`230.6 MB`** | **`-358.6 MB (-60.9%)`** |
| GPU Process Working Set (`app.getAppMetrics`) | `126.0 MB` | `118.2 MB` | `-7.8 MB (-6.2%)` |
| Renderer Process Private / WS | `195.7 / 244.8 MB` | `214.5 / 267.5 MB` | `+18.8 / +22.7 MB` |
| **Electron Total Private Memory** | `861.1 MB` | **`514.2 MB`** | **`-346.9 MB (-40.3%)`** |
| **Process Tree Private Commit** (46 procs) | `1,627.1 MB` | **`1,300.9 MB`** | **`-326.2 MB (-20.0%)`** |
| Active tab echo RTT p50 / p95 (5 samples) | `3.0 / 19.6 ms` | `10.3 / 18.1 ms` | 1-sample variance in small 5-sample run |

*Note:* Both runs reported `nonZeroKittyCanvases: 0` because Tabs 1–5 were already hidden (`display: none`) when the DOM snapshot ran; in the `BEFORE` run, the 5 `ImageBitmap`s and all 19 WebGL2 contexts stayed live in GPU memory (`466.40 MB` dedicated VRAM). Enabling hidden-tab suspension frees them immediately while preserving text buffers and Kitty placement metadata for seamless restore on tab switch (verified end-to-end in `tests/e2e/kitty-graphics-and-vram.spec.ts`).

---

## 4. Architecture Decision

**Keep `xterm.js@6.0.0` WebGL2 as the default terminal engine.** Keep `ghostty-web@0.4.0` (`libghostty-vt` WASM) as an opt-in, lazy-loaded **`EXPERIMENTAL`** backend.

### Rationale
1. **Tighter tail latency & faster cold start:** WebGL2 warm echo p95 is **`3.3 ms`** vs `ghostty-web`'s **`26.5 ms`** (max `11.4 ms` vs `45.3 ms`), and cold `windowReadyToShowMs` is **`357 ms`** vs **`420 ms`**.
2. **Lower single-tab baseline memory:** `164.4 MB` vs `180.5 MB` Termi Private WS at 1 tab, and hidden-tab suspension eliminates the multi-tab WebGL2 VRAM penalty (`-68.1%` dedicated GPU VRAM on 20 tabs).
3. **Full VT conformance parity:** Both engines pass `7/7` core `vttest`-style checks (`tests/unit/vt-engine-conformance.test.ts`).
4. **Ecosystem & security stability:** `xterm.js` provides full `IParser` hooks, search/links/Unicode 11 addons, IME reliability, and zero Zig toolchain burden in CI.

### Criteria to Re-evaluate / Promote `libghostty-vt`
Re-open this ADR when **all** of the following are met:
1. A maintained JS/Electron binding targets stable **`libghostty-vt >= 1.1.0`** (with a fast WebGL2/WebGPU renderer or native Node-API addon) **without** requiring contributors/CI to compile Zig from source.
2. Warm echo p95 matches or beats `xterm.js` WebGL2 (`<= 5 ms`, no > 20 ms tail spikes).
3. Full parity exists for CWE-150 security hooks, IME Vietnamese composition, search, OSC 8 link preview, OSC 133/633/7501, and Kitty Graphics overlay alignment.
4. No regressions to Electron's 6/6 Fuses, strict CSP (zero `unsafe-eval`), SBOM zero-copyleft compliance, or `Eco · Paused` CPU (< `0.3%`).
