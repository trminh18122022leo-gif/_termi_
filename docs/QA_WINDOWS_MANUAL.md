# QA_WINDOWS_MANUAL.md — Windows 11 Manual Verification Runbook

This runbook covers interactive hardware/OS flows that automated headless CI tests intentionally do not execute against developer credentials or host packages.

## 1. Interactive GnuPG Keygen & Native Pinentry Verification
1. Open a temporary isolated GPG keyring in a Termi PowerShell tab (never use your production `~/.gnupg`):
   ```powershell
   $tmpGpg = Join-Path $env:TEMP "termi-gpg-manual-qa"
   New-Item -ItemType Directory -Force $tmpGpg | Out-Null
   $env:GNUPGHOME = $tmpGpg
   gpg --quick-generate-key "Termi QA <qa@example.invalid>" ed25519 sign 1d
   ```
2. Verify the native **GnuPG Pinentry** passphrase dialog appears outside Termi and accepts a test passphrase (Termi never prompts for or stores GPG passphrases).
3. Open **Developer Tools → SSH & GPG** and confirm:
   - `gpg-agent` liveness status is reported accurately.
   - Full 40-hex fingerprint, capabilities, and expiry appear.
   - Public-key armor export works; private-key export remains disabled.
4. Cleanup: `Remove-Item -Recurse -Force $tmpGpg; Remove-Item Env:\GNUPGHOME`.

## 2. Hardware Security Key (YubiKey / FIDO2 / Smartcard) Check
1. Insert a FIDO2/OpenPGP smartcard (if available) and run `gpg --card-status` in a Termi PTY.
2. Open **Developer Tools → SSH & GPG** and verify hardware-backed secret stubs display `hardwareBacked: true` without touching private material.
3. Verify `ssh-keygen -K` / resident FIDO2 keys work interactively inside Termi's ConPTY without IntelliSense intercepting touch/PIN prompts (`Secret Input Safe` indicator active).

## 3. Isolated WinGet Install / Upgrade / Uninstall Check (Use Clean VM / Sandbox)
1. Launch Windows Sandbox using `scripts/termi-clean-sandbox.wsb` or a disposable Windows 11 VM.
2. Open **Developer Tools → Tool Store**, search for a small benign package (e.g. `BurntSushi.ripgrep.MSVC`), and click **Install**.
3. Verify the **Approval Gate** modal previews the exact structured `winget install --id BurntSushi.ripgrep.MSVC --exact --accept-source-agreements` arguments before execution.
4. Confirm installation completes with real exit code `0`, appears in **Audit Log**, and uninstalling requires a separate explicit approval token.
5. Confirm `HKCU:\Console\%%Startup` and Windows Terminal settings remain completely unchanged.
