@echo off
rem Double-click this file to run the Growlog hotkey repair on Windows.
rem Arguments are passed through, for example:
rem   fix-hotkeys-windows.bat -Restart
setlocal

set "SCRIPT=%~dp0fix-hotkeys-windows.ps1"

where pwsh >nul 2>nul
if not errorlevel 1 (
  pwsh -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT%" %*
) else (
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT%" %*
)

set "CODE=%ERRORLEVEL%"
if "%~1"=="" pause
exit /b %CODE%
