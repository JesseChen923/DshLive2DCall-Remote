@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"
title VideoCall launcher

rem Force software rendering (SwiftShader) - use this if the window is blank / WebGL fails
set "VC_SOFT=1"

set "NODE="
if exist "%~dp0runtime\node\node.exe" set "NODE=%~dp0runtime\node\node.exe"

rem 1) config.json -> nodePath
if defined NODE goto gotNode
for /f "usebackq delims=" %%p in (`powershell -NoProfile -Command "try{(Get-Content -Raw config.json ^| ConvertFrom-Json).nodePath}catch{}" 2^>nul`) do (
  if exist "%%p" set "NODE=%%p"
)

rem 2) PATH
if not defined NODE (
  for /f "delims=" %%i in ('where node 2^>nul') do if not defined NODE set "NODE=%%i"
)

rem 3) DSH runtimes
if not defined NODE (
  for /d %%d in ("%USERPROFILE%\.dsh\dsh-runtimes\*") do if exist "%%d\dependencies\node\bin\node.exe" set "NODE=%%d\dependencies\node\bin\node.exe"
)

:gotNode
if not defined NODE (
  echo [ERROR] Node.js not found.
  echo   Install Node.js 18+ or put its full path into config.json "nodePath".
  echo.
  pause
  exit /b 1
)

echo Using Node: !NODE!
echo Starting...
"!NODE!" scripts\start.mjs
set "CODE=%ERRORLEVEL%"
echo.
echo [exit code %CODE%]
if not "%CODE%"=="0" pause