# PRIVACY.md — Termi Local-First Privacy Policy

**Effective Date:** December 16, 2026  
**Applies To:** Termi Desktop Application (`dev.termi.desktop`)

## 1. Local-First Principle
Termi is a strictly **local-first** desktop terminal application. By default, Termi makes **zero background network requests**, collects **zero analytics or usage telemetry**, and **never uploads** terminal output, command history, project files, environment variables, SSH/GPG metadata, or credentials.

## 2. Data Stored Locally on Your Device
All user data stays inside your OS user-data directory (e.g. `%APPDATA%\Termi` on Windows, `~/Library/Application Support/Termi` on macOS, `~/.config/Termi` on Linux):
- **Preferences & Themes (`settings.json`, `custom-themes.json`):** Appearance, language (`en`/`vi`), typography, IntelliSense mode, and validated JSON themes.
- **Workspace Layout (`workspace-layout.json`):** Saved tabs, split ratios, shell profile IDs, and working directories (never terminal scrollback or terminated process state).
- **Sanitized Local Command History (`command-history.json`):** Used solely for local IntelliSense ranking. Commands matching secret patterns (`--password`, `--token`, `sk-...`, `ghp_...`, `Authorization: Bearer`, `ssh-keygen`, etc.) are excluded automatically. Clearable anytime in *Settings → IntelliSense → Clear History*.
- **Favorites & Workflows (`command-favorites.json`, `workflows.json`):** Stored locally in JSON and never synced without explicit user export.

## 3. Sensitive Data & Credentials
- Termi **never** reads or transmits SSH private keys or GPG private keys.
- Persistent secret storage uses OS-backed encryption (`safeStorage`: Windows DPAPI, macOS Keychain, Linux Secret Service). If OS encryption is unavailable, persistent secret storage is disabled rather than falling back to plaintext.
- Secret values in discovered MCP config files are masked before display.

## 4. Network Behavior
- Normal terminal sessions, IntelliSense, Command Intelligence, Project DNA, Git Center, SSH/GPG inspection, and offline workflow drafting operate **100% offline**.
- Network traffic occurs only when **you** explicitly run a command inside your shell (e.g. `git push`, `winget search`), explicitly approve a package manager action, or explicitly launch a local/remote AI CLI you installed.
- In-app auto-updating is disabled on unsigned release candidates, Microsoft Store (MSIX), and package-manager installs.
