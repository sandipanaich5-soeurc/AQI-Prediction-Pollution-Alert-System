@echo off
setlocal EnableExtensions DisableDelayedExpansion
pushd "%~dp0" || (
    echo Could not open the AQI project folder.
    exit /b 1
)

set "AQI_PYTHON=.venv\Scripts\python.exe"
if not exist ".venv\pyvenv.cfg" goto setup
if not exist "%AQI_PYTHON%" goto setup

echo Starting the AQI dashboard at http://127.0.0.1:12002/
"%AQI_PYTHON%" -E -m uvicorn server:app --host 127.0.0.1 --port 12002 --log-level info
set "AQI_EXIT=%ERRORLEVEL%"
popd
exit /b %AQI_EXIT%

:setup
echo The project virtual environment is missing or incomplete.
echo Open PowerShell in the folder containing START.bat and run:
echo   py -3.14 -m venv .venv
echo   .\.venv\Scripts\python.exe -m pip install -r requirements.txt
echo   .\START.bat
echo See README.md for prerequisites and live data setup.
popd
timeout /t 15 2>nul
exit /b 1
