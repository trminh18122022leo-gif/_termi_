# ADR: Windows 11 Default Terminal Delegation (`ITerminalHandoff`)

- **Status:** **`DEFERRED`** (not `FULL`, not `VERIFIED`)
- **Date:** `2026-12-31`
- **Target Scope:** Termi `v0.6.0` (Prompt 20 · Part C)
- **Related Files:**
  - [msix-terminal-handoff.xml](file:///C:/termi/apps/desktop/build-resources/msix-terminal-handoff.xml) (unwired reference template only)
  - [electron-builder.yml](file:///C:/termi/apps/desktop/electron-builder.yml) (no `comServer` / `defaultTerminal` extension declared)
  - [integration.ts](file:///C:/termi/apps/desktop/src/main/windows-shell/integration.ts) (never mutates `HKCU:\Console\%%Startup`)
  - [verify-docs-truth.mjs](file:///C:/termi/scripts/verify-docs-truth.mjs) (guards against overclaiming `ITerminalHandoff` as `FULL`/`VERIFIED`)

---

## 1. Current Repository State

| Component | Actual State | Evidence |
| :--- | :--- | :--- |
| `apps/desktop/build-resources/msix-terminal-handoff.xml` | Unwired reference XML template declaring placeholder CLSID `7E4B6C91-5A3D-4F2C-9E81-1D2B3C4E5F60` pointing to `app\Termi.exe --terminal-handoff`. | Not referenced by `electron-builder.yml` or runtime code. |
| `apps/desktop/electron-builder.yml` | Configures Store MSIX identity `Katarinabluu.Termi` (`CN=E1D47F77-4A83-491A-988E-77E0D945C830`) without `windows.comServer` or `windows.defaultTerminal`. | Keeps WACK (`appcert.exe`) passing cleanly without unverified COM server declarations. |
| `apps/desktop/src/main/windows-shell/integration.ts` | Reads MSIX package status via `process.windowsStore`, opens `ms-settings:developers` on explicit user click, and **never** writes `HKCU:\Console\%%Startup`. | Preserves Termi's Optional Default Terminal Policy (`AGENTS.md` §3). |
| COM Server Implementation | **None.** Termi does not ship an out-of-proc `ITerminalHandoff` / `ITerminalHandoff2` / `ITerminalHandoff3` COM executable or proxy/stub DLL. | Per Prompt 20 rules, no fake stub is added. |

---

## 2. Technical Requirements on Windows 11

Real Windows 11 Default Terminal delegation (`Settings → System → For developers → Terminal`) requires **all** of the following:

1. **Out-of-process COM Local Server (`windows.comServer`)** implementing `ITerminalHandoff` / `ITerminalHandoff2` / `ITerminalHandoff3` (`EstablishPtyHandoff`), registered via MSIX `AppxManifest.xml` (`desktop:Extension Category="windows.defaultTerminal"`).
2. **Signed MSIX Package Identity** installed and activated by Windows (`conhost.exe` / OpenConsole checks package identity and CLSID activation via the OS COM runtime).
3. **Standard COM Proxy/Stub marshaling** (or WinRT/MIDL type library registration) for `HANDLE` duplication (`in`, `out`, `signal`, `reference`, `server`, `client` handles + `TERMINAL_STARTUP_INFO`).
4. **Fast, lightweight broker architecture:** launching full Electron (`Termi.exe --terminal-handoff`) directly as the COM server is unsuitable because:
   - Electron startup latency (~370 ms+) and memory footprint slow down every `cmd.exe`/`powershell.exe` launch.
   - Electron's **6/6 Fuses** (`RunAsNode: DISABLE`, `OnlyLoadAppFromAsar: ENABLE`) and Chromium command-line handling complicate COM `-Embedding` activation.
   - A small zero-crate native Rust COM broker (e.g., `native/handoff-broker/termi-handoff-broker.exe`, analogous to `native/pty-host/termi-pty-host.exe`) receiving the duplicated ConPTY handles and forwarding them over a secure authenticated Named Pipe to Termi is the right long-term design.
5. **WACK compliance:** declaring `<com:Extension Category="windows.comServer">` or `<desktop:Extension Category="windows.defaultTerminal">` in `AppxManifest.xml` before shipping a real working COM executable and signed registration risks **failing WACK** (`appcert.exe`) during Microsoft Store submission.

---

## 3. Decision

Keep `ITerminalHandoff` decisively marked **`DEFERRED`**.

- **Do NOT** wire `msix-terminal-handoff.xml` into `electron-builder.yml`.
- **Do NOT** add a mock/stub COM server or claim `FULL`/`VERIFIED`.
- **Do NOT** touch `HKCU:\Console\%%Startup` or Windows Terminal settings.
- Keep `openWindowsDefaultTerminalSettings()` opening `ms-settings:developers` transparently for explicit user review.

---

## 4. Concrete Unlock Conditions

`ITerminalHandoff` may leave `DEFERRED` status only after **all 5** criteria are completed and verified with real Windows 11 evidence:

1. **Stable Microsoft Store package identity** approved in Partner Center (`Katarinabluu.Termi`) and sideloaded signed MSIX test build available on Windows 11.
2. **Real native COM broker** (recommended: zero-crate Rust `termi-handoff-broker.exe` in `native/` with CFG/ASLR/DEP/`asInvoker`) implementing `ITerminalHandoff3::EstablishPtyHandoff`, handle duplication, and authenticated Named Pipe handoff to Termi Main (preserving 6/6 Electron Fuses).
3. **Real Windows 11 registration proof:** `"Termi"` appears inside `Windows Settings → System → For developers → Terminal` and selecting it routes a real `cmd.exe` / `powershell.exe` launch into a live Termi tab with bidirectional ConPTY I/O and clean resize/exit.
4. **Full WACK pass:** `appcert.exe` passes cleanly on the exact `.appx`/`.msix` containing the COM server and `windows.defaultTerminal` extension (`0` mandatory failures).
5. **Clean uninstall & reversibility test:** uninstalling or switching Default Terminal back to Windows Terminal leaves zero dangling `HKCU:\Console\%%Startup` or orphaned COM registrations.
