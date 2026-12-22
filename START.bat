@echo off
setlocal EnableExtensions
title PacketShala - CCNA Practice and Simulation
cd /d "%~dp0"
if "%PACKETSHALA_PORT%"=="" set PACKETSHALA_PORT=8000
set URL=http://127.0.0.1:%PACKETSHALA_PORT%

echo ============================================================
echo   PacketShala - CCNA Networking Practice ^& Simulation Platform
echo ============================================================
echo.

rem ---- 1. Is PacketShala already running? Then just open the browser.
netstat -ano | findstr /R /C:":%PACKETSHALA_PORT% .*LISTENING" >nul 2>&1
if not errorlevel 1 (
  echo Port %PACKETSHALA_PORT% is already in use - PacketShala is probably running already.
  echo Opening %URL% ...
  start "" "%URL%"
  echo If the page does not load, another program uses port %PACKETSHALA_PORT%.
  echo Close it, or run:  set PACKETSHALA_PORT=8010 ^& START.bat
  timeout /t 8 >nul
  exit /b 0
)

rem ---- 2. Find Python 3.10+
set PY=
where py >nul 2>&1 && (py -3 -c "import sys; sys.exit(0 if sys.version_info>=(3,10) else 1)" >nul 2>&1 && set "PY=py -3")
if "%PY%"=="" (
  where python >nul 2>&1 && (python -c "import sys; sys.exit(0 if sys.version_info>=(3,10) else 1)" >nul 2>&1 && set "PY=python")
)
if "%PY%"=="" (
  echo [ERROR] Python 3.10 or newer was not found.
  echo.
  echo  1. Download Python from https://www.python.org/downloads/windows/
  echo  2. During setup TICK "Add python.exe to PATH"
  echo  3. Run START.bat again.
  echo.
  pause
  exit /b 1
)

rem ---- 3. Check the prebuilt frontend
if not exist "frontend\dist\index.html" (
  echo [ERROR] frontend\dist is missing - the user interface has not been built.
  echo Install Node.js LTS from https://nodejs.org and run BUILD_FRONTEND.bat once.
  echo.
  pause
  exit /b 1
)

rem ---- 4. Create the Python virtual environment on first run
if not exist "backend\.venv\Scripts\python.exe" (
  echo First start: creating Python environment in backend\.venv ...
  %PY% -m venv "backend\.venv"
  if errorlevel 1 (
    echo [ERROR] Could not create the virtual environment.
    pause
    exit /b 1
  )
)
if not exist "backend\.venv\installed.txt" (
  echo Installing backend packages ^(needs Internet once^) ...
  "backend\.venv\Scripts\python.exe" -m pip install --disable-pip-version-check -q -r "backend\requirements.txt"
  if errorlevel 1 (
    echo [ERROR] pip install failed. Check your Internet connection / proxy and try again.
    pause
    exit /b 1
  )
  echo ok> "backend\.venv\installed.txt"
)

rem ---- 5. Open the browser shortly after the server starts
start "" /min cmd /c "timeout /t 3 /nobreak >nul & start "" "%URL%""

echo.
echo PacketShala is running at %URL%
echo Your data is stored in backend\data\packetshala.db
echo Keep this window open while you practice. Close it (or press Ctrl+C) to stop PacketShala.
echo.
"backend\.venv\Scripts\python.exe" -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port %PACKETSHALA_PORT% --log-level warning
echo.
echo PacketShala has stopped.
pause
