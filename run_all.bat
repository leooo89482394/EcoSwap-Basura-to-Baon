@echo off
setlocal
cd /d "%~dp0"

where py >nul 2>nul
if errorlevel 1 (
  set PY=python
) else (
  set PY=py
)

if not exist ".venv\Scripts\python.exe" (
  %PY% -m venv .venv
  if errorlevel 1 goto :error
)

.venv\Scripts\python.exe -m pip install --upgrade pip
.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
if errorlevel 1 goto :error
.venv\Scripts\python.exe sync_shared.py
if errorlevel 1 goto :error

if not exist logs mkdir logs
start "EcoSwap API - 5000" /D "%~dp0backend" "%~dp0.venv\Scripts\python.exe" app.py
start "EcoSwap Student - 5001" /D "%~dp0" "%~dp0.venv\Scripts\python.exe" -m http.server 5001 --bind 127.0.0.1 --directory "%~dp0frontend\student"
start "EcoSwap Stall Owner - 5002" /D "%~dp0" "%~dp0.venv\Scripts\python.exe" -m http.server 5002 --bind 127.0.0.1 --directory "%~dp0frontend\stall-owner"
start "EcoSwap Point Manager - 5003" /D "%~dp0" "%~dp0.venv\Scripts\python.exe" -m http.server 5003 --bind 127.0.0.1 --directory "%~dp0frontend\point-manager"
start "EcoSwap Point Leader - 5004" /D "%~dp0" "%~dp0.venv\Scripts\python.exe" -m http.server 5004 --bind 127.0.0.1 --directory "%~dp0frontend\point-leader"

echo.
echo EcoSwap Canteen services launched.
echo API:           http://localhost:5000/api/health
echo Student:       http://localhost:5001
echo Stall Owner:   http://localhost:5002
echo Point Manager: http://localhost:5003
echo Point Leader:  http://localhost:5004
echo.
echo Close the five service windows to stop EcoSwap.
goto :eof

:error
echo.
echo Startup failed. Check that Python 3.10+ is installed and see the error above.
pause
exit /b 1
