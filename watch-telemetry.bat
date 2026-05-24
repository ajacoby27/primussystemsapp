@echo off
setlocal
REM Start the Primus telemetry watcher: auto-converts new iRacing .ibt files
REM into primus-laps\ JSON. Leave this window open while you sim; close to stop.
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo Node.js was not found. Install it from https://nodejs.org then run this again.
  echo.
  pause
  exit /b 1
)
node "%~dp0scripts\telemetry\watch.js"
echo.
echo Watcher stopped.
pause
