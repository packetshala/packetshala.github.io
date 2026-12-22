@echo off
rem Runs all automated tests (simulator engine, labs, troubleshooting, office scenarios, API).
cd /d "%~dp0"
echo === Backend API tests ===
"backend\.venv\Scripts\python.exe" -m pip install -q -r backend\requirements-dev.txt
"backend\.venv\Scripts\python.exe" -m pytest -q backend\tests
echo.
echo === Frontend / simulator tests ===
cd frontend
if not exist node_modules call npm install
call npm test
pause
