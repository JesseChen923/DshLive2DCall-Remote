/* Live2D 舞台：外包官方 Cubism 5 SDK（跑在 iframe 里）。
   旧方案 pixi-live2d-display 只有 Cubism 4 框架，会把 moc3 v5 的遮罩画成黑块；
   现在改用 Live2D 官方 SDK for Web 5-r.4，遮罩/混合按官方实现走。 */
(function () {
  class Live2DStage {
    constructor() {
      this.frame = null
      this.ready = false
      this.mouth = 0
      this.speaking = false
      this.onReady = null
      this._listener = (e) => {
        const d = e.data || {}
        if (d.type === 'l2d-ready') {
          this.ready = true
          this.onReady?.()
        }
        if (d.type === 'l2d-error') console.error('[live2d]', d.message)
      }
      window.addEventListener('message', this._listener)
    }

    /**
     * 启动内嵌的官方 Cubism 5 渲染页。
     * modelUrl 形如 `/models/<dir>/<dir>.model3.json`（也接受纯目录名）。
     * 目录里的 JSON 名必须和目录名一致 —— 这是官方示例的取法。
     */
    async load(canvasOrFrame, modelUrl) {
      const host = canvasOrFrame?.parentElement || document.querySelector('.stage')
      const dir = String(modelUrl || '').match(/^\/models\/([^/]+)\//)?.[1]
        || String(modelUrl || '').replace(/\/+$/, '').split('/').pop()?.replace(/\.model3\.json$/i, '')
        || ''
      const frame = document.createElement('iframe')
      frame.src = '/sample/index.html' + (dir ? '?model=' + encodeURIComponent(dir) : '')
      frame.setAttribute('allowtransparency', 'true')
      frame.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0;background:transparent'
      host.appendChild(frame)
      this.frame = frame

      await new Promise((resolve) => {
        let done = false
        const finish = () => {
          if (done) return
          done = true
          this.onReady = null
          resolve()
        }
        this.onReady = finish
        setTimeout(finish, 15000)
      })
      // 首帧可能还没收到，就绪后补发一次当前取景
      this.post({ type: 'framing', mode: this.framing || 'half' })
      return null
    }

    post(msg) {
      try {
        this.frame?.contentWindow?.postMessage(msg, '*')
      } catch {}
    }

    setMouth(v) {
      this.mouth = Math.max(0, Math.min(1, v))
      this.post({ type: 'mouth', v: this.mouth })
    }

    /** 鼠标跟随：x/y 归一化到 -1..1 */
    setFocus(x, y) {
      this.post({ type: 'focus', x: Number(x) || 0, y: Number(y) || 0 })
    }

    /** 取景：full | half | close */
    setFraming(mode) {
      this.framing = mode || 'half'
      this.post({ type: 'framing', mode: this.framing })
    }


    setSpeaking(on) {
      this.speaking = Boolean(on)
      if (!on) this.setMouth(0)
    }

    destroy() {
      window.removeEventListener('message', this._listener)
      try {
        this.frame?.remove()
      } catch {}
      this.frame = null
      this.ready = false
    }
  }

  window.Live2DStage = Live2DStage
})()
