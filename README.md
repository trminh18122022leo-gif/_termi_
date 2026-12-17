<p align="center">
  <img src="assets/screenshots/logo-preview.png" width="84" alt="Termi" />
</p>

# Termi

A fast, local-first desktop terminal for Windows 11 with split panes, inline command completion, an offline command library, and built-in developer tools.

![Termi Command Palette](assets/screenshots/palette.png)

## Highlights

- **Real shells, zero lock-in** — Connects to PowerShell 7, Windows PowerShell, Command Prompt, Git Bash, and WSL through native ConPTY. Leaves Windows Terminal and your default shell settings untouched.
- **Tabs, splits, and Quake mode** — Vertical/horizontal split panes, pane zoom, read-only locks, broadcast input, tab tear-out across windows, and a `Ctrl+Alt+\`` dropdown window.
- **Live execution feedback** — Subtle top progress beam and frosted status pill track running builds, installs, and `OSC 9;4` downloads in real time without disturbing idle prompts.
- **Local command IntelliSense** — Context-aware completions and inline ghost text for Git branches, `package.json` scripts, local paths, PowerShell cmdlets, and installed CLIs. Suppresses itself automatically inside TUIs, REPLs, and password prompts.
- **Offline command reference & workflows** — Searchable cheat sheets, shell translation, error diagnostics, and approval-gated command workflows that never auto-run copied snippets.
- **Themes without interrupting shells** — Switch between Graphite Glass, Porcelain Light, Midnight Glass, Tokyo Night, Nord, Pure OLED, and High Contrast (or import your own palette) while sessions keep running.
- **Private by default** — Everything runs locally with no telemetry and no account required.

## Screenshots

| Command Library | Themes & Preferences |
| :---: | :---: |
| ![Command Library](assets/screenshots/commands.png) | ![Themes and Preferences](assets/screenshots/themes.png) |

## Getting Started

### Requirements

- Windows 11 (`x64`)
- Node.js 22+ and `pnpm` (via Corepack)

### Run from source

```powershell
corepack pnpm install
corepack pnpm build
corepack pnpm --filter @termi/desktop dev
```

### Build `.exe` (GitHub Releases) & `.appx` (Microsoft Store)

```powershell
# Installer + Portable (.exe)
corepack pnpm package:win:rc

# Microsoft Store AppX/MSIX package (set your Partner Center Identity/Publisher)
corepack pnpm package:win:msix
```

See [INSTALL.md](INSTALL.md) for checksums, Microsoft Store submission, and uninstall notes.

## Security & Privacy

Termi runs in a sandboxed renderer with strict process isolation, never uploads terminal history, and keeps credentials inside the OS keychain. For details, see [SECURITY.md](SECURITY.md) and [PRIVACY.md](PRIVACY.md).

## License & Notices

Released under the [MIT License](LICENSE). Third-party dependency licenses are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
