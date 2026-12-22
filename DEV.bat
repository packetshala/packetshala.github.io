@echo off
rem Developer mode: backend with auto-reload on :8000 and the Vite dev server on :5173
rem (hot reload of the React code). Run START.bat once first to create backend\.venv.
cd /d "%~dp0"
if not exist "backend\.venv\Scripts\python.exe" (echo Run START.bat once first. & pause & exit /b 1)
start "PacketShala backend" cmd /k ""backend\.venv\Scripts\python.exe" -m uvicorn app.main:app --app-dir backend --reload --reload-dir backend --port 8000"
cd frontend
if not exist node_modules call npm install
start "" http://localhost:5173
call npm run dev
