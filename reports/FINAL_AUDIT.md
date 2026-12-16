# Termi — Final Independent Engineering Audit & Release Acceptance Report

## A. Final Verdict
**PARTIALLY VERIFIED — RELEASE BLOCKERS REMAIN**

Termi `v0.1.0-rc.1` is **verified on Windows 11 x64 as an unsigned local release candidate** (`36/36` Vitest unit & security tests `PASS`, `13/13` live Electron `39.8.10` Playwright E2E tests `PASS`, packaged `release/win-unpacked/Termi.exe` smoke test `PASS`, `0` critical dependency CVEs, zero modification to Windows Terminal or `HKCU:\Console\%%Startup`). It is **not yet GA-ready** because macOS and Ubuntu runtime/packaging verification (`NOT RUN`), production code signing & notarization (`BLOCKED` on credentials), and clean-VM NSIS install/uninstall QA remain open.

### Phase-by-Phase Partial Status Summary (Phases 1–4)
Every phase report (`PHASE_01.md`–`PHASE_04.md`) accurately carries a **`PARTIAL`** verdict on this Windows-only development host:
- **Phase 1 (`PARTIAL`):** Windows 11 x64 terminal core, ConPTY, WebGL2/DOM fallback, splits, Graphite Glass UI, Themer engine, and Electron hardening `VERIFIED`. Partial due to macOS/Ubuntu CI/adapters `NOT RUN` and idle RAM (`369.5 MB`) exceeding the aspirational `<= 200 MB` target.
- **Phase 2 (`PARTIAL`):** Windows PowerShell 7/5.1 & local zero-network IntelliSense (8 providers, popup, ghost text, docs, `OSC 133/633` input ownership, REPL/secret suppression, `p50 0.30 ms` cached IPC) `VERIFIED`. Partial due to macOS/Linux Bash/Zsh/Fish live testing and WSL distro testing `NOT RUN` (0 WSL distros locally).
- **Phase 3 (`PARTIAL`):** Shared `ExecutionPolicyEngine`, `SafeProcessRunner`, Milestones 3A–3E on Windows 11 (`WinGet`, 12/21 local runtimes, Project DNA, DAG Workflows, isolated SSH/GPG/Git signing, `Claude Code`, MCP secret masking, untrusted plugin blocking) `VERIFIED`. Partial due to non-Windows package managers (Brew/APT/DNF/Pacman/Scoop/Choco/mise) `NOT RUN`, interactive Pinentry GPG keygen `NOT RUN`, live MCP stdio probing deferred, and third-party plugin `UtilityProcess` sandboxing intentionally deferred (untrusted plugins blocked).
- **Phase 4 (`PARTIAL`):** EN/VI localization, Custom Palette Studio, Vite code splitting, Electron `39.8.10` permission/update-integrity hardening, SBOM/notices, and unsigned Windows x64 RC packages `VERIFIED`. Partial due to macOS/Ubuntu CI `NOT RUN`, unsigned binaries (no Authenticode/Developer ID/MSIX Store approval), and `1` mitigated prod advisory (`zod <4.6.6`).

---

## B. Completed and Verified (Actual Evidence — Windows 11 Pro 10.0.22631 x64)
- **Terminal Core:** Real ConPTY sessions (`node-pty@1.1.0`), 4 local shell profiles discovered, UTF-8/Unicode 11/Vietnamese/IME fidelity, DECSET/DECRST `1049h/l` alternate screen, 4 simultaneous PTYs, recursive splits, WebGL2 + tested DOM fallback, `0` dropped bytes on 423 KB burst, clean owned-PID cleanup.
- **IntelliSense Engine:** 8 local zero-network providers, fuzzy scorer, LRU cache, cancellation, stale-result rejection, cursor-anchored popup, ghost text, `Tab` insert without execution, verified suppression in `node -i` REPL, secret prompts, and `OFF` mode.
- **Productivity Ecosystem:** Command Intelligence (offline docs, inspector, translator w/ caveats, Error Doctor, insert-only), Tool Store (`WinGet`), 21 runtime probes (`12/21` verified live), static Project DNA, Workspace File/Port/Process inspectors, DAG Automation Studio (approval gate, failure skip, abort cancellation, Command Recorder), native OpenSSH/GnuPG/Git Center (isolated fixtures, zero private-key exposure), AI Hub (`Claude Code` launch, prompt library, offline drafter), MCP read-only config discovery with secret masking, and strict blocking of untrusted third-party plugins.
- **UI/UX, Localization & Release Artifacts:** Cohesive Graphite Glass + 7 built-in themes + Custom Palette Studio (WCAG contrast badge) + read-only Windows Terminal scheme copy + full EN/VI Settings & chrome localization + responsive `1024×680`/`1440×900` layouts + packaged `Termi.exe` smoke `PASS` (`channel: unsigned-rc`, `autoUpdateEnabled: false`).

---

## C. Defects Discovered and Fixed During Independent Audit

| Issue | Root Cause | Severity | Fix Implemented | Verification Evidence |
| :--- | :--- | :--- | :--- | :--- |
| **1. Workspace Symlink Traversal & Narrow Secret-File Blocklist** | `resolveContainedPath()` in `workspace-inspector.ts` checked lexical `path.resolve` only (not `fs.realpath`) and omitted `.npmrc`, `.netrc`, `credentials.json`, `id_ecdsa*`, `.ppk`, `.kdbx`. | **High** | Replaced with async `resolveContainedRealPath()` validating `fs.realpath` containment + expanded secret-file blocklist. | `tests/unit/security-hardening-phase4.test.ts` (36/36 `PASS`). |
| **2. Unparsed macOS `lsof` & Linux `ss` Port Output** | `listListeningPorts()` ran `lsof`/`ss` on Unix and discarded stdout, returning `ports: []`. | **Medium** | Implemented and exported `parseUnixLsofPorts()` and `parseLinuxSsPorts()` and wired both into `listListeningPorts()`. | Unit regression tests for macOS `lsof` & Linux `ss` tables (`PASS`). |
| **3. Leaked Unused Approval Challenges & Missing `..` / `apt` / `mise` Handling in `ToolStoreService`** | `executeApprovedPackageOperation()` re-invoked `createPackageOperationApproval()`, minting a spurious challenge; `VALID_PACKAGE_ID_RE` allowed `..`; `apt`/`mise` list paths were unimplemented. | **Medium** | Extracted pure `buildPackageOperationArgs()`, forbade `..` in package IDs, added fail-fast validation, and implemented `apt` (`dpkg-query`) & `mise` (`ls --current`) list adapters. | `security-hardening-phase4.test.ts` + `ecosystem-phase3.test.ts` (`PASS`). |
| **4. Loose SSH Key-Name Validation (`..` / Leading `-`)** | `SAFE_KEY_NAME_RE` matched `..` and `-flag`, and `executeApprovedKeygen()` skipped key-name validation. | **Medium** | Tightened regex to `/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/`, forbade `..`, and enforced validation in both preview and execute paths. | `security-hardening-phase4.test.ts` (`PASS`). |
| **5. Broad Production `file://` IPC Origin Check** | `handlers.ts` & `ecosystem-handlers.ts` allowed any `file://` frame instead of the exact `dist/renderer/` directory `file:///` URL. | **Medium** | Passed `rendererHtmlPath` into both IPC registrars and enforced `pathToFileURL(path.dirname(rendererHtmlPath)).href` prefix. | Packaged `Termi.exe` live smoke test + 13/13 E2E (`PASS`). |
| **6. Incomplete Vietnamese Localization in Settings Modal** | 16 labels/descriptions in `SettingsModal.tsx` remained hardcoded English despite `t.settings.*` keys existing in `messages.ts`. | **Medium** | Bound all remaining Appearance, Terminal, Security, and Diagnostics headings/rows to `t.settings.*`. | Refreshed screenshot `16-phase4-vietnamese-studio.png` + E2E (`PASS`). |
| **7. Git Signing Flag-Injection Guard & GPG Agent Ping Accuracy** | `git-center.ts` allowed leading `-` in `signingKey` without `--` separator; `gpg-manager.ts` checked `gpgconf --list-components` instead of pinging live `gpg-agent`. | **Low** | Rejected leading `-` + added `--` in `git config --local --`; added `gpg-connect-agent --no-autostart GETINFO version /bye` check. | `security-hardening-phase4.test.ts` + `ecosystem-phase3.test.ts` (`PASS`). |
| **8. Stale `"disabled in Phase 1"` Policy Copy** | `packages/platform/src/adapters/windows.ts` still displayed Phase 1 text in Settings → Shell & Security. | **Low** | Updated statement to `"intentionally disabled in this release candidate"`. | Refreshed screenshot `18-phase4-security-update-integrity.png` + packaged `Termi.exe` smoke (`PASS`). |

---

## D. Remaining Incomplete Work

| Requirement | Current State | Reason Incomplete | Severity | Proposed Solution | Required Prerequisite | Release Impact |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **macOS & Ubuntu Runtime / E2E / Packaging Verification** | `IMPLEMENTED BUT UNVERIFIED` | Local host is Windows 11 x64; remote push not authorized. | **High** | Execute `.github/workflows/ci.yml` on `macos-14`, `macos-15-intel`, `ubuntu-24.04`. | Authorized GitHub repo + CI runners | Blocks macOS/Linux GA |
| **Authenticode / Developer ID Signing, Notarization & MSIX Store Submission** | `BLOCKED` | No production signing certs or Store Publisher account configured. | **High** | Configure CI signing secrets, Apple `notarytool`, and WACK MSIX build. | Explicit user approval & certs | Blocks public GA (unsigned RC ready) |
| **Clean-VM Windows NSIS Install / Uninstall Verification** | `IMPLEMENTED BUT UNVERIFIED` | Avoided mutating local dev machine Start Menu/Apps during automated audit. | **Medium** | Install/launch/uninstall `setup-unsigned-rc.exe` in clean Windows 11 VM. | Isolated Windows VM | Recommended before public RC share |
| **Idle Memory `<= 200 MB` Target** | `PARTIAL` (`369.5 MB`) | Electron 39 multi-process Chromium/GPU/V8 baseline. | **Medium** | Profile renderer/GPU heap & offer optional lightweight DOM-only launch flag. | Engineering tuning | Non-blocking tradeoff |
| **Zod v4 (`>=4.6.6`) & Electron `42+` Upgrade + Fuses** | `PARTIAL` | Major-version migration deferred to avoid breaking schema/Playwright ABI late in RC. | **Medium** | Migrate Zod v3 → v4.6.6+, test Electron 42+ on all 3 OSes, enable Electron Fuses. | Cross-OS CI | Recommended before GA |
| **Out-of-Process Plugin Sandbox, Opt-In Remote AI & Live MCP Probing** | `NOT IMPLEMENTED` (safely disabled) | Manifests alone are not a sandbox; untrusted plugins intentionally blocked. | **Medium** | Build Electron `UtilityProcess` plugin host & `safeStorage`-backed AI/MCP client in `v0.2.0`. | Dedicated security review | Non-blocking (safely disabled) |
| **Windows Optional Default-Terminal (`ITerminalHandoff`)** | `UNSUPPORTED` / Deferred | Requires packaged MSIX identity + COM server + user Windows Settings choice. | **Low** | Implement only alongside verified MSIX Store build. | MSIX Publisher identity | Non-blocking (policy compliant) |

---

## E. Security Status
- **Enforced & Verified:** `contextIsolation=true`, `sandbox=true`, `nodeIntegration=false`, strict CSP + `nosniff`, session permission lockdown, exact `pathToFileURL` IPC origin validation, Zod IPC schemas, non-bypassable SHA-256 `ApprovalChallenge`, symlink-safe workspace containment, expanded secret-file & MCP env masking, zero SSH/GPG private-key exposure, `safeStorage` fail-closed credential protection, `autoUpdateEnabled: false` on unsigned/Store/pkg-manager channels, and `HKCU:\Console\%%Startup` untouched.
- **Residual Risks:** `0` critical advisories (`81` → `43` total; `1` mitigated prod advisory in `zod <4.6.6`, plus dev-only `electron-builder` and Electron `<42.11.6` advisories tracked in `reports/audit-phase4.json`); unsigned Windows binaries trigger SmartScreen; arbitrary user-authored workflow shell scripts cannot be statically proven safe (explicitly warned prior to approval).

---

## F. Performance Summary (Actual Measured — Windows 11 x64)
- **Cold Startup (`totalReadyMs`):** `1647 ms` (P3) → **`1123 ms`** (P4 RC, `-31.8%`; `windowReadyToShow`: `489 ms` → **`374 ms`**).
- **Warm Startup:** `1606 ms` → **`1257 ms`**.
- **Renderer Entry Bundle (`index.js`):** `948.3 kB` → **`115.7 kB`** (`31.7 kB` gzip) via Vite `manualChunks`.
- **Input Echo Latency:** **`14.8 ms`** median (cold) / `15.5 ms` (warm) — meets `~16 ms` target.
- **PTY 423 KB Burst Throughput:** `0.46 MB/s` → **`0.81–0.99 MB/s`** (`0` dropped bytes).
- **IntelliSense IPC:** Cached **`p50 0.30 / p95 0.50 ms`** (target `<= 10 ms`); uncached **`p50 1.00 / p95 23.00 ms`** (target `<= 50 ms`); idle CPU **`0.0%`**.
- **Process-Tree Working Set RAM:** `361.7 MB` (P1) → **`369.5 MB`** (P4 RC — Electron 39 multi-process baseline; `PARTIAL` vs `200 MB` target).

---

## G. Platform and Release Matrix (`v0.1.0-rc.1`)

| Platform | Arch | Build | Unit / E2E / Packaged Smoke | Installer / Package | Signing / Notarization | Distribution / Store |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Windows 11** | `x64` | `VERIFIED` | `VERIFIED` (`36` unit / `13` E2E / `Termi.exe` smoke `PASS`) | `VERIFIED` build (`setup-unsigned-rc.exe` 104.8 MB, `portable-unsigned-rc.exe` 93.8 MB); clean-VM install `NOT RUN` | `BLOCKED` (Unsigned RC; SHA-256 verified) | `NOT IMPLEMENTED` (MSIX deferred) |
| **macOS** | `arm64`, `x64` | `NOT RUN` | `NOT RUN` | Configured (`.dmg`/`.zip`, Hardened Runtime plist) | `BLOCKED` (No Apple Developer ID) | `NOT RUN` |
| **Ubuntu 24.04** | `x64` | `NOT RUN` | `NOT RUN` | Configured (`AppImage`/`.deb`/`.rpm` + `.desktop`) | `NOT RUN` | `NOT RUN` (Flatpak deferred) |

### Verified Post-Audit Windows RC Artifacts (`release/SHA256SUMS.txt`)
- `release/Termi-0.1.0-win-x64-setup-unsigned-rc.exe` — SHA-256: `e0300e23cf9796db9e56545b22652f14abef95a4eccbc997d87259691ae10ad0`
- `release/Termi-0.1.0-win-x64-portable-unsigned-rc.exe` — SHA-256: `2bcb8d1143001e54875281f27b1e5e72412cd31eec3527474a916602e4b85a7d`
- `release/win-unpacked/Termi.exe` (packaged smoke `PASS`)
- `reports/sbom.cdx.json` (CycloneDX 1.5, 454 components) & `THIRD_PARTY_NOTICES.md`

---

## H. Final User Actions (Items Requiring Explicit User Involvement)
1. **Authorize Remote Push & Cross-Platform CI:** Push `C:\termi` to your GitHub repository and run `.github/workflows/ci.yml` to execute macOS (`arm64`/`x64`) and Ubuntu `24.04` builds, GUI smoke tests, and packaging.
2. **Test Installer in a Clean Windows VM:** Run `release/Termi-0.1.0-win-x64-setup-unsigned-rc.exe` in a clean VM to verify install, launch, and uninstall before sharing externally.
3. **Provision Signing Credentials & Store Registration (If Targeting Public GA):** Supply Authenticode and Apple Developer ID certificates (and Microsoft Store Publisher ID if shipping MSIX), plus confirm public trademark/name clearance for "Termi" (`dev.termi.desktop`).
