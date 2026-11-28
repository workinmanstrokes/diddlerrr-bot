@echo off
setlocal
cd /d "%~dp0"
title Diddlerrr Bot

where node >nul 2>&1
if errorlevel 1 goto missing_node

node -e "const [major,minor]=process.versions.node.split('.').map(Number); if(!(major>22||(major===22&&minor>=5))) process.exit(1)"
if errorlevel 1 goto old_node

if not exist "node_modules\vite\package.json" (
  echo.
  echo Installing dependencies. This does not need Visual Studio or any other build tools.
  echo.
  call npm install
  if errorlevel 1 goto install_failed
)

call npm start
if errorlevel 1 goto start_failed

echo.
echo Diddlerrr has stopped.
echo.
pause
exit /b 0

:missing_node
echo.
echo Node.js 22.5 or newer is required, and this window cannot find node.
echo Install it from https://nodejs.org
echo Then close this window and run start.bat again.
echo.
pause
exit /b 1

:old_node
echo.
echo Diddlerrr needs Node.js 22.5 or newer.
echo This machine has:
node -v
echo.
echo The database is Node's built-in SQLite, which shipped in 22.5.
echo Install a newer Node.js from https://nodejs.org
echo Then close this window and run start.bat again.
echo.
pause
exit /b 1

:install_failed
echo.
echo npm install failed. The messages above are the reason.
echo You do not need Visual Studio. If node_modules is half-installed, delete that folder and run start.bat again.
echo.
pause
exit /b 1

:start_failed
echo.
echo Diddlerrr stopped because of an error. The messages above are the reason.
echo.
pause
exit /b 1
