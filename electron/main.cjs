// Electron 24 只支持 CommonJS 主进程，所以这里是 .cjs。
const { app, BrowserWindow, ipcMain, shell, screen } = require('electron')
const http = require('node:http')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')

// 这台机器上 Chromium 沙箱起不来（surfcore 桌宠同样处理），开发模式统一关掉。
// 没有可用 GPU 时必须让 ANGLE 走 SwiftShader，否则 WebGL 不可用（Live2D 不显示）。
app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-gpu-sandbox')
// 默认优先走硬件 GPU：强制 SwiftShader 会把 Live2D 压到 ~6fps，模型放大后更糊更卡。
// 只有 VC_SOFT=1 时才强制软件渲染（远程桌面 / 显卡不可用时用 启动-软件渲染.cmd）。
if (process.env.VC_SOFT === '1') {
  app.commandLine.appendSwitch('use-angle', 'swiftshader')
  app.commandLine.appendSwitch('disable-gpu-compositing')
}
// 硬件初始化失败时允许回退到 SwiftShader，保证 WebGL 不空
app.commandLine.appendSwitch('enable-unsafe-swiftshader')
app.commandLine.appendSwitch('ignore-gpu-blocklist')
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')

// Chromium 把用户数据写到 %TEMP% 会因 ACL 报“拒绝访问”，挪到程序目录（F 盘也可写）。
try {
  app.setPath('userData', path.join(ROOT, '.userdata'))
  app.setPath('crashDumps', path.join(ROOT, '.userdata', 'crashes'))
} catch {}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.moc3': 'application/octet-stream',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
}

/** 模型目录：models/<dir>/ 里必须有 <dir>.model3.json（官方示例按目录名取 JSON）。 */
const MODELS_DIR = path.join(ROOT, 'models')

function scanModels() {
  let entries = []
  try {
    entries = fs.readdirSync(MODELS_DIR, { withFileTypes: true })
  } catch {
    return []
  }
  const models = []
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    const file = path.join(MODELS_DIR, entry.name, `${entry.name}.model3.json`)
    try {
      if (!fs.statSync(file).isFile()) continue
    } catch {
      continue
    }
    models.push({ id: entry.name, name: entry.name, url: `/models/${encodeURIComponent(entry.name)}/${encodeURIComponent(entry.name)}.model3.json` })
  }
  models.sort((a, b) => a.id.localeCompare(b.id))
  return models
}

/**
 * 本地静态服务：避免 file:// 下 Chromium 拦截 XHR（模型 moc3/贴图读不进来）。
 *   /            → app/
 *   /models/...  → models/（Live2D 模型，自带 CSP 无关）
 */
function startStaticServer() {
  const server = http.createServer((req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      let pathname = decodeURIComponent(url.pathname)

      // 模型清单：给设置页/首启用，免令牌（只暴露目录名）
      if (pathname === '/api/models') {
        const body = JSON.stringify({ models: scanModels() })
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(body)
        return
      }

      if (pathname === '/') pathname = '/index.html'
      let base = path.join(ROOT, 'app')
      let rel = pathname
      if (pathname.startsWith('/models/')) {
        base = MODELS_DIR
        rel = pathname.slice('/models'.length)
      }
      const file = path.join(base, rel)
      const resolved = path.resolve(file)
      if (!resolved.startsWith(path.resolve(base) + path.sep) && resolved !== path.resolve(base)) {
        res.writeHead(403).end('forbidden')
        return
      }
      fs.readFile(resolved, (error, data) => {
        if (error) {
          console.log('[static] 404', req.url)
          res.writeHead(404).end('not found')
          return
        }
        res.writeHead(200, {
          'content-type': MIME[path.extname(resolved).toLowerCase()] || 'application/octet-stream',
          'cache-control': 'no-store',
        })
        res.end(data)
      })
    } catch {
      res.writeHead(500).end('error')
    }
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }))
  })
}

function readConfig() {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'))
  } catch {
    return {}
  }
}

function hostPort() {
  return Number(readConfig().port || process.env.LIVE2D_CALL_PORT || 4123)
}

function hostCandidates() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  const list = [process.env.VC_HOST_FILE, path.join(ROOT, '.state', 'host.json'), path.join(home, 'live2d-call', 'host.json')]
  return list.filter(Boolean)
}

function readHostRecord() {
  for (const file of hostCandidates()) {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (raw?.token) return { baseUrl: `http://127.0.0.1:${hostPort()}`, token: raw.token, file }
    } catch {}
  }
  return { baseUrl: `http://127.0.0.1:${hostPort()}`, token: '', file: hostCandidates()[0] }
}

let win = null
let staticServer = null
let cursorTimer = null

async function createWindow() {
  const work = screen.getPrimaryDisplay().workAreaSize
  const { width, height } = work
  const { server, port } = await startStaticServer()
  staticServer = server

  win = new BrowserWindow({
    width: 420,
    height: 620,
    minWidth: 340,
    minHeight: 520,
    x: Math.max(0, Math.round((width - 420) / 2)),
    y: 40,
    frame: false,
    transparent: false,
    resizable: true,
    hasShadow: true,
    alwaysOnTop: true,
    skipTaskbar: false,
    backgroundColor: '#0b0d12',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  })

  win.loadURL(`http://127.0.0.1:${port}/${process.env.VC_QUERY || ''}`)
  win.once('ready-to-show', () => {
    win.show()
    win.setAlwaysOnTop(true, 'screen-saver')
    win.moveTop()
    win.focus()
    if (process.env.VC_FULLSCREEN === '1') win.setFullScreen(true)
  })
  win.on('closed', () => {
    win = null
    try {
      staticServer?.close()
    } catch {}
  })

  win.webContents.on('before-input-event', (_e, input) => {
    if (input.type !== 'keyDown') return
    if (input.key === 'F12') win.webContents.toggleDevTools()
    if (input.key === 'F11') win.setFullScreen(!win.isFullScreen())
    if (input.key === 'Escape' && win.isFullScreen()) win.setFullScreen(false)
  })

  // 全局光标：鼠标不在窗口上也能跟随（全屏/多显示器都按屏幕坐标归一化）
  if (cursorTimer) clearInterval(cursorTimer)
  cursorTimer = setInterval(() => {
    if (!win || win.isDestroyed()) return
    try {
      const pt = screen.getCursorScreenPoint()
      const display = screen.getDisplayNearestPoint(pt)
      const { x, y, width, height } = display.bounds
      const nx = ((pt.x - x) / width) * 2 - 1
      const ny = ((pt.y - y) / height) * 2 - 1
      win.webContents.send('cursor', {
        x: Math.max(-1, Math.min(1, nx)),
        y: Math.max(-1, Math.min(1, ny)),
        fullscreen: win.isFullScreen(),
      })
    } catch {}
  }, 33)

  // 调试/验证：VC_SHOT=<png 路径> 截图后退出
  if (process.env.VC_SHOT) {
    const delay = Number(process.env.VC_SHOT_DELAY || 9000)
    win.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        try {
          const image = await win.webContents.capturePage()
          fs.mkdirSync(path.dirname(process.env.VC_SHOT), { recursive: true })
          fs.writeFileSync(process.env.VC_SHOT, image.toPNG())
          console.log('[shot] saved', process.env.VC_SHOT)
        } catch (error) {
          console.error('[shot] failed', error)
        }
        app.quit()
      }, delay)
    })
  }
}

ipcMain.handle('app:host-record', () => readHostRecord())
ipcMain.handle('app:window', (_e, action) => {
  if (!win) return
  if (action === 'minimize') win.minimize()
  if (action === 'close') win.close()
  if (action === 'toggle-max') (win.isMaximized() ? win.unmaximize() : win.maximize())
  if (action === 'fullscreen') {
    win.setFullScreen(true)
    return true
  }
  if (action === 'exit-fullscreen') {
    win.setFullScreen(false)
    return false
  }
  if (action === 'toggle-fullscreen') {
    win.setFullScreen(!win.isFullScreen())
    return win.isFullScreen()
  }
})
const REMOTE_CLIENT_FILE = path.join(ROOT, '.state', 'remote-client.json')
ipcMain.handle('app:host-tokens', () => {
  const out = []
  for (const file of hostCandidates()) {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (raw?.token) out.push({ file, token: raw.token })
    } catch {}
  }
  return out
})

ipcMain.handle('app:config', () => {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'))
  } catch {
    return {}
  }
})

ipcMain.handle('remote:load', () => {
  try {
    return JSON.parse(fs.readFileSync(REMOTE_CLIENT_FILE, 'utf8'))
  } catch {
    return null
  }
})
ipcMain.handle('remote:save', (_e, data) => {
  try {
    fs.mkdirSync(path.dirname(REMOTE_CLIENT_FILE), { recursive: true })
    fs.writeFileSync(REMOTE_CLIENT_FILE, JSON.stringify(data, null, 2))
    return true
  } catch {
    return false
  }
})
ipcMain.handle('remote:clear', () => {
  try {
    fs.unlinkSync(REMOTE_CLIENT_FILE)
  } catch {}
  return true
})

ipcMain.handle('app:open-external', (_e, url) => {
  if (/^https?:\/\//i.test(String(url))) shell.openExternal(url)
})

app.whenReady().then(createWindow)
app.on('window-all-closed', () => app.quit())
app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow()
})