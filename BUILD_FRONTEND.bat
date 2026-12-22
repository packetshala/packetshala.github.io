@echo off
rem Rebuilds the user interface (frontend\dist). Only needed after you change
rem the frontend source code. Requires Node.js 20+ (https://nodejs.org).
cd /d "%~dp0frontend"
where npm >nul 2>&1 || (echo [ERROR] Node.js / npm not found. Install Node.js LTS from https://nodejs.org & pause & exit /b 1)
if not exist node_modules (
  echo Installing frontend packages ...
  call npm install || (echo [ERROR] npm install failed & pause & exit /b 1)
)
echo Building ...
call npm run build || (echo [ERROR] build failed & pause & exit /b 1)
echo.
echo Done. Start PacketShala with START.bat
pause
