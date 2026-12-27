@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title MeowMV

rem Prefer a portable Node.js placed next to the app, then PATH, then default install locations.
set "NODE_EXE="
if exist "%~dp0node\node.exe" set "NODE_EXE=%~dp0node\node.exe"
if not defined NODE_EXE if exist "%~dp0node-v24.24.0-win-x64\node.exe" set "NODE_EXE=%~dp0node-v24.24.0-win-x64\node.exe"
if not defined NODE_EXE (
  for /f "delims=" %%I in ('where node 2^>nul') do if not defined NODE_EXE set "NODE_EXE=%%I"
)
if not defined NODE_EXE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE_EXE if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "NODE_EXE=%LOCALAPPDATA%\Programs\nodejs\node.exe"
if not defined NODE_EXE goto no_node

"%NODE_EXE%" server.js
if errorlevel 1 goto failed
exit /b 0

:no_node
echo.
echo Node.js not found. Please install Node.js 20 or newer first.
echo The runtime package includes node-v24.24.0-x64.msi (or use the portable zip):
echo https://nodejs.org/
echo Portable option: extract the official Node zip to .\node\ next to this file.
echo.
pause
exit /b 1

:failed
echo.
echo Server exited with an error. See the message above.
echo.
pause
exit /b 1
