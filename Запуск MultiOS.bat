@echo off
chcp 65001 >nul
cd /d "%~dp0"
where python >nul 2>nul
if errorlevel 1 (
  echo Python не найден. Установите Python и выполните: pip install pywebview
  pause
  exit /b 1
)
python -c "import webview" 2>nul
if errorlevel 1 (
  echo Устанавливаю pywebview...
  python -m pip install pywebview
)
python app.py
pause