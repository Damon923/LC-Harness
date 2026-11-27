@echo off
setlocal EnableExtensions
cd /d "%~dp0"

set "LC_URL=http://127.0.0.1:4317"
set "NODE_EXE=%~dp0runtime\node.exe"
set "OPEN_FLAG=--open"
if /I "%~1"=="--no-open" set "OPEN_FLAG="

title LC Harness Portable

powershell -NoProfile -Command "try { $r = Invoke-RestMethod 'http://127.0.0.1:4317/api/health' -TimeoutSec 1; if ($r.name -eq 'LC Harness') { exit 0 } } catch {}; exit 1" >nul 2>&1
if not errorlevel 1 (
  echo LC Harness is already running. Opening the app...
  start "" "%LC_URL%"
  exit /b 0
)

if exist "%NODE_EXE%" goto node_ready

where.exe node.exe >nul 2>&1
if errorlevel 1 goto node_missing
set "NODE_EXE=node.exe"
goto node_ready

:node_missing
echo.
echo Node runtime was not found.
echo Extract the complete ZIP and keep the runtime folder.
echo.
pause
exit /b 1

:node_ready
echo.
echo   LC HARNESS
echo   Starting local service...
echo   URL: %LC_URL%
echo.
echo   Keep this window open while using LC Harness.
echo   Close this window to stop the service.
echo.

"%NODE_EXE%" "%~dp0bin\lc-harness.mjs" --host 127.0.0.1 --port 4317 --workspace "%CD%" %OPEN_FLAG%

echo.
echo LC Harness stopped.
pause
