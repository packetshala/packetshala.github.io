@echo off
rem Rebuild PacketShala.exe (only needed after changing the code; the release already contains PacketShala.exe).
rem Needs Python 3.10+ on PATH. The UI must be built first (frontend\dist, see BUILD_FRONTEND.bat).
setlocal
cd /d "%~dp0"
if not exist "frontend\dist\index.html" (
  echo [ERROR] frontend\dist is missing. Run BUILD_FRONTEND.bat first.
  pause & exit /b 1
)
python -m pip install --disable-pip-version-check -q -r backend\requirements.txt pyinstaller pywebview || (pause & exit /b 1)
python -m PyInstaller --noconfirm --clean --onefile --windowed --name PacketShala ^
  --icon backend\packaging\packetshala.ico --version-file backend\packaging\version_info.txt ^
  --paths backend --hidden-import app.main --hidden-import app.desktop --hidden-import app.assistant --hidden-import app.gemini --collect-submodules uvicorn ^
  --collect-submodules anthropic --collect-submodules httpx2 --collect-data anthropic ^
  --collect-all webview --collect-all clr_loader --collect-all pythonnet ^
  --add-data "%CD%\frontend\dist;frontend\dist" ^
  --distpath . --workpath build\exe --specpath build\exe backend\packetshala_launcher.py
echo.
echo Done: PacketShala.exe
pause
