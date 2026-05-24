@echo off
setlocal
REM Drag an iRacing .ibt file onto this file to convert it to a Primus telemetry JSON
REM (written next to the .ibt). Manual use: convert-ibt.bat "C:\path\to\file.ibt" [lapNumber]
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo Node.js was not found on your PATH.
  echo Install Node.js from https://nodejs.org then run this again.
  echo.
  pause
  exit /b 1
)
if "%~1"=="" (
  echo.
  echo Drag an iRacing .ibt file onto this batch file.
  echo.
  pause
  exit /b 1
)
node "%~dp0scripts\telemetry\cli.js" "%~1" %2
echo.
pause
