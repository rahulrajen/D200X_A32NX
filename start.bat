@echo off
rem Starts the A32NX D200X bridge. Extra arguments are passed through, e.g.  start.bat --mock
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js 20+ is required: https://nodejs.org & pause & exit /b 1)
if not exist node_modules (
  echo Installing dependencies...
  call npm install || (pause & exit /b 1)
)
if not exist packages\bridge\dist\index.js (
  echo Building...
  call npm run build || (pause & exit /b 1)
)
if not exist packages\bridge\public\index.html (
  echo Building GUI...
  call npm run build -w @a32nx-d200x/gui
)
rem --lan lets you open the GUI from other PCs on your network (the Studio plugin stays local-only).
rem Remove --lan below if you do not want that.
node packages\bridge\dist\index.js --lan %*
pause
