# HANDOFF.md — Termi Windows 11 x64 GA Readiness (`v0.1.0`) Handoff

## 1. Exact Build, Test & Launch Commands (Run Inside `C:\termi`)
Always `cd C:\termi` first (never run workspace commands from `C:\Users\Admin`):

```powershell
cd C:\termi

# 1. Install locked workspace dependencies
corepack pnpm install

# 2. Verify zero production vulnerabilities
corepack pnpm audit --prod --audit-level=high

# 3. Build all 5 workspace packages & code-split renderer
corepack pnpm build

# 4. Typecheck all 5 workspace packages
corepack pnpm typecheck

# 5. Run all Vitest unit & security tests (40 tests across 7 suites)
corepack pnpm test

# 6. Run all live Electron 42.11.18 Playwright E2E tests (14 tests across 4 suites)
corepack pnpm test:e2e

# 7. Run comparative benchmarks (Default WebGL2 vs Lightweight DOM + IntelliSense)
corepack pnpm bench
corepack pnpm bench:intellisense

# 8. Regenerate desktop icons, 5 Microsoft Store MSIX assets, CycloneDX SBOM & notices
node scripts/generate-icons.mjs
node scripts/generate-sbom.mjs

# 9. Build unsigned Windows x64 RC packages (with all 6 Electron Security Fuses) & verify fuses
corepack pnpm package:win:rc
corepack pnpm verify:fuses

# 10. Launch Termi (source build, packaged binary, or Low-Memory DOM mode)
corepack pnpm --filter @termi/desktop start
.\release\win-unpacked\Termi.exe
.\release\win-unpacked\Termi.exe --termi-low-memory
```

## 2. Synchronized Windows x64 RC Artifacts (`release/`)
- **Per-User NSIS Installer:** `release/Termi-0.1.0-win-x64-setup-unsigned-rc.exe` (`120,260,015` bytes / `114.69 MiB`)
  - SHA-256: `b356539f94b1bb17d7c955204cad2d7776b5f1bea598b35970b882d7b648708c`
- **Portable Executable:** `release/Termi-0.1.0-win-x64-portable-unsigned-rc.exe` (`106,067,452` bytes / `101.15 MiB`)
  - SHA-256: `05d67d49d9ee4d04b9f5738230700a875d9a3cf2389201cbb215b98c72720d44`
- **Unpacked Packaged App:** `release/win-unpacked/Termi.exe` (`electron@42.11.18`, 6/6 Fuses `PASS`, direct fused live smoke `PASS`)
- **Checksums & Compliance:** `release/SHA256SUMS.txt`, `reports/sbom.cdx.json` (463 components), `THIRD_PARTY_NOTICES.md`, `PRIVACY.md`, `SECURITY.md`, `INSTALL.md`, `CHANGELOG.md`, `docs/RELEASE_WINDOWS.md`, `docs/QA_WINDOWS_MANUAL.md`, `reports/FINAL_AUDIT.md`.
- **Clean-VM / Windows Sandbox QA Kit:** `scripts/qa-windows-installer.ps1` (`PSParser` 0 errors, `-DryRun` `DRY_RUN_PASS`) & `scripts/termi-clean-sandbox.wsb`.

## 3. Scope Classification (v0.1.0 Windows GA)
- **Windows 11 x64:** All engineering, security (`0` prod CVEs, 6/6 Fuses), test (`40` unit / `14` E2E), and packaging gates `VERIFIED`.
- **macOS & Ubuntu:** `CONFIGURED (DEFERRED FROM v0.1.0 WINDOWS GA)` — Unix adapters remain type-safe and unit-tested; `.github/workflows/ci.yml` gates Unix jobs behind `workflow_dispatch` input `enable_unix_ci == true` (`default: false`).
- **Deferred to `v0.2.0`:** Third-party executable plugin `UtilityProcess` sandbox (v0.1.0 ships Verified Local `SKILL.md` Discovery) and Windows optional Default Terminal (`ITerminalHandoff`, pending Store MSIX identity).

## 4. Exact Final Manual Checklist for the User
1. **Run Windows Sandbox Installer QA (1-Click):**
   - Double-click `C:\termi\scripts\termi-clean-sandbox.wsb` and verify `C:\termi\reports\clean-vm-qa-result.json` reports `"overallStatus": "PASS"`.
2. **Build Signed Windows GA Installer (Direct Distribution):**
   ```powershell
   $env:WIN_CSC_LINK = "C:\path\to\cert.pfx"; $env:WIN_CSC_KEY_PASSWORD = "<password>"
   # OR set AZURE_TRUSTED_SIGNING_ENDPOINT / ACCOUNT / CERT_PROFILE
   corepack pnpm package:win:prod
   corepack pnpm verify:fuses
   ```
3. **Build Microsoft Store MSIX Package (Optional Store Submission):**
   ```powershell
   $env:WIN_STORE_PUBLISHER = "CN=<PARTNER-CENTER-PUBLISHER-GUID>"
   corepack pnpm package:win:msix
   ```
   Then run Windows App Certification Kit (`appcert.exe`) and confirm "Termi" (`dev.termi.desktop`) Store name reservation before submitting.
