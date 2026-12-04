/* 遮罩层定位
   ?dump=1         打印可疑参数（mask/nose/cheek/blush/mouth/eye 等）的当前值
   ?zero=ParamXxx  把指定参数每帧强制设为 0
   ?hideRange=a-b  隐藏索引区间内的 drawable
   ?hide=IDX       隐藏单个 drawable
*/
(function () {
  const q = new URLSearchParams(location.search)
  const dump = q.has('dump')
  const zero = q.get('zero') || null
  const range = q.get('hideRange')
  let from = -1
  let to = -1
  if (range && range.indexOf('-') > 0) {
    from = Number(range.split('-')[0])
    to = Number(range.split('-')[1])
  }
  const hideIdx = q.has('hide') ? Number(q.get('hide')) : null
  let done = false
  let zeroId = null

  const timer = setInterval(function () {
    if (done) return
    const app = window.__l2d
    if (!app || !app._model) return
    done = true
    clearInterval(timer)
    const model = app._model

    if (range) {
      const orig = model.getDrawableOpacity.bind(model)
      model.getDrawableOpacity = function (i) {
        if (i >= from && i <= to) return 0
        if (hideIdx !== null && i === hideIdx) return 0
        return orig(i)
      }
      // 同时关掉动态可见标记（渲染器真正读的可能是它）
      const origVis = model.getDrawableDynamicFlagIsVisible.bind(model)
      model.getDrawableDynamicFlagIsVisible = function (i) {
        if (i >= from && i <= to) return false
        return origVis(i)
      }
    }

    try {
      if (dump) {
        const ids = model.getParameterCount ? [] : []
        const count = model.getParameterCount()
        const out = []
        for (let i = 0; i < count; i++) {
          const id = model.getParameterId(i).getString()
          if (/mask|nose|cheek|blush|mouth|face|tear|sweat/i.test(id)) {
            out.push(id + '=' + model.getParameterValueByIndex(i).toFixed(3))
          }
        }
        console.log('[dump] ' + out.join(' | '))
      }
      if (zero) {
        // 每帧结尾重置
        const core = model
        const origUpdate = core.update.bind(core)
        core.update = function () {
          origUpdate()
          try {
            core.setParameterValueById(zero, 0)
          } catch (e) {}
        }
        console.log('[zero] ' + zero)
      }
    } catch (e) {
      console.log('[probe] err ' + e.message)
    }
  }, 400)
})()
