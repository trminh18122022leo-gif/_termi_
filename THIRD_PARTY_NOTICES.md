# THIRD_PARTY_NOTICES.md — Termi Third-Party Software & License Notices

Generated deterministically from `pnpm-lock.yaml` and verified on-disk vendored assets (476 total SBOM components: 417 installed win32-x64 locked npm packages + 49 non-win32-x64 platform optionalDependencies + 10 vendored/native/WASM/embedded components; 18 stale unpruned `.pnpm` directories ignored). See `reports/sbom.cdx.json` for the complete CycloneDX 1.5 SBOM.

## 1. Runtime Platform & Direct Runtime Dependencies (`@termi/desktop`)

| Component | Version | License | Source / Notes |
| :--- | :--- | :--- | :--- |
| `electron` | `45.8.3` | `MIT` | Desktop runtime framework (devDependency bundled into packaged app) |
| `chromium-embedded` | `156.0.8078.159` | `BSD-3-Clause` *(multi-license)* | Bundled inside Electron; multi-license Chromium & third-party components (BSD, MIT, Apache-2.0, ISC, LGPL, MPL, etc.) — full attributions shipped in packaged `LICENSES.chromium.html` |
| `nodejs-embedded` | `24.24.0` | `MIT` *(multi-license)* | Bundled inside Electron; multi-license Node.js & bundled runtime libraries (V8 BSD-3-Clause, OpenSSL Apache-2.0, libuv MIT, zlib, etc.) — full attributions shipped in packaged `LICENSES.chromium.html` |
| `@noble/hashes` | `1.8.0` | `MIT` | Direct runtime dependency |
| `@noble/hashes` | `1.8.2` | `MIT` | Direct runtime dependency |
| `@noble/hashes` | `2.5.1` | `MIT` | Direct runtime dependency |
| `@radix-ui/react-dialog` | `1.1.14` | `MIT` | Direct runtime dependency |
| `@radix-ui/react-dropdown-menu` | `2.1.15` | `MIT` | Direct runtime dependency |
| `@radix-ui/react-switch` | `1.2.5` | `MIT` | Direct runtime dependency |
| `@xterm/addon-fit` | `0.11.0` | `MIT` | Direct runtime dependency |
| `@xterm/addon-image` | `0.9.0` | `MIT` | Direct runtime dependency |
| `@xterm/addon-ligatures` | `0.10.0` | `MIT` | Direct runtime dependency |
| `@xterm/addon-search` | `0.16.0` | `MIT` | Direct runtime dependency |
| `@xterm/addon-unicode11` | `0.9.0` | `MIT` | Direct runtime dependency |
| `@xterm/addon-web-links` | `0.12.0` | `MIT` | Direct runtime dependency |
| `@xterm/addon-webgl` | `0.19.0` | `MIT` | Direct runtime dependency |
| `@xterm/xterm` | `6.0.0` | `MIT` | Direct runtime dependency |
| `ghostty-web` | `0.4.0` | `MIT` | Direct runtime dependency |
| `lucide-react` | `0.511.0` | `ISC` | Direct runtime dependency |
| `node-pty` | `1.1.0` | `MIT` | Direct runtime dependency |
| `react` | `19.1.0` | `MIT` | Direct runtime dependency |
| `react-dom` | `19.1.0` | `MIT` | Direct runtime dependency |
| `zod` | `4.6.7` | `MIT` | Direct runtime dependency |
| `zustand` | `5.0.5` | `MIT` | Direct runtime dependency |

## 2. Vendored Binaries, Native Addons & WASM Assets

| Component | Version | License | Artifact / Source & SHA-256 |
| :--- | :--- | :--- | :--- |
| `Microsoft.Windows.Console.ConPTY` | `1.25.261221001` | `MIT` | Windows Terminal `v1.25.3551.0` (https://github.com/microsoft/terminal/releases/tag/v1.25.3551.0); `conpty.dll` SHA-256 `e8df1f6736d612ce87e98f297df525886cd2e084c63957fef9788c514e3b4eed`, `OpenConsole.exe` SHA-256 `2e5cc8d417a065b55815b5ad8e9ade134a7fe6f964025f4ca7a81f32fd67d952` (mirrored in `resources/conpty`, `node-pty/build/Release/conpty`, `node-pty/prebuilds/win32-x64/conpty`) |
| `termi-pty-host` | `1.0.0` | `MIT` | First-party out-of-process Windows ConPTY host (`native/pty-host`, Rust 1.98.1, **0 external crates**); `termi-pty-host.exe` (317952 bytes, SHA-256 `4510f8b7a515f76aaa7785ee9a972ea23139aa9b79a0b7ed94508e62fb7cd9b3`) |
| `ghostty-web` / `ghostty-vt.wasm` | `0.4.0` | `MIT` | `https://github.com/coder/ghostty-web` (Experimental/Beta VT engine); `ghostty-vt.wasm` (423045 bytes, SHA-256 `d6f0326f1874ad2ce9f289e3a4a0c5f3507d4cb38d8747e4b287def470a0c60a`) |
| `node-pty` (native Win32 x64) | `1.1.0` | `MIT` | Built from source for Electron ABI 150 (`conpty.node`, `conpty_console_list.node`, `pty.node`, `winpty.dll`, `winpty-agent.exe`); includes `winpty` (MIT, Copyright 2011–2016 Ryan Prichard) |

## 3. Embedded Modules Bundled Inside `@xterm/addon-image@0.9.0`

Verified directly from `@xterm/addon-image/lib/addon-image.js.map`:

| Embedded Component | Version | License | Source / Upstream |
| :--- | :--- | :--- | :--- |
| `sixel` (`node-sixel`) | `0.16.0` | `MIT` | `https://github.com/jerch/node-sixel` (`Colors.js`, `Decoder.js`, `wasm.js`) |
| `inwasm` | `0.1.2` | `MIT` | `https://github.com/jerch/inwasm` (inline WASM loader) |
| `xterm-wasm-parts` | `0.1.0` *(declared `^0.1.0`)* | `MIT` | `https://github.com/jerch/xterm-wasm-parts` (`Base64Decoder.wasm.js`) |
| Microsoft VS Code `out/vs/base/common/*` subset | Bundled in `0.9.0` | `MIT` | `arrays`, `arraysFind`, `collections`, `errors`, `functional`, `iterator`, `lifecycle`, `map` |

## 4. License Distribution (All 476 Locked, Platform Optional & Vendored Components)

| License Identifier | Component Count |
| :--- | :--- |
| `MIT` | 399 |
| `ISC` | 35 |
| `Apache-2.0` | 12 |
| `BSD-3-Clause` | 11 |
| `BlueOak-1.0.0` | 7 |
| `BSD-2-Clause` | 5 |
| `Python-2.0` | 1 |
| `CC-BY-4.0` | 1 |
| `WTFPL OR ISC` | 1 |
| `WTFPL` | 1 |
| `0BSD` | 1 |
| `(MIT OR CC0-1.0)` | 1 |
| `(WTFPL OR MIT)` | 1 |

### Copyleft & Compatibility Assessment
- **Strong copyleft (`GPL`, `LGPL`, `AGPL`, `SSPL`, `EUPL`, `CPAL`):** **`0` components** across Termi’s npm dependency tree and vendored assets. Note: `chromium-embedded` and `nodejs-embedded` are multi-license runtimes shipped by Electron with full third-party notices in packaged `LICENSES.chromium.html`.
- **Non-standard permissive / dev-only notices:** `BlueOak-1.0.0` (npm build tools such as `tar`, `minimatch`, `graceful-fs`, `sax`), `Python-2.0` (`argparse` via `js-yaml` dev-only), `CC-BY-4.0` (`caniuse-lite` via `browserslist`/`@vitejs/plugin-react` dev-only), `WTFPL` / `WTFPL OR ISC` / `WTFPL OR MIT` (`truncate-utf8-bytes`, `sanitize-filename`, `utf8-byte-length` via `electron-builder` dev-only). Verified **`0` hits** in packaged `app.asar` and `app.asar.unpacked`.
- **Compatibility with Termi license options (`MIT` / `Apache-2.0` / `AGPL-3.0`):** Every shipped runtime dependency (`scope: required`) uses a strictly permissive license (`MIT`, `ISC`, `BSD-3-Clause`), which is compatible with `MIT`, `Apache-2.0`, and `AGPL-3.0`.

## 5. Fonts, Themes & Command Knowledge Attribution
- **Fonts:** Termi does **not** redistribute proprietary Apple fonts (San Francisco / SF Mono) or proprietary Microsoft font binaries. It uses system UI fonts and installed user monospace fonts (`Cascadia Code`, `JetBrains Mono`, `Consolas`, `Menlo`).
- **Themes:** Built-in themes are original Graphite Glass / Porcelain Light / Midnight Glass / Pure OLED / High Contrast palettes plus original inspirations from Tokyo Night and Nord (MIT-compatible, JSON-only). Theme schema design is inspired by `mjswensen/themer` (MIT).
- **Command Catalog:** Phase 3A offline command metadata is authored originally in `@termi/intellisense` (`BUILTIN_CLI_SPECS`) without bundling third-party GPL/proprietary documentation sets.
- **Note on `LICENSES.chromium.html`:** Packaged builds ship Electron’s full `LICENSES.chromium.html` alongside `Termi.exe` for complete Chromium third-party license notices.
