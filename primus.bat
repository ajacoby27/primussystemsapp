@echo off
title Primus Systems
cd /d "%~dp0"
where node >nul 2>&1 || (echo Node.js not found on PATH. Install from https://nodejs.org & pause & exit /b 1)
npm start
