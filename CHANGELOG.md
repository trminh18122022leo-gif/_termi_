# CHANGELOG.md — Termi Release History

## v0.1.0-rc.1 (2026-12-16) — Phase 4 Production Hardening & Release Candidate

### Phase 4 — Production Optimization, Security Hardening & Release Readiness
- **Localization (`en` / `vi`):** Added live English and Vietnamese UI localization (`apps/desktop/src/renderer/i18n/messages.ts`) while strictly preserving raw terminal output, shell commands, package IDs, and fingerprints untranslated.
- **Advanced Appearance Studio:** Added interactive Themer-inspired Custom Palette Studio with live WCAG contrast ratio badges, Cursor Blink control, and read-only Windows Terminal color scheme JSON clipboard export (never modifying external configs).
- **Bundle & Performance Optimization:** Split renderer Vite chunks (`vendor-xterm`, `vendor-react`, `vendor-radix`, `vendor-state`, `vendor-icons`, plus lazy Phase 3 workspace views), shrinking main entry bundle `index.js` from `948 kB` to `116 kB` (`32 kB` gzip) and cutting build time nearly in half (`4.43 s` → `2.28 s`).
- **Security & Supply-Chain Hardening:** Upgraded to `electron@39.8.10`, `vite@6.4.6`, and `vitest@4.1.12`; removed 5 unused dependencies (`@electron/rebuild` + 4 unused Radix packages), reducing audit findings from `81` (`3 critical`) to `43` (`0 critical`; `1` mitigated prod advisory). Added `will-attach-webview` and Electron session permission lockdowns, exact `pathToFileURL` navigation checks, `X-Content-Type-Options: nosniff`, and `UpdateIntegrityStatus` policy disabling auto-update on unsigned/Store/package-manager builds.
- **Release Packaging & Artifacts:** Generated original Graphite Glass application icons (`.png`, `.ico`, `.svg`), macOS Hardened Runtime entitlements, CycloneDX 1.5 SBOM (`reports/sbom.cdx.json`), `THIRD_PARTY_NOTICES.md`, `PRIVACY.md`, `INSTALL.md`, unsigned Windows x64 RC packages, and `release/SHA256SUMS.txt`.

### Phase 3 — Developer Productivity Ecosystem (`@termi/ecosystem`)
- Added shared `ExecutionPolicyEngine` (single-use SHA-256 `ApprovalChallenge` + audit trail) and `SafeProcessRunner` (`shell: false`, strict `.cmd` metacharacter validation, process-tree cleanup, secret redaction).
- Implemented Milestones 3A–3E: Command Intelligence, Developer Tool Store & Environment Manager & Project DNA & Workspace Inspector, Automation Studio DAG Workflow Engine, OpenSSH/GnuPG/Git Center Identity Suite, and AI Hub / MCP / Skills & Capability-Based Plugins.

### Phase 2 — IDE-Quality IntelliSense Engine (`@termi/intellisense`)
- Implemented modular zero-network completion engine with 8 local providers, fuzzy matching, LRU cache, cancellation, stale-result rejection, cursor-anchored popup, inline ghost text, documentation flyout, `OFF`/`BASIC`/`SMART` modes, and authoritative `OSC 133/633` input ownership.

### Phase 1 — Foundation, Terminal Core & Premium UI
- Built local-first Electron + React + TypeScript + `xterm.js` v6 + `node-pty` terminal with ConPTY/Unix PTY abstraction, WebGL2 + DOM fallback, recursive split panes, tabs, Unicode/Vietnamese/IME support, Graphite Glass design system, and 7 built-in Themer-inspired themes.
