# THIRD_PARTY_NOTICES.md — Termi Third-Party Software & License Notices

Generated from the actual locked dependency tree in `node_modules/.pnpm` (433 resolved packages; see `reports/sbom.cdx.json` for the complete CycloneDX 1.5 SBOM).

## 1. Direct Runtime Dependencies (`@termi/desktop`)

| Package | Version | License |
| :--- | :--- | :--- |
| `@radix-ui/react-dialog` | `1.1.14` | `MIT` |
| `@radix-ui/react-dropdown-menu` | `2.1.15` | `MIT` |
| `@radix-ui/react-switch` | `1.2.5` | `MIT` |
| `@xterm/addon-fit` | `0.11.0` | `MIT` |
| `@xterm/addon-image` | `0.9.0` | `MIT` |
| `@xterm/addon-ligatures` | `0.10.0` | `MIT` |
| `@xterm/addon-search` | `0.16.0` | `MIT` |
| `@xterm/addon-unicode11` | `0.9.0` | `MIT` |
| `@xterm/addon-web-links` | `0.12.0` | `MIT` |
| `@xterm/addon-webgl` | `0.19.0` | `MIT` |
| `@xterm/xterm` | `6.0.0` | `MIT` |
| `ghostty-web` | `0.4.0` | `MIT` |
| `lucide-react` | `0.511.0` | `ISC` |
| `node-pty` | `1.1.0` | `MIT` |
| `react-dom` | `19.1.0` | `MIT` |
| `react` | `19.1.0` | `MIT` |
| `zod` | `4.6.7` | `MIT` |
| `zustand` | `5.0.5` | `MIT` |

## 2. License Distribution (All Resolved Workspace & Dev/Build Dependencies)

| License Identifier | Package Count |
| :--- | :--- |
| `MIT` | 345 |
| `ISC` | 42 |
| `BlueOak-1.0.0` | 12 |
| `Apache-2.0` | 12 |
| `BSD-3-Clause` | 10 |
| `BSD-2-Clause` | 5 |
| `Python-2.0` | 1 |
| `CC-BY-4.0` | 1 |
| `WTFPL OR ISC` | 1 |
| `WTFPL` | 1 |
| `0BSD` | 1 |
| `(MIT OR CC0-1.0)` | 1 |
| `(WTFPL OR MIT)` | 1 |

## 3. Fonts, Themes & Command Knowledge Attribution
- **Fonts:** Termi does **not** redistribute proprietary Apple fonts (San Francisco / SF Mono) or proprietary Microsoft font binaries. It uses system UI fonts and installed user monospace fonts (`Cascadia Code`, `JetBrains Mono`, `Consolas`, `Menlo`).
- **Themes:** Built-in themes are original Graphite Glass / Porcelain Light / Midnight Glass / Pure OLED / High Contrast palettes plus original inspirations from Tokyo Night and Nord (MIT-compatible, JSON-only). Theme schema design is inspired by `mjswensen/themer` (MIT).
- **Command Catalog:** Phase 3A offline command metadata is authored originally in `@termi/intellisense` (`BUILTIN_CLI_SPECS`) without bundling third-party GPL/proprietary documentation sets.
- **Native Runtime:** Electron (MIT), Chromium (BSD-style), Node.js (MIT), `xterm.js` (MIT), and `node-pty` (MIT).
