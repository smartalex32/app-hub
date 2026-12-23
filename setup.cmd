@echo off
rem Sets up App Hub on Windows. Safe to run again, for example after an update.
rem Takes the options of "hub setup", plus --install-node as the first one to install Node.js without asking.
setlocal
cd /d "%~dp0"

set "INSTALL="
if "%~1"=="--install-node" (
  set "INSTALL=y"
  shift
)

call :goodnode && goto ready
echo App Hub needs Node.js 22 or later.
where winget >nul 2>nul || goto missing
if not defined INSTALL set /p "INSTALL=Install it with winget now? [y/N] "
if /i not "%INSTALL%"=="y" goto missing
winget install --exact --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
set "PATH=%ProgramFiles%\nodejs;%PATH%"
call :goodnode && goto ready

:missing
echo Install it from https://nodejs.org, open a new terminal and run setup.cmd again.
exit /b 1

:ready
call hub.cmd setup %1 %2 %3 %4 %5 %6 %7 %8 %9
exit /b %errorlevel%

:goodnode
node -e "process.exit(+process.versions.node.split('.')[0] < 22 ? 1 : 0)" >nul 2>nul
exit /b %errorlevel%
