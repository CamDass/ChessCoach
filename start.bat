@echo off
cd /d "%~dp0"
where /q node
if errorlevel 1 (
  echo Node.js is required to run Chess Coach. Install it from https://nodejs.org/ and try again.
  pause
  exit /b 1
)
node server.js --open
if errorlevel 1 pause
