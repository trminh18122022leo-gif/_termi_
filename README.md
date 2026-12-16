# Termi — Your command universe

**Intelligent Command-Line IDE** built with Electron (`42.11.18`), React, TypeScript, `xterm.js` v6, `node-pty`, and Zod (`4.6.7`).

Termi combines a real OS pseudo-terminal (ConPTY on Windows), a restrained Apple-inspired **Graphite Glass** interface, local IDE-quality **IntelliSense**, and an integrated developer productivity ecosystem — strictly local-first, with zero production dependency vulnerabilities (`pnpm audit --prod`: `0`), 6/6 Electron Security Fuses verified, zero telemetry, and zero modification to Windows Terminal or system defaults.

## Platform Verification Matrix (`v0.1.0`)

| Platform | Arch | Build & Tests | Packaging & Fuses | Signing / Distribution |
| :--- | :--- | :--- | :--- | :--- |
| **Windows 11** | `x64` | `VERIFIED` (`40` unit / `14` E2E) | `VERIFIED` (RC NSIS + Portable + 6/6 Fuses + fused smoke `PASS`; MSIX ready) | `BLOCKED (USER CREDENTIALS)` for Signed GA / Store |
| **macOS** | `arm64`, `x64` | `CONFIGURED (DEFERRED OS)` | `CONFIGURED (DEFERRED OS)` | Gated behind `workflow_dispatch` `enable_unix_ci` |
| **Ubuntu 24.04** | `x64` | `CONFIGURED (DEFERRED OS)` | `CONFIGURED (DEFERRED OS)` | Gated behind `workflow_dispatch` `enable_unix_ci` |

## Development & Release Commands (Inside `C:\termi`)
```powershell
corepack pnpm install
corepack pnpm audit --prod --audit-level=high
corepack pnpm build
corepack pnpm typecheck
corepack pnpm test              # 40 Vitest unit & security tests (7 suites)
corepack pnpm test:e2e          # 14 Playwright live Electron 42 E2E tests (4 suites)
corepack pnpm bench             # Default WebGL2 vs Lightweight DOM (--termi-low-memory)
corepack pnpm bench:intellisense
corepack pnpm package:win:rc    # Unsigned Windows x64 RC + 6/6 Electron Security Fuses
corepack pnpm verify:fuses      # Assert all 6 security fuses on Termi.exe
corepack pnpm package:win:prod  # Signed Windows GA (fails fast without signing certs)
corepack pnpm package:win:msix  # Microsoft Store MSIX/AppX package
```

## Governing & Release Documentation
- [AGENTS.md](AGENTS.md) · [ARCHITECTURE.md](ARCHITECTURE.md) · [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md)
- [SECURITY.md](SECURITY.md) · [PRIVACY.md](PRIVACY.md) · [INSTALL.md](INSTALL.md) · [CHANGELOG.md](CHANGELOG.md)
- [docs/RELEASE_WINDOWS.md](docs/RELEASE_WINDOWS.md) · [docs/QA_WINDOWS_MANUAL.md](docs/QA_WINDOWS_MANUAL.md)
- [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) · [FEATURE_MATRIX.md](FEATURE_MATRIX.md) · [HANDOFF.md](HANDOFF.md)
- Reports: [FINAL_AUDIT.md](reports/FINAL_AUDIT.md) · [PHASE_01.md](reports/PHASE_01.md) · [PHASE_02.md](reports/PHASE_02.md) · [PHASE_03.md](reports/PHASE_03.md) · [PHASE_04.md](reports/PHASE_04.md)
