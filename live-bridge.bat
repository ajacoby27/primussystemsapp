@echo off
setlocal
REM Start the Primus Live bridge: streams live throttle/brake from iRacing to
REM ws://127.0.0.1:8088. Leave this window open while you sim; close to stop.
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo Node.js was not found. Install it from https://nodejs.org then run this again.
  echo.
  pause
  exit /b 1
)
node "%~dp0scripts\live\bridge.js"
echo.
echo Bridge stopped.
pause
