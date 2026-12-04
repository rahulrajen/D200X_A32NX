@echo off
rem Starts the A32NX D200X bridge. Extra arguments are passed through, e.g.  start.bat --mock
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js 20+ is required: https://nodejs.org & pause & exit /b 1)
if not exist node_modules (
  echo Installing dependencies...
  call npm install || (pause & exit /b 1)
)
rem Always rebuild so a "git pull" can never leave an old build running (takes a few seconds).
echo Building...
call npm run build || (echo BUILD FAILED & pause & exit /b 1)
rem --lan lets you open the GUI from other PCs on your network (the Studio plugin stays local-only).
rem Remove --lan below if you do not want that.
node packages\bridge\dist\index.js --lan %*
pause
