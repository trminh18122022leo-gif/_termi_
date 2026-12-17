@echo off
rem Termi CLI Launcher Shim (non-conflicting with Windows Terminal wt.exe)
set "TERMI_EXE=%~dp0..\Termi.exe"
if not exist "%TERMI_EXE%" (
  set "TERMI_EXE=%LOCALAPPDATA%\Programs\Termi\Termi.exe"
)
if exist "%TERMI_EXE%" (
  start "" "%TERMI_EXE%" %*
  exit /b 0
)
echo Termi.exe not found next to termi.cmd or in %%LOCALAPPDATA%%\Programs\Termi. 1>&2
exit /b 1
