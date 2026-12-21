@echo off
rem ============================================================================
rem  Tank Arena - Start per Doppelklick (Windows)
rem  Voraussetzung: Node.js (ab Version 18) ist installiert.
rem  Beenden: dieses Fenster schliessen (oder Strg + C druecken).
rem ============================================================================
setlocal
cd /d "%~dp0"
if "%PORT%"=="" set PORT=3000

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   FEHLER: Node.js wurde nicht gefunden.
  echo   Bitte Node.js ^(LTS^) von https://nodejs.org installieren und dieses Skript erneut starten.
  echo.
  pause
  exit /b 1
)

if not exist node_modules (
  echo   Erster Start: installiere Abhaengigkeiten ...
  call npm install --no-audit --no-fund --loglevel=error
  if errorlevel 1 (
    echo   FEHLER: Die Installation ist fehlgeschlagen. Besteht eine Internetverbindung?
    pause
    exit /b 1
  )
)

rem Browser kurz nach dem Serverstart oeffnen
start "" /b cmd /c "timeout /t 2 /nobreak >nul & start http://localhost:%PORT%"
call npm start
pause
