@echo off
setlocal
set "LOG=%~dp0convert-log.txt"
echo ==== %DATE% %TIME% ==== > "%LOG%"
echo arg1=[%~1] >> "%LOG%"
echo batdir=[%~dp0] >> "%LOG%"
echo --- where node --- >> "%LOG%"
where node >> "%LOG%" 2>&1
if errorlevel 1 (
  echo NODE_NOT_FOUND >> "%LOG%"
  echo Node.js was not found. See convert-log.txt
  type "%LOG%"
  pause
  exit /b 1
)
echo --- node version --- >> "%LOG%"
node -v >> "%LOG%" 2>&1
echo --- running converter --- >> "%LOG%"
node "%~dp0scripts\telemetry\cli.js" "%~1" %2 >> "%LOG%" 2>&1
echo exitcode=%errorlevel% >> "%LOG%"
echo.
echo ===== RESULT (also saved to convert-log.txt) =====
type "%LOG%"
echo.
pause
