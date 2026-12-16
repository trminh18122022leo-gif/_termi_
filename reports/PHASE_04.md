# Termi — Phase 4 Verification Report (Synchronized with Final Windows GA Audit)

## 1. Overall Verdict
**VERIFIED FOR WINDOWS 11 x64 UNSIGNED RC (`v0.1.0`); `BLOCKED (USER CREDENTIALS)` FOR SIGNED GA / STORE**

All Windows 11 x64 Phase 4 engineering, security hardening, dependency remediation, performance optimization, localization, Appearance Studio, Fuse verification, and packaging gates **PASS** (`40/40` Vitest unit & security tests, `14/14` live Playwright Electron `42.11.18` E2E tests, `6/6` Electron Security Fuses `PASS`, direct fused `Termi.exe` live smoke `PASS`, **`0` production vulnerabilities** in `pnpm audit --prod`). macOS (`arm64`/`x64`) and Ubuntu (`24.04`) are classified as **`CONFIGURED (DEFERRED FROM v0.1.0 WINDOWS GA)`** and gated behind `workflow_dispatch` input `enable_unix_ci == true` in `.github/workflows/ci.yml`.

## 2. Synchronized Evidence Summary (Matches `reports/FINAL_AUDIT.md`)
- **Runtime & Security Stack:** `electron@42.11.18`, `zod@4.6.7`, `@electron/fuses@2.1.3`, `node-pty@1.1.0`, `vite@6.4.6`, `vitest@4.1.12`.
- **Supply Chain (`reports/audit-phase4.json`):** `pnpm audit --prod` = **`0` vulnerabilities**; full lockfile = `0` critical, `0` Electron advisories (`21` high + `7` moderate build-time-only `electron-builder` transitive advisories). CycloneDX 1.5 SBOM (`reports/sbom.cdx.json`) catalogs **463** resolved components.
- **Renderer Bundle & Performance (`reports/benchmarks.json`):**
  - Entry `index.js`: `948.3 kB` → **`80.4 kB`** (`24.6 kB` gzip) with lazy `SettingsModal`, `CommandPalette`, and Phase 3 views.
  - Default WebGL2 (warm): `1942 ms` ready, **`343.5 MB`** OS working set (app JS heap `29.7 MB`), **`14.9 ms`** median input echo, `0` dropped bytes on 423 KB burst, `activePtysAfter: 1` across 4 tab open/close cycles.
  - Lightweight DOM (`--termi-low-memory`): **`1639 ms`** ready, `366.0 MB` OS working set (app JS heap **`26.6 MB`**), **`14.4 ms`** median input echo.
  - IntelliSense (`reports/benchmarks-phase2.json`): Cached **`p50 0.8 / p95 1.1 ms`**, uncached **`p50 2.2 / p95 36.0 ms`**, idle CPU **`0.0%`**.
- **Synchronized Windows x64 RC Artifacts (`release/SHA256SUMS.txt`):**
  - `release/Termi-0.1.0-win-x64-setup-unsigned-rc.exe` (`120,260,015` bytes / `114.69 MiB`) — SHA-256: `b356539f94b1bb17d7c955204cad2d7776b5f1bea598b35970b882d7b648708c`
  - `release/Termi-0.1.0-win-x64-portable-unsigned-rc.exe` (`106,067,452` bytes / `101.15 MiB`) — SHA-256: `05d67d49d9ee4d04b9f5738230700a875d9a3cf2389201cbb215b98c72720d44`
  - `release/win-unpacked/Termi.exe` (6/6 Fuses `PASS`, direct fused live smoke `PASS`)
  - Microsoft Store MSIX assets (`apps/desktop/build-resources/appx/`: 5/5 PNGs) + `scripts/qa-windows-installer.ps1` (`PSParser` 0 errors, `-DryRun` `DRY_RUN_PASS`) + `scripts/termi-clean-sandbox.wsb`.
- **Full Details & Remaining User Actions:** See `reports/FINAL_AUDIT.md` and `docs/RELEASE_WINDOWS.md`.
