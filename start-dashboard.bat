@echo off
setlocal
title Solo Game Studio Workbench
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo [ERROR] Node.js was not found on your PATH.
  echo Install Node.js from https://nodejs.org/ and try again.
  echo.
  pause
  exit /b 1
)
echo Starting Solo Game Studio Workbench...
echo Keep this window open while using the workbench (close to stop the server).
echo.
node "%~dp0studio\server.js" --open
if errorlevel 1 (
  echo.
  echo [ERROR] Workbench server exited with code %errorlevel%.
  echo.
  pause
  exit /b %errorlevel%
)
