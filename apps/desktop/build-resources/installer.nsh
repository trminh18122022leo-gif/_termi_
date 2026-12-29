; Termi Per-User NSIS Hooks (HKCU-only, Zero Interference with Windows Terminal)
; - NEVER modifies HKLM, Windows Terminal settings, or HKCU:\Console\%%Startup.
; - On uninstall, cleanly removes any opt-in per-user Termi Explorer Context Menu keys
;   and per-user Termi CLI shim so clean-VM uninstall leaves zero residue.

!macro customUnInstall
  DeleteRegKey HKCU "Software\Classes\Directory\shell\Termi"
  DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\Termi"
  Delete "$LOCALAPPDATA\Termi\bin\termi.cmd"
  RMDir "$LOCALAPPDATA\Termi\bin"
  RMDir "$LOCALAPPDATA\Termi"
  ExecWait `powershell.exe -NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -Command "$$target = ('$LOCALAPPDATA\Termi\bin').TrimEnd('\').ToLowerInvariant(); $$k = 'HKCU:\Environment'; $$p = (Get-ItemProperty -Path $$k -Name Path -ErrorAction SilentlyContinue).Path; if ($$p) { $$parts = @($$p -split ';' | Where-Object { $$_.Trim() -and $$_.Trim().TrimEnd('\').ToLowerInvariant() -ne $$target }); $$newPath = $$parts -join ';'; if ($$newPath -ne $$p) { Set-ItemProperty -Path $$k -Name Path -Value $$newPath } }"`
!macroend
