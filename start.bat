@echo off
setlocal
cd /d "%~dp0"
title Rewrapped
set "VPY=.venv\Scripts\python.exe"

rem Already set up? Start right away.
if exist "%VPY%" (
  "%VPY%" -c "import fastapi, uvicorn, pandas, pykakasi" >nul 2>nul && goto run
  echo Finishing setup...
  goto install
)

echo.
echo  Setting up Rewrapped for the first time. This takes a minute or two...
echo.
where uv >nul 2>nul
if not errorlevel 1 (
  uv venv .venv --python 3.12 || goto fail
  goto install
)
set "PY="
py -3 -c "import sys; sys.exit(sys.version_info < (3, 11))" >nul 2>nul && set "PY=py -3"
if not defined PY python -c "import sys; sys.exit(sys.version_info < (3, 11))" >nul 2>nul && set "PY=python"
if not defined PY goto nopython
%PY% -m venv .venv || goto fail

:install
where uv >nul 2>nul
if not errorlevel 1 (
  uv pip install --python "%VPY%" -r requirements.txt || goto fail
  goto run
)
"%VPY%" -m pip --version >nul 2>nul || "%VPY%" -m ensurepip --upgrade >nul 2>nul
"%VPY%" -m pip install --disable-pip-version-check -q -r requirements.txt || goto fail

:run
"%VPY%" rewrapped.py %*
if errorlevel 1 goto fail
goto :eof

:nopython
echo  Rewrapped needs Python 3.11 or newer, and it isn't installed yet.
echo.
echo  1. Get it from https://www.python.org/downloads/
echo     (on the first installer screen, tick "Add python.exe to PATH")
echo  2. Then double-click start.bat again.
echo.
start "" https://www.python.org/downloads/
pause
exit /b 1

:fail
echo.
echo  Something went wrong above. If it mentions the internet, check your
echo  connection and try again. Otherwise see Troubleshooting in README.md.
pause
exit /b 1
