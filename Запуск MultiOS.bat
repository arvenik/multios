@echo off
setlocal
cd /d "%~dp0"
where python >nul 2>nul
if errorlevel 1 (
  echo Python not found. Install Python 3, then run: pip install pywebview
  pause
  exit /b 1
)
python -c "import webview" 2>nul
if errorlevel 1 (
  echo Installing pywebview...
  python -m pip install pywebview
)
python app.py
if errorlevel 1 pause
endlocal
