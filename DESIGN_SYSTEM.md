# DESIGN_SYSTEM.md — Apple Design + Graphite Glass + Termi Fluid Interface

## 1. Visual Philosophy
Termi treats the terminal viewport as the hero workspace (~90% of screen area). Chrome is quiet, hairline-bordered, calm, and responsive — avoiding heavy drop shadows, excessive blur, neon glows, decorative banners, or crowded dashboards.

## 2. Graphite Glass Default Tokens
Defined centrally in `apps/desktop/src/renderer/styles/tokens.css` and `packages/shared/src/themes/presets.ts`:

| Token | Hex | Role |
| :--- | :--- | :--- |
| `--termi-bg` | `#101216` | Primary canvas & terminal background |
| `--termi-surface` | `#1A202B` | Title bar, sidebar, status bar, modal shell |
| `--termi-elevated` | `#232B38` | Active tabs, setting rows, cards |
| `--termi-glass` | `#303744` | Hover fills & interactive controls |
| `--termi-border` | `#414A59` | Prominent modal & popover borders |
| `--termi-border-subtle` | `#303846` | 1px structural dividers & hairlines |
| `--termi-text-primary` | `#E5E8F1` | Primary labels & terminal foreground |
| `--termi-text-secondary` | `#B8C3D6` | Secondary labels & paths |
| `--termi-text-muted` | `#8998AE` | Metadata, shortcuts, section headers |
| `--termi-accent` | `#AEC3F0` | Primary accent, active pane ring, cursor |
| `--termi-success` | `#92D5AC` | Zero exit code & positive status |
| `--termi-warning` | `#E4BD83` | Caution / secret-input safe indicator |
| `--termi-error` | `#F28B9A` | Non-zero exit code & validation errors |

## 3. Typography & Layout Grid
- **UI Font:** `'Inter', 'Segoe UI Variable Text', -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif` (zero redistributed proprietary Apple fonts).
- **Terminal Font:** `'Cascadia Code', 'JetBrains Mono', 'Consolas', monospace` (user-configurable across installed monospace fonts).
- **Spacing & Radii:** 4pt grid (`4/8/12/16/20/24px`) with concentric corner radii (`5px / 7px / 10px / 14px`).
- **Accessibility:** All 7 built-in themes pass WCAG AA (>= 4.5:1) primary UI & terminal text contrast; `High Contrast` exceeds 15:1 (WCAG AAA).

## 4. Themer-Inspired Theme Engine
- **Schema v1:** Strictly separates `app` semantic tokens from `terminal` ANSI 16-color tokens.
- **Built-in Presets (7):** `Graphite Glass`, `Porcelain Light`, `Midnight Glass`, `Tokyo Night`, `Nord`, `Pure OLED`, `High Contrast`.
- **Themer Compatibility:** Accepts both full `TermiTheme` v1 JSON and Themer-style `ColorSet` JSON (`shade0`, `shade7`, `accent0..accent7`, interpolating `shade1..shade6` automatically).
- **Safety & Continuity:** Strictly JSON-only (never executes JS), validated with Zod, and applied in-place to live `xterm.js` instances without recreating PTYs or losing scrollback.

## 5. Modes & Fluid Motion
- **Clean Mode (`Ctrl+Shift+L`):** Hides secondary toolbar controls and split-pane headers.
- **Focus Mode (`Ctrl+Shift+Z`):** Full-window terminal viewport with a subtle bottom-right exit pill.
- **Reduced Motion:** Collapses `--dur-fast/medium/slow` to `0ms`, disables smooth scroll and cursor blink, and respects OS `prefers-reduced-motion`.
- **Performance Mode:** Disables backdrop blur and transitions for opaque, lowest-overhead rendering.
- **Platform Window Chrome:** Native Windows 11 `titleBarOverlay` (preserving minimize/maximize/restore/Snap Layouts), macOS `hiddenInset` traffic lights, and Linux frame fallback.
