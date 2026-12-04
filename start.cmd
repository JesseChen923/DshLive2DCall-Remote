@ECHO OFF
REM 双击启动（Windows）：插件 + 通话窗口。
REM 需要 Node 20+ 在 PATH 里，或设置 NODE_EXE 指向 node.exe。
SETLOCAL
CD /D "%~dp0"

IF NOT "%NODE_EXE%"=="" GOTO RUN
WHERE node >NUL 2>NUL
IF ERRORLEVEL 1 (
  ECHO 找不到 node.exe。装 Node.js 20+，或设置 NODE_EXE 指向 node.exe。
  PAUSE
  EXIT /B 1
)
SET "NODE_EXE=node"

:RUN
"%NODE_EXE%" "%~dp0scripts\start.mjs" %*
IF ERRORLEVEL 1 PAUSE
ENDLOCAL
