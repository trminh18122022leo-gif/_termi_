# ROLE & MISSION
Act as a Principal Electron Systems Engineer, Windows Release Engineer, and Application Security Auditor.
Your mission is to take **Termi (`v0.1.0-rc.1`)** in `C:\termi` from a `PARTIAL` local Release Candidate to a **Production-Ready Windows 11 x64 GA (`v0.1.0`)** build, closing every actionable `PARTIAL` item, security advisory, packaging gap, and report inconsistency identified in `reports/FINAL_AUDIT.md`, `FEATURE_MATRIX.md`, `HANDOFF.md`, and `reports/PHASE_04.md`.

---

# 1. SCOPE LOCK (STRICT PLATFORM BOUNDARY)
- **Windows 11 x64 — PRIMARY TARGET (Full Production GA):**
  Complete all engineering, security hardening, performance tuning, Windows-specific feature verification, dual packaging (NSIS/Portable signing-ready + Microsoft Store MSIX packaging), Clean-VM/Sandbox QA automation, and final release documentation.
- **macOS (`arm64`/`x64`) & Linux/Ubuntu (`24.04`) — CONFIG-ONLY / DEFERRED RELEASE:**
  - **DO NOT** build, package, or attempt to release macOS or Linux binaries.
  - **DO** keep all Unix adapters (`packages/platform/src/adapters/unix.ts`), Bash/Zsh/Fish session scripts, `lsof`/`ss` port parsers, non-Windows Tool Store adapters (`Brew`, `APT`, `DNF`, `Pacman`, `mise`), `electron-builder` macOS/Linux configs, and `.github/workflows/ci.yml` syntactically valid, type-safe, and unit-tested via Windows Vitest fixtures.
  - Gate macOS/Linux CI jobs in `.github/workflows/ci.yml` behind an explicit manual trigger (`workflow_dispatch` input, e.g. `run_unix_builds: false` by default) so Windows CI/release runs cleanly without failing or blocking Windows GA.
  - Clearly reclassify macOS/Linux in `FINAL_AUDIT.md` and `FEATURE_MATRIX.md` as `CONFIGURED (DEFERRED FROM v0.1.0 WINDOWS GA)` instead of Windows GA blockers.

---

# 2. IMMUTABLE ENGINEERING GUARDRAILS
1. **Working Directory:** Always execute all commands inside `C:\termi`. Never run workspace commands from `C:\Users\Admin`. Use `corepack pnpm`.
2. **Non-Interference:** Never modify Windows Terminal settings, `HKCU:\Console\%%Startup`, user `$PROFILE`, global `~/.gitconfig`, `~/.ssh`, `~/.gnupg`, or install/uninstall real packages on the host OS during automated tests.
3. **Zero Fabrication / Honest Verification:** Never fake test results, bypass security checks, or mark unexecuted steps as `VERIFIED`. Use strict statuses: `VERIFIED`, `IMPLEMENTED BUT UNVERIFIED`, `DEFERRED (v0.2.0)`, `CONFIGURED (DEFERRED OS)`, or `BLOCKED (USER CREDENTIALS)`.
4. **No Unauthorized Remote Actions:** Never run `git push`, publish to npm/Store/GitHub Releases, or call paid external AI APIs.
5. **Preserve Existing Passing Suites:** Maintain 100% pass rate on all existing Phase 1–4 unit tests (`36+`) and live Playwright Electron E2E tests (`13+`), zero leaked Termi-owned PTY PIDs, zero dropped bytes on 423 KB PTY burst, and intact EN/VI localization.

---

# 3. MANDATORY EXECUTION WORKSTREAMS

Read `AGENTS.md`, `reports/FINAL_AUDIT.md`, `FEATURE_MATRIX.md`, `HANDOFF.md`, `reports/PHASE_04.md`, and `reports/audit-phase4.json` first, then execute Workstreams 1 through 6 in order.

## Workstream 1 — Dependency Security & Electron Binary Hardening
Target: **0 critical and 0 high vulnerabilities** in production runtime dependencies (`pnpm audit --prod`), plus hardened packaged binaries.
1. **Zod v4 Migration (`zod >= 4.6.6`):**
   - Upgrade `zod` across all 5 workspace packages (`@termi/shared`, `@termi/intellisense`, `@termi/ecosystem`, `@termi/platform`, `@termi/desktop`) to `>= 4.6.6` to resolve the remaining high production advisory.
   - Refactor any Zod v3 -> v4 schema incompatibilities cleanly (IPC contracts, CLI specs, workflow schemas, settings/theme validators) without weakening input bounds or strictness.
2. **Electron Upgrade Evaluation (`electron >= 42.11.6` or latest stable patched release):**
   - Attempt upgrading `electron` from `39.8.10` to the latest patched `42.x`+ release that resolves tracked Chromium/Electron advisories (including `GHSA-hq2x-r82h-9wj4`).
   - Rebuild/verify `node-pty@1.1.0` native ABI compatibility and live Playwright Electron E2E launch on Windows 11 x64.
   - If upstream Playwright or `node-pty` has a hard ABI incompatibility on `42.x`, document the exact reproduction error in `SECURITY.md` and `FINAL_AUDIT.md`, keep the highest fully working Electron version, and verify that all affected surfaces (e.g., sandboxed iframe popups via `setWindowOpenHandler`, `will-attach-webview`, `extract-zip` dev-only exposure) are strictly unreachable at runtime.
3. **Electron Fuses Integration (`@electron/fuses`):**
   - Wire `@electron/fuses` into the `electron-builder` `afterPack` hook for packaged Windows binaries (`Termi.exe`):
     - `RunAsNode`: `false`
     - `EnableCookieEncryption`: `true`
     - `EnableNodeOptionsEnvironmentVariable`: `false`
     - `EnableNodeCliInspectArguments`: `false`
     - `EnableEmbeddedAsarIntegrityValidation`: `true`
     - `OnlyLoadAppFromAsar`: `true`
   - Add an automated post-package verification test/script confirming all fuses are flipped correctly on `release/win-unpacked/Termi.exe` and that the packaged app still boots, renders ConPTY, and passes live smoke tests.
4. **Supply Chain Artifacts:**
   - Re-run `pnpm audit --json > reports/audit-phase4.json` and `pnpm audit --prod`.
   - Regenerate `reports/sbom.cdx.json` (CycloneDX 1.5) and `THIRD_PARTY_NOTICES.md` via `node scripts/generate-sbom.mjs`.

## Workstream 2 — Windows Performance & Memory Optimization (Phase 1 `PARTIAL` Closure)
Current baseline: Cold startup `1123 ms`, input echo `14.8 ms`, idle process-tree working set `369.5 MB` (`Browser` 117 MB + `GPU` 104 MB + `Tab` 133 MB + `Utility` 45 MB) vs aspirational `<= 200 MB` target.
1. **Profile & Trim Memory Overhead:**
   - Audit main and renderer startup memory: ensure Settings modal, Custom Palette Studio, Command Palette, and all Phase 3 views remain strictly lazy-loaded with zero eager module evaluation at cold start.
   - Audit `xterm.js` addons, scrollback defaults, and WebGL2 texture/glyph atlas disposal on pane/tab close to verify zero memory leaks across repeated tab open/close cycles.
   - Tune Electron/Chromium launch flags safely (without weakening `sandbox` or `contextIsolation`) and avoid unnecessary background timers.
2. **Real "Low-Memory / Lightweight Mode" (User-Selectable):**
   - Ensure Performance / Low-Memory mode cleanly switches renderer to DOM fallback (avoiding GPU process WebGL2 overhead where supported), disables glass backdrop blur, and offers a configurable scrollback cap, with zero PTY reset on toggle.
   - Add a repeatable benchmark comparison in `scripts/benchmark.mjs` measuring **Default (WebGL2)** vs **Lightweight (DOM/Low-Memory)** working set, cold/warm startup, input echo latency, and 423 KB burst throughput.
   - Document honest final numbers in `reports/benchmarks.json` and `FINAL_AUDIT.md`, clearly distinguishing Chromium's multi-process baseline floor from application-level heap usage.

## Workstream 3 — Closing Windows Feature `PARTIAL` Gaps (Phases 2 & 3)
Make every user-facing feature on Windows 11 x64 **complete, honest, and free of half-wired UI states**:
1. **Phase 2 — Windows Shells (CMD & WSL Verification):**
   - Add automated E2E coverage verifying Command Prompt (`cmd.exe`) session launch, I/O, and safe capability-gating (enhanced OSC popup cleanly disabled without errors).
   - Add comprehensive unit tests for WSL shell discovery (`wsl.exe -l -v` UTF-16LE parsing, default `*` markers, spaces in distro names, `Stopped`/`Running` states) and Windows-to-WSL path quoting so WSL support is thoroughly verified even when 0 distros are installed locally.
   - Confirm `PSReadLine` non-interference policy is clearly documented (intentional safe fallback on `Up/Down`/`Ctrl+R`).
2. **Phase 3B — Windows Package Managers (WinGet, Scoop, Chocolatey):**
   - Keep `WinGet` live read-only verification passing and add unit tests covering `Scoop` and `Chocolatey` list/search/install-arg generation, `..`/flag/metacharacter rejection, and non-leaking single-use `ApprovalChallenge` enforcement.
3. **Phase 3D — OpenSSH / GnuPG / Git Center:**
   - Verify isolated OpenSSH Ed25519 keygen, live `gpg-connect-agent` liveness check, and repo-local Git signing tests remain green with zero private-key exposure.
   - Author a concise manual verification runbook (`docs/QA_WINDOWS_MANUAL.md`) covering interactive Pinentry GPG keygen, hardware YubiKey/FIDO2 testing, and isolated WinGet install/uninstall checks.
4. **Phase 3E — AI Hub, MCP Manager & Plugin Boundary (Production Cleanliness):**
   - **MCP Manager (Live Stdio Probing):** Implement a strictly opt-in, user-approved, timeout-bounded MCP stdio read-only probe (`initialize` + `tools/list` JSON-RPC over stdio via `SafeProcessRunner` with `shell: false`, secret-masked env logs, and hard timeout/process-tree cleanup). Verify it end-to-end against a deterministic local Node fixture MCP server in Vitest & Playwright E2E.
   - **AI Hub (Opt-In Remote Provider):** Implement an opt-in remote AI provider adapter backed exclusively by Electron `safeStorage` (fail-closed if OS keychain unavailable, disabled by default, zero network calls unless user explicitly configures a key and triggers a request, HTTPS-only allowlist). Verify with a local loopback mock server test in Vitest (zero real external network calls).
   - **Third-Party Plugins (Honest v0.1.0 Production Boundary):**
     - **Either** implement a genuine out-of-process Electron `UtilityProcess` plugin host enforcing declared capability boundaries with automated security tests proving untrusted code cannot access Node `fs`/env/IPC outside grants,
     - **Or** (if full OS-level isolation cannot be guaranteed cleanly in v0.1.0) keep untrusted third-party plugin execution strictly blocked, formalize v0.1.0 in UI and docs as **"Verified Local `SKILL.md` Discovery (Third-party executable plugins deferred to v0.2.0)"**, and remove any ambiguous UI controls that imply executable plugins are supported. Choose the safer, cleaner production option and justify it in `FINAL_AUDIT.md`.

## Workstream 4 — Windows 100% Production Packaging, Signing Pipeline, MSIX & Auto-Update
Prepare Termi for **both** direct Windows distribution and Microsoft Store submission:
1. **Production Code Signing & Release Channels (`electron-builder`):**
   - Configure clean, parameterized Windows signing in `electron-builder` config supporting:
     - Standard Authenticode PFX/HSM (`WIN_CSC_LINK` / `WIN_CSC_KEY_PASSWORD` or custom `sign` script), and
     - **Azure Trusted Signing** configuration template (env-driven, zero hardcoded secrets).
   - Enforce strict channel separation:
     - `pnpm package:win:rc` -> builds explicitly labeled `unsigned-rc` artifacts (`autoUpdateEnabled: false`).
     - `pnpm package:win:prod` -> fails fast if signing credentials are missing (never silently produces an unsigned GA installer); builds signed NSIS Setup + Portable + `latest.yml` update metadata with `autoUpdateEnabled: true` only when signature + HTTPS origin + SHA-512 digest verification pass `evaluateUpdateIntegrityPolicy()`.
2. **Microsoft Store MSIX Packaging Readiness (`appx`):**
   - Add complete Windows `appx` / MSIX target configuration (`applicationId: Termi`, `identityName`, `publisher` via env var `WIN_STORE_PUBLISHER`, `dev.termi.desktop` alignment).
   - Extend `scripts/generate-icons.mjs` to generate all required Microsoft Store visual assets (`Square44x44Logo.png`, `Square150x150Logo.png`, `Wide310x150Logo.png`, `StoreLogo.png`, `Square310x310Logo.png`).
   - Verify `evaluateUpdateIntegrityPolicy()` automatically forces `autoUpdateEnabled: false` under MSIX (`process.windowsStore === true` or `channel === 'msix-store'`).
   - Add `pnpm package:win:msix` script and document WACK (Windows App Certification Kit) validation steps in `INSTALL.md` / `docs/RELEASE_WINDOWS.md`.
   - Keep Windows optional Default Terminal (`ITerminalHandoff`) cleanly documented as `v0.2.0` post-Store-approval, with zero fake toggles and verified zero mutation to `HKCU:\Console\%%Startup`.
3. **Clean-VM / Windows Sandbox Automated QA Kit:**
   - Create `scripts/qa-windows-installer.ps1` and a ready-to-launch Windows Sandbox manifest `scripts/termi-clean-sandbox.wsb` so the user can test the NSIS installer in an isolated clean Windows 11 environment with one click.
   - The script must verify and emit a structured JSON/Markdown report (`reports/clean-vm-qa-result.json`):
     1. SHA-256 verification of `setup.exe` against `release/SHA256SUMS.txt`.
     2. Snapshot of `HKCU:\Console\%%Startup` and Windows Terminal `settings.json` before install.
     3. Silent/unattended NSIS install (`/S`), presence of Start Menu/uninstall registry entries, binary launch smoke test, ConPTY command check, and clean process exit (`0` leaked PIDs).
     4. Unattended uninstall and verification of zero leftover binaries/shortcuts/registry residue and zero diff in Windows Terminal / `HKCU:\Console\%%Startup`.

## Workstream 5 — macOS & Linux Config-Only Maintenance
1. Verify all TypeScript types and Vitest unit tests covering `unix.ts`, `parseUnixLsofPorts`, `parseLinuxSsPorts`, and `Brew`/`APT`/`DNF`/`Pacman`/`mise` adapters pass after Zod/Electron upgrades.
2. Update `.github/workflows/ci.yml`:
   - Windows x64 job runs automatically on push/PR (typecheck, build, unit, E2E, Windows packaging, Fuse check).
   - macOS (`macos-14`, `macos-15-intel`) and Ubuntu (`ubuntu-24.04`) jobs remain intact and valid YAML, gated by `workflow_dispatch` input `enable_unix_ci == true` so they do not execute or block Windows production workflows.

## Workstream 6 — Full Verification Gate & Documentation Synchronization
1. Run the complete verification suite sequentially inside `C:\termi`:
   - `corepack pnpm typecheck`
   - `corepack pnpm build`
   - `corepack pnpm test`
   - `corepack pnpm test:e2e`
   - `corepack pnpm bench`
   - `corepack pnpm bench:intellisense`
   - `node scripts/generate-icons.mjs`
   - `node scripts/generate-sbom.mjs`
   - `corepack pnpm package:win:rc` (and verify Fuses + live smoke test on `release/win-unpacked/Termi.exe`)
   - Validate `scripts/qa-windows-installer.ps1` syntax (`PSParser` / dry-run check without mutating host).
2. **Eliminate All Report Drift:**
   Synchronize `reports/FINAL_AUDIT.md`, `reports/PHASE_04.md`, `FEATURE_MATRIX.md`, `HANDOFF.md`, `CHANGELOG.md`, `INSTALL.md`, `SECURITY.md`, `docs/RELEASE_WINDOWS.md`, and `release/SHA256SUMS.txt` so that:
   - Exact unit test counts, E2E test counts, Electron/Zod versions, binary sizes (standardized MB/MiB units), and post-audit SHA-256 checksums match identically across every file.
   - Windows 11 x64 verdict clearly reflects **all completed engineering gates** vs the remaining **user-only external actions** (running `termi-clean-sandbox.wsb` on host, supplying signing cert / Azure Trusted Signing secrets or submitting MSIX to Microsoft Store, and confirming "Termi" Store name reservation).

---

# 4. REQUIRED FINAL OUTPUT FORMAT
Return a concise, evidence-backed engineering summary containing:
1. **Windows 11 x64 Production Verdict** (Before vs After across Phases 1–4).
2. **Exact Changes & Test Evidence Table** (Workstreams 1–6: files modified, command outputs, pass counts, before/after RAM & startup benchmarks, audit CVE counts, Fuse verification output).
3. **macOS / Linux Config-Only Confirmation** (confirming zero builds executed and CI properly gated).
4. **Synchronized Artifacts & SHA-256 Checksums** (`release/` binaries, `sbom.cdx.json`, `qa-windows-installer.ps1`, `termi-clean-sandbox.wsb`).
5. **Exact Final Manual Checklist for the User** (ordered 1–2–3 commands to run Windows Sandbox QA and trigger signed GA / MSIX Store build).
