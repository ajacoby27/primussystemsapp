@echo off
REM Drag an iRacing .ibt file onto this batch file to convert it to a
REM Primus telemetry JSON (written next to the .ibt). Then drop that JSON
REM into the Primus Telemetry view.
REM Manual use:  convert-ibt.bat "C:\path\to\file.ibt" [lapNumber]
node "%~dp0scripts\telemetry\cli.js" "%~1" %2
echo.
pause
