@echo off
REM AGI Assistant Client App launcher (spec 056). Double-click -> UAC ->
REM fetch-fresh run of install.ps1 from the server. Static, no secrets.
set "URL=http://agia.tvb.com.hk/api/client-app/install.ps1"
set "TMP_PS1=%TEMP%\agi-install.ps1"
net session >nul 2>&1
if not "%errorlevel%"=="0" goto unelevated
echo Fetching installer from %URL% ...
powershell -NoProfile -Command "try { Invoke-WebRequest -Uri '%URL%' -OutFile '%TMP_PS1%' -UseBasicParsing } catch { exit 1 }"
if errorlevel 1 goto fetchfailed
powershell -NoProfile -ExecutionPolicy Bypass -File "%TMP_PS1%"
echo Review the RESULT: line above before closing.
pause
exit /b 0
:unelevated
echo Requesting Administrator (UAC) ...
powershell -NoProfile -Command "Start-Process '%~f0' -Verb RunAs"
exit /b 0
:fetchfailed
echo Could not fetch the installer from %URL%. Nothing was changed.
echo Manual recipe (elevated PowerShell):
echo   powershell -NoProfile -ExecutionPolicy Bypass -File install.ps1
pause
exit /b 1
