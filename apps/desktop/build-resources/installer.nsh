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
!macroend
