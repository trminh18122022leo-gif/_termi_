# HANDOFF.md — Termi Final Audit & Release Candidate (`v0.1.0-rc.1`) Handoff

## 1. Exact Build, Test & Launch Instructions (Run Inside `C:\termi`)
Always `cd C:\termi` first (do not run from `C:\Users\Admin`):

```powershell
cd C:\termi

# 1. Install locked workspace dependencies
corepack pnpm install

# 2. Build all 5 workspace packages (@termi/shared, @termi/intellisense, @termi/ecosystem, @termi/platform, @termi/desktop)
corepack pnpm build

# 3. Typecheck all 5 workspace packages
corepack pnpm typecheck

# 4. Run all Vitest unit & security hardening suites (36 tests across 6 suites)
corepack pnpm test

# 5. Run all live Electron 39 Playwright E2E acceptance suites (13 tests across 4 suites)
corepack pnpm test:e2e

# 6. Run real terminal & IntelliSense benchmarks
corepack pnpm bench
corepack pnpm bench:intellisense

# 7. Regenerate icons, CycloneDX 1.5 SBOM, and THIRD_PARTY_NOTICES.md
node scripts/generate-icons.mjs
node scripts/generate-sbom.mjs

# 8. Build unsigned Windows x64 RC packages (NSIS Setup + Portable + win-unpacked)
$env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'
corepack pnpm package:win

# 9. Launch built app (source build or packaged unsigned RC binary)
corepack pnpm --filter @termi/desktop start
# OR packaged binary directly:
.\release\win-unpacked\Termi.exe

# 10. Development mode (Vite HMR on 127.0.0.1:5173 + Electron)
corepack pnpm dev
```

## 2. Verified Release Candidate Artifact Locations (`release/`)
All current binaries are explicitly **unsigned release-candidate (`unsigned-rc`)** artifacts for Windows 11 x64 (`autoUpdateEnabled: false`):
- **Per-User NSIS Installer:** `release/Termi-0.1.0-win-x64-setup-unsigned-rc.exe` (`109.9 MB`)
  - SHA-256: `e0300e23cf9796db9e56545b22652f14abef95a4eccbc997d87259691ae10ad0`
- **Portable Executable:** `release/Termi-0.1.0-win-x64-portable-unsigned-rc.exe` (`98.3 MB`)
  - SHA-256: `2bcb8d1143001e54875281f27b1e5e72412cd31eec3527474a916602e4b85a7d`
- **Unpacked Packaged App:** `release/win-unpacked/Termi.exe` (verified via live packaged smoke test)
- **Checksums:** `release/SHA256SUMS.txt`
- **SBOM & Compliance:** `reports/sbom.cdx.json` (454 components), `THIRD_PARTY_NOTICES.md`, `PRIVACY.md`, `SECURITY.md`, `INSTALL.md`, `CHANGELOG.md`, `reports/FINAL_AUDIT.md`.

## 3. Remaining Release Blockers (Honest Status)
1. **Cross-Platform CI (`HIGH`):** macOS (`arm64`/`x64`) and Ubuntu `24.04` builds, GUI smoke tests, and packaging have not been executed yet because this host is Windows 11 x64 and remote push was not authorized.
2. **Code Signing, Notarization & MSIX (`HIGH`):** Production Authenticode certificate, Apple Developer ID + `notarytool` notarization, and Microsoft Store Publisher/MSIX WACK certification require explicit user authorization and credentials.
3. **Clean-VM Installer QA (`MEDIUM`):** `Termi-0.1.0-win-x64-setup-unsigned-rc.exe` install → launch → uninstall should be verified in a clean Windows 11 VM before distributing externally.
4. **Post-RC Hardening (`MEDIUM`):** Migrate `zod` to `>=4.6.6`, evaluate `electron@42+` with Electron Fuses across all 3 OSes, profile idle RAM (`369.5 MB` vs `200 MB` target), and build out-of-process `UtilityProcess` sandboxing before enabling third-party plugins.

## 4. Recommended Next Steps
1. Authorize pushing `C:\termi` to GitHub and trigger `.github/workflows/ci.yml` across Windows, macOS (`macos-14`, `macos-15-intel`), and Ubuntu `24.04`.
2. Run a clean-VM Windows NSIS install/uninstall QA pass and confirm zero modification to Windows Terminal or `HKCU:\Console\%%Startup`.
3. Provision official signing certificates and complete trademark/store-name reservation for "Termi" (`dev.termi.desktop`) prior to GA publication.
