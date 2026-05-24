@echo off
setlocal enabledelayedexpansion
set "LOG=%~dp0convert-log.txt"
echo ==== %DATE% %TIME% ==== > "%LOG%"

REM Use a dragged/passed file if given; otherwise find the newest .ibt.
set "IBT=%~1"
if not "%IBT%"=="" goto havefile
for %%D in ("%USERPROFILE%\OneDrive\Documents\iRacing\telemetry" "%USERPROFILE%\Documents\iRacing\telemetry") do (
  if exist "%%~D\*.ibt" (
    for /f "delims=" %%F in ('dir /b /a-d /o-d "%%~D\*.ibt" 2^>nul') do (
      set "IBT=%%~D\%%F"
      goto havefile
    )
  )
)

:havefile
echo input=[!IBT!] >> "%LOG%"
if "!IBT!"=="" (
  echo No .ibt file found. Enable iRacing telemetry logging, or drag an .ibt onto this file. >> "%LOG%"
  echo No .ibt file found. See convert-log.txt
  echo.
  pause
  exit /b 1
)
where node >nul 2>nul
if errorlevel 1 (
  echo NODE_NOT_FOUND >> "%LOG%"
  echo Node.js was not found. Install it from https://nodejs.org
  echo.
  pause
  exit /b 1
)
echo --- converting --- >> "%LOG%"
node "%~dp0scripts\telemetry\cli.js" "!IBT!" %2 >> "%LOG%" 2>&1
echo exitcode=!errorlevel! >> "%LOG%"
echo.
echo ===== RESULT (also in convert-log.txt) =====
type "%LOG%"
echo.
pause
