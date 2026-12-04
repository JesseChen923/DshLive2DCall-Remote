<#
.SYNOPSIS
  把 Node / Electron / 依赖 / 模型 打进 runtime\，生成可以直接拷给别人的便携目录。

.DESCRIPTION
  打包后目录结构：
    runtime\node\node.exe          便携 Node（20+）
    runtime\electron\*.exe|dll...  便携 Electron
    node_modules\ws\               唯一依赖
    models\<名字>\                  模型（可用 -SkipModels 跳过）
    启动.cmd                       生成的双击入口

  打完之后整个文件夹可以拷到任何 Windows 机器，双击「启动.cmd」即可，不用装 Node/Electron。

  注意：runtime\ 和 models\ 都在 .gitignore 里，不会进仓库；模型通常也不允许再分发，
  所以便携包请只私下传，别公开下载。

.PARAMETER ElectronPath
  electron.exe 路径。不给就依次找：runtime\electron\electron.exe → node_modules\electron\dist\electron.exe
  → DSH 的 ~/.dsh/surfcore/runtime/electron-*\electron.exe。

.PARAMETER NodePath
  node.exe 路径。不给就用 PATH 里的 node（需要 20+）。

.PARAMETER SkipModels
  不把 models\ 打进去（想减小体积，或模型有单独的分发限制）。

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\pack-portable.ps1
#>
[CmdletBinding()]
param(
  [string]$ElectronPath = '',
  [string]$NodePath = '',
  [switch]$SkipModels
)

$ErrorActionPreference = 'Stop'
$ROOT = Split-Path -Parent $PSScriptRoot
$RUNTIME = Join-Path $ROOT 'runtime'

function Info($msg) { Write-Host "  $msg" }
function Step($msg) { Write-Host "`n== $msg" -ForegroundColor Cyan }
function Die($msg) { Write-Host "`n✗ $msg" -ForegroundColor Red; exit 1 }
function DirSize($path) {
  if (-not (Test-Path $path)) { return 0 }
  return (Get-ChildItem $path -Recurse -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum
}
function MB($bytes) { return '{0:N1} MB' -f ($bytes / 1MB) }

Write-Host "DshLive2DCall-Remote · 便携打包" -ForegroundColor White
Info "项目目录：$ROOT"

# ---------- 1. Node ----------
Step '1/5 找 Node'
$nodeExe = ''
$candidates = @()
if ($NodePath) { $candidates += $NodePath }
if ($env:NODE_EXE) { $candidates += $env:NODE_EXE }
$onPath = Get-Command node -ErrorAction SilentlyContinue
if ($onPath) { $candidates += $onPath.Source }
# 常见安装位置：本机没把 node 加进 PATH 时也能找到
if ($env:ProgramFiles) { $candidates += (Join-Path $env:ProgramFiles 'nodejs\node.exe') }
if (${env:ProgramFiles(x86)}) { $candidates += (Join-Path ${env:ProgramFiles(x86)} 'nodejs\node.exe') }
$guessHome = if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path $env:USERPROFILE '.dsh' }
$guessRt = Join-Path $guessHome 'dsh-runtimes'
if (Test-Path $guessRt) {
  $candidates += (Get-ChildItem $guessRt -Directory -ErrorAction SilentlyContinue |
    ForEach-Object { Join-Path $_.FullName 'dependencies\node\bin\node.exe' })
}
foreach ($c in $candidates) {
  if ($c -and (Test-Path $c)) { $nodeExe = (Resolve-Path $c).Path; break }
}
if (-not $nodeExe) { Die '找不到 node.exe。装 Node.js 20+，或用 -NodePath 指定。' }
$nodeVersion = & $nodeExe -v
if ([int]($nodeVersion.TrimStart('v').Split('.')[0]) -lt 20) { Die "Node 版本太低（$nodeVersion），需要 20+。" }
Info "node: $nodeExe ($nodeVersion)"

# ---------- 2. Electron ----------
Step '2/5 找 Electron'
$electronExe = ''
$ec = @()
if ($ElectronPath) { $ec += $ElectronPath }
if ($env:VC_ELECTRON) { $ec += $env:VC_ELECTRON }
$ec += (Join-Path $RUNTIME 'electron\electron.exe')
$ec += (Join-Path $ROOT 'node_modules\electron\dist\electron.exe')
$dshHome = if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path $env:USERPROFILE '.dsh' }
$dshRuntime = Join-Path $dshHome 'surfcore\runtime'
if (Test-Path $dshRuntime) {
  $ec += (Get-ChildItem $dshRuntime -Directory -Filter 'electron-*' -ErrorAction SilentlyContinue |
    ForEach-Object { Join-Path $_.FullName 'electron.exe' })
}
foreach ($c in $ec) {
  if ($c -and (Test-Path $c)) { $electronExe = (Resolve-Path $c).Path; break }
}
if (-not $electronExe) { Die '找不到 electron.exe。npm i -D electron，或用 -ElectronPath 指定。' }
Info "electron: $electronExe"

# ---------- 3. 拷 Node ----------
Step '3/5 打 Node'
New-Item -ItemType Directory -Force -Path (Join-Path $RUNTIME 'node') | Out-Null
Copy-Item $nodeExe (Join-Path $RUNTIME 'node\node.exe') -Force
Info "runtime\node\node.exe"

# ---------- 4. 拷 Electron ----------
Step '4/5 打 Electron（整目录，可能 200 MB+）'
$electronDir = Split-Path -Parent $electronExe
$electronDst = Join-Path $RUNTIME 'electron'
$rc = Start-Process robocopy -ArgumentList @(
  "`"$electronDir`"", "`"$electronDst`"", '/E', '/NFL', '/NDL', '/NJH', '/NJS', '/NP'
) -Wait -PassThru -NoNewWindow
if ($rc.ExitCode -ge 8) { Die "robocopy 失败（exit $($rc.ExitCode)）" }
Info "runtime\electron\  $((MB (DirSize $electronDst)))"

# ---------- 5. 依赖 / 模型 / 启动器 ----------
Step '5/5 依赖 · 模型 · 启动器'
$ws = Join-Path $ROOT 'node_modules\ws'
if (Test-Path $ws) {
  Info "node_modules\ws 已在位"
} else {
  Write-Host '  ! 没有 node_modules\ws：先 npm install，否则语音/远程用不了' -ForegroundColor Yellow
}

if ($SkipModels) {
  Info '跳过 models\（-SkipModels）'
} else {
  $models = Join-Path $ROOT 'models'
  $count = @(Get-ChildItem $models -Directory -ErrorAction SilentlyContinue).Count
  if ($count -eq 0) {
    Write-Host '  ! models\ 里没有模型，别人拿到也只会看到提示层' -ForegroundColor Yellow
  } else {
    Info "models\  $count 套，$((MB (DirSize $models)))"
  }
}

$launcher = @'
@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "NODE_EXE=%~dp0runtime\node\node.exe"
if not exist "%NODE_EXE%" (
  echo 缺少 runtime\node\node.exe —— 请先在开发机上跑 scripts\pack-portable.ps1
  pause
  exit /b 1
)
"%NODE_EXE%" "%~dp0scripts\start.mjs" %*
if errorlevel 1 pause
'@
$launcherPath = Join-Path $ROOT '启动.cmd'
[IO.File]::WriteAllText($launcherPath, $launcher.Replace("`r`n", "`n").Replace("`n", "`r`n"), (New-Object System.Text.UTF8Encoding($true)))
Info '启动.cmd'

$total = (DirSize $RUNTIME) + (DirSize (Join-Path $ROOT 'node_modules'))
if (-not $SkipModels) { $total += (DirSize (Join-Path $ROOT 'models')) }
Write-Host "`n✓ 便携版就绪：$ROOT" -ForegroundColor Green
Write-Host "  体积约 $(MB $total)（runtime + node_modules$(if ($SkipModels) { '' } else { ' + models' })）"
Write-Host "  拷给别人后，对方双击「启动.cmd」即可；模型许可自行确认。"
Write-Host "  注意：runtime\ 与 models\ 都在 .gitignore 里，不会进仓库。"
