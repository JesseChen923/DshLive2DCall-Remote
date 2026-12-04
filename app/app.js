/* 通话主逻辑：连接本机插件、Live2D 口型、摄像头、麦克风、本地 ASR、TTS 播放。 */
(function () {
  const $ = (id) => document.getElementById(id);
  const DEFAULT_BASE = 'http://127.0.0.1:4123';
  // 空 = 用 `/api/models` 扫到的那一个；也可以填 /models/<dir>/<dir>.model3.json
  const MODEL_DEFAULT = '';

  const state = {
    base: DEFAULT_BASE,
    token: '',
    ws: null,
    wsReady: false,
    hello: null,
    connected: false,
    speaking: false,
    muted: false,
    ttsOn: true,
    follow: true,
    framing: 'half',
    apiKey: '',
    mode: 'local',
    camOn: false,
    camStream: null,
    micStream: null,
    recCtx: null,
    recSource: null,
    recProcessor: null,
    recBuffers: [],
    recording: false,
    recStartedAt: 0,
    recSilenceSince: 0,
    heardSpeech: false,
    raf: 0,
    player: null,
  };

  const stage = new Live2DStage();

  /* ------------------------------ 基础 UI ------------------------------ */
  function toast(text, isError = false) {
    const el = $('toast');
    el.textContent = text;
    el.className = 'toast' + (isError ? ' err' : '');
    el.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => (el.hidden = true), isError ? 5200 : 2800);
  }

  function setConn(on, tag) {
    state.connected = on;
    const dot = $('connDot');
    dot.className = 'dot ' + (on ? 'on' : 'off');
    $('connTag').textContent = tag || (on ? '已连接' : '未连接');
  }

  function caption(name, text) {
    $('captionName').textContent = name || '她';
    $('captionText').textContent = text || '';
    $('caption').hidden = !text;
  }

  function pushTranscript(role, text) {
    const div = document.createElement('div');
    div.className = 'msg ' + (role === 'user' ? 'user' : 'assistant');
    div.textContent = text;
    const meta = document.createElement('span');
    meta.className = 'meta';
    meta.textContent = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
    div.appendChild(meta);
    $('transcript').appendChild(div);
    $('transcript').scrollTop = $('transcript').scrollHeight;
  }

  function nameOf() {
    return state.hello?.character?.name || '她';
  }

  /* ------------------------------ 网络 ------------------------------ */
  function api(path, { method = 'GET', body, headers = {}, timeout = 120000 } = {}) {
    const url = state.base.replace(/\/+$/, '') + path;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    return fetch(url, {
      method,
      headers: {
        authorization: 'Bearer ' + state.token,
        ...(body && !(body instanceof Blob) ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
      body: body instanceof Blob ? body : body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    })
      .then(async (res) => {
        const text = await res.text();
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {}
        if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
        return json;
      })
      .finally(() => clearTimeout(timer));
  }

  async function connect() {
    setConn(false, '连接中…');
    // 同机可能装了多份程序、令牌不同：把已知令牌都试一遍
    const tokens = [state.token];
    try {
      const list = await window.callHost?.hostTokens?.();
      for (const item of list || []) {
        if (item?.token && !tokens.includes(item.token)) tokens.push(item.token);
      }
    } catch {}
    try {
      let hello = null;
      let lastError = null;
      for (const tk of tokens.filter(Boolean)) {
        state.token = tk;
        try {
          hello = await api('/api/hello', { timeout: 8000 });
          $('inpToken').value = tk;
          break;
        } catch (error) {
          lastError = error;
        }
      }
      if (!hello) throw lastError || new Error('没有可用令牌');
      state.hello = hello;
      $('charName').textContent = hello.character?.name || '她';
      setConn(true, hello.capabilities?.tts ? '语音已就绪' : '文字模式');
      if (!hello.capabilities?.asr) $('btnMic').title = '本机没有可用 ASR，用文字输入';
      openWs();
      loadHistory();
    } catch (error) {
      if (/401|unauthorized|令牌|token/i.test(error.message) && window.callHost?.hostRecord) {
        try {
          const rec2 = await window.callHost.hostRecord();
          if (rec2?.token && rec2.token !== state.token) {
            state.token = rec2.token;
            $('inpToken').value = rec2.token;
            return connect();
          }
        } catch {}
      }
      setConn(false, '连接失败');
      const hint = /401|unauthorized|token/i.test(error.message)
        ? '（token 不对：可能本机已经有一份插件占着端口；或点设置→读取本机令牌）'
        : '';
      toast('连不上本机插件：' + error.message + hint, true);
    }
  }

  function openWs() {
    if (state.ws) {
      try {
        state.ws.close();
      } catch {}
      state.ws = null;
    }
    if (!state.token) return;
    const wsUrl = state.base.replace(/^http/, 'ws').replace(/\/+$/, '') + '/ws?token=' + encodeURIComponent(state.token);
    let backoff = 1000;
    const open = () => {
      const ws = new WebSocket(wsUrl);
      state.ws = ws;
      ws.onopen = () => {
        state.wsReady = true;
        backoff = 1000;
        ws.send(JSON.stringify({ type: 'hello', protocol: 1, client: { name: 'live2d-call', version: '0.1.0', platform: 'windows' } }));
      };
      ws.onmessage = (ev) => {
        let msg = null;
        try {
          msg = JSON.parse(ev.data);
        } catch {}
        if (!msg) return;
        if (msg.type === 'reply') return handleReply(msg);
        if (msg.type === 'error') return toast(msg.error || '她那边出错了', true);
      };
      ws.onclose = () => {
        state.wsReady = false;
        if (!state.closedByUser) {
          setTimeout(open, backoff);
          backoff = Math.min(backoff * 2, 30000);
        }
      };
      ws.onerror = () => {};
    };
    open();
  }

  async function loadHistory() {
    try {
      const h = await api('/api/history?limit=40', { timeout: 20000 });
      $('transcript').innerHTML = '';
      (h.messages || []).forEach((m) => pushTranscript(m.role, m.text));
    } catch {}
  }

  /* ------------------------------ 对话 ------------------------------ */
  async function send(text, modality) {
    const clean = String(text || '').trim();
    if (!clean) return;
    pushTranscript('user', clean);
    caption('你', clean);
    $('textInput').value = '';
    try {
      if (state.mode === 'remote') {
        pushTranscript('user', clean);
        await window.RemoteClient.send(clean, { apiKey: state.apiKey, tts: state.ttsOn });
        return;
      }
      if (state.ws && state.wsReady) {
        state.ws.send(JSON.stringify({ type: 'chat', id: 'c' + Date.now(), text: clean, modality, tts: state.ttsOn, apiKey: state.apiKey || undefined }));
        return;
      }
      const res = await api('/api/chat', { method: 'POST', body: { text: clean, modality, tts: state.ttsOn, apiKey: state.apiKey || undefined } });
      handleReply({ text: res.reply.text, audio: res.reply.audio, latencyMs: res.latencyMs });
    } catch (error) {
      toast('发送失败：' + error.message, true);
    }
  }

  function handleReply(msg) {
    if (!msg?.text) return;
    caption(nameOf(), msg.text);
    pushTranscript('assistant', msg.text);
    if (msg.audio?.data) playAudioData(msg.audio.data);
    else if (msg.audio?.url) playReply(msg.audio.url);
    else setTimeout(() => $('caption').hidden = true, 4000);
  }

  async function playReply(path) {
    if (!state.ttsOn || state.muted) return;
    stopPlayback();
    try {
      const url = path.startsWith('http') ? path : state.base.replace(/\/+$/, '') + path + (path.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(state.token);
      const res = await fetch(url, { headers: { authorization: 'Bearer ' + state.token } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const buf = await res.arrayBuffer();
      ensurePlaybackCtx();
      const audioBuf = await state.player.ctx.decodeAudioData(buf);
      const src = state.player.ctx.createBufferSource();
      const analyser = state.player.ctx.createAnalyser();
      analyser.fftSize = 1024;
      src.buffer = audioBuf;
      src.connect(analyser);
      analyser.connect(state.player.ctx.destination);
      state.player.src = src;
      state.player.analyser = analyser;
      state.player.data = new Uint8Array(analyser.fftSize);
      state.speaking = true;
      stage.setSpeaking(true);
      src.onended = () => {
        state.speaking = false;
        stage.setSpeaking(false);
        setTimeout(() => ($('caption').hidden = true), 2500);
      };
      src.start();
      pumpMouth();
    } catch (error) {
      toast('语音播放失败：' + error.message, true);
    }
  }

  async function playAudioData(b64) {
    if (!state.ttsOn || state.muted) return;
    try {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      await playArrayBuffer(bytes.buffer);
    } catch (error) {
      toast('语音播放失败：' + error.message, true);
    }
  }

  async function playArrayBuffer(buffer) {
    stopPlayback();
    ensurePlaybackCtx();
    const audioBuf = await state.player.ctx.decodeAudioData(buffer.slice(0));
    const src = state.player.ctx.createBufferSource();
    const analyser = state.player.ctx.createAnalyser();
    analyser.fftSize = 1024;
    src.buffer = audioBuf;
    src.connect(analyser);
    analyser.connect(state.player.ctx.destination);
    state.player.src = src;
    state.player.analyser = analyser;
    state.player.data = new Uint8Array(analyser.fftSize);
    state.speaking = true;
    stage.setSpeaking(true);
    src.onended = () => {
      state.speaking = false;
      stage.setSpeaking(false);
      setTimeout(() => ($('caption').hidden = true), 2500);
    };
    src.start();
    pumpMouth();
  }

  function ensurePlaybackCtx() {
    if (state.player) return;
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    state.player = { ctx, src: null, analyser: null, data: null };
  }

  function stopPlayback() {
    try {
      state.player?.src?.stop();
    } catch {}
    if (state.player) state.player.src = null;
    state.speaking = false;
    stage.setSpeaking(false);
  }

  function pumpMouth() {
    cancelAnimationFrame(state.raf);
    const loop = () => {
      const p = state.player;
      if (!p?.analyser) return;
      p.analyser.getByteTimeDomainData(p.data);
      let sum = 0;
      for (let i = 0; i < p.data.length; i++) {
        const v = (p.data[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / p.data.length);
      stage.setMouth(Math.min(1, rms * 3.4));
      if (state.speaking) state.raf = requestAnimationFrame(loop);
    };
    state.raf = requestAnimationFrame(loop);
  }

  /* ------------------------------ 摄像头 ------------------------------ */
  async function toggleCamera() {
    if (state.camOn) {
      state.camStream?.getTracks().forEach((t) => t.stop());
      state.camStream = null;
      state.camOn = false;
      $('cam').srcObject = null;
      $('pip').hidden = true;
      $('btnCam').classList.remove('on');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
        audio: false,
      });
      state.camStream = stream;
      state.camOn = true;
      $('cam').srcObject = stream;
      $('pip').hidden = false;
      $('pip').classList.remove('off');
      $('btnCam').classList.add('on');
    } catch (error) {
      toast('摄像头打不开：' + (error.message || error.name), true);
    }
  }

  /* ------------------------------ 麦克风 ------------------------------ */
  async function ensureMic() {
    if (state.micStream) return true;
    try {
      state.micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          sampleRate: 16000,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      state.recCtx = new (window.AudioContext || window.webkitAudioContext)();
      state.recSource = state.recCtx.createMediaStreamSource(state.micStream);
      state.recProcessor = state.recCtx.createScriptProcessor(4096, 1, 1);
      state.recProcessor.onaudioprocess = onAudioProcess;
      const sink = state.recCtx.createGain();
      sink.gain.value = 0;
      state.recSource.connect(state.recProcessor);
      state.recProcessor.connect(sink);
      sink.connect(state.recCtx.destination);
      return true;
    } catch (error) {
      toast('麦克风打不开：' + (error.message || error.name), true);
      return false;
    }
  }

  function onAudioProcess(ev) {
    if (!state.recording) return;
    const input = ev.inputBuffer.getChannelData(0);
    state.recBuffers.push(new Float32Array(input));
    let sum = 0;
    for (let i = 0; i < input.length; i++) sum += input[i] * input[i];
    const rms = Math.sqrt(sum / input.length);
    const now = performance.now();
    if (rms > 0.012) {
      state.heardSpeech = true;
      state.recSilenceSince = 0;
    } else if (state.heardSpeech) {
      if (!state.recSilenceSince) state.recSilenceSince = now;
      else if (now - state.recSilenceSince > 1100) stopRecording(true);
    }
    if (now - state.recStartedAt > 15000) stopRecording(true);
  }

  async function startRecording() {
    if (state.recording) return;
    if (!(await ensureMic())) return;
    state.recCtx.resume?.();
    state.recBuffers = [];
    state.recording = true;
    state.heardSpeech = false;
    state.recSilenceSince = 0;
    state.recStartedAt = performance.now();
    $('btnMic').classList.add('rec');
    $('btnMic').querySelector('.lbl').textContent = '松开发送';
    caption('你', '在听…');
  }

  async function stopRecording(auto) {
    if (!state.recording) return;
    state.recording = false;
    $('btnMic').classList.remove('rec');
    $('btnMic').querySelector('.lbl').textContent = '按住说话';
    const chunks = state.recBuffers;
    state.recBuffers = [];
    if (!state.heardSpeech || chunks.length === 0) {
      caption('你', '');
      return;
    }
    const wav = encodeWav(chunks, state.recCtx.sampleRate, 16000);
    caption('你', '识别中…');
    if (state.mode === 'remote') {
      try {
        const b64 = await blobToB64(wav);
        const text = await window.RemoteClient.asr(b64, { apiKey: state.apiKey });
        caption('你', text);
        if (text) await send(text, 'voice');
      } catch (error) {
        caption('你', '');
        toast('远程语音识别失败：' + error.message, true);
      }
      return;
    }
    try {
      const res = await fetch(state.base.replace(/\/+$/, '') + '/api/asr', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + state.token, 'content-type': 'audio/wav', ...(state.apiKey ? { 'x-deepseek-key': state.apiKey } : {}) },
        body: wav,
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error || '识别失败');
      caption('你', json.text);
      await send(json.text, 'voice');
    } catch (error) {
      caption('你', '');
      toast('语音识别失败：' + error.message, true);
    }
  }

  function blobToB64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
      reader.onerror = () => reject(new Error('读取录音失败'));
      reader.readAsDataURL(blob);
    });
  }

  /** Float32 分块 → 16k 单声道 16bit WAV */
  function encodeWav(chunks, fromRate, toRate) {
    let length = 0;
    for (const c of chunks) length += c.length;
    const merged = new Float32Array(length);
    let off = 0;
    for (const c of chunks) {
      merged.set(c, off);
      off += c.length;
    }
    const ratio = fromRate / toRate;
    const outLen = Math.floor(merged.length / ratio);
    const pcm = new Int16Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(merged.length, Math.floor((i + 1) * ratio));
      let acc = 0;
      for (let j = start; j < end; j++) acc += merged[j];
      const v = Math.max(-1, Math.min(1, acc / Math.max(1, end - start)));
      pcm[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
    }
    const buffer = new ArrayBuffer(44 + pcm.length * 2);
    const view = new DataView(buffer);
    const writeStr = (o, s) => {
      for (let i = 0; i < s.length; i++) view.setUint8(o + i, s.charCodeAt(i));
    };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + pcm.length * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, toRate, true);
    view.setUint32(28, toRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, pcm.length * 2, true);
    new Uint8Array(buffer, 44).set(new Uint8Array(pcm.buffer));
    return new Blob([buffer], { type: 'audio/wav' });
  }

  /* ------------------------------ 设置 ------------------------------ */
  function loadSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem('vc-settings') || '{}');
      if (saved.base) state.base = saved.base;
      if (saved.token) state.token = saved.token;
      if (saved.bg) applyBg(saved.bg, false);
      state.ttsOn = saved.tts !== false;
      state.follow = saved.follow !== false;
      state.framing = saved.framing || 'half';
      state.apiKey = saved.apiKey || '';
      state.mode = saved.mode === 'remote' ? 'remote' : 'local';
      $('inpApiKey').value = state.apiKey;
      $('selMode').value = state.mode;
      toggleRemoteBox();
      $('inpBase').value = state.base;
      $('inpToken').value = state.token;
      $('inpModel').value = saved.model || MODEL_DEFAULT;
      $('inpModel').placeholder = '留空 = 自动用 models/ 里的第一个模型';
      $('chkTts').checked = state.ttsOn;
      $('chkFollow').checked = state.follow;
      $('selFraming').value = state.framing;
      applyTtsUi();
      applyFollowUi();
      applyFraming();
    } catch {}
  }

  function applyTtsUi() {
    $('btnMute').classList.toggle('on', state.ttsOn);
    $('btnMute').querySelector('.ico').textContent = state.ttsOn ? '🔊' : '🔇';
    $('chkTts').checked = state.ttsOn;
    if (!state.ttsOn) stopPlayback();
  }

  function applyFollowUi() {
    $('btnFollow').classList.toggle('on', state.follow);
    $('chkFollow').checked = state.follow;
    if (!state.follow) stage.setFocus?.(0, 0);
  }

  function toggleRemoteBox() {
    const box = $('remoteBox');
    if (box) box.style.display = state.mode === 'remote' ? 'block' : 'none';
  }

  async function initRemote() {
    const box = $('remoteState');
    try {
      const creds = await window.callHost?.remoteLoad();
      if (!creds?.base) {
        if (box) box.textContent = '还没有配对：填好地址和配对码后点「配对并连接」';
        setConn(false, '远程未配对');
        return;
      }
      $('inpRemoteBase').value = creds.base;
      window.RemoteClient.onStatus = (text) => {
        if (box) box.textContent = text;
        setConn(true, text);
      };
      window.RemoteClient.setDiscover?.(() => window.callHost?.discover?.());
      window.RemoteClient.onReply = (msg) => {
        if (msg.error) {
          toast('远程出错：' + msg.error, true);
          return;
        }
        handleReply({ text: msg.text, audio: msg.audio ? { data: msg.audio.data } : null });
      };
      await window.RemoteClient.start(creds.base, creds);
      if (box) box.textContent = '正在连接 ' + creds.base + ' …';
    } catch (error) {
      setConn(false, '远程连接失败');
      if (box) box.textContent = '连接失败：' + error.message;
    }
  }

  async function pairRemoteNow() {
    const box = $('remoteState');
    const base = $('inpRemoteBase').value.trim();
    const code = $('inpPairCode').value.trim();
    if (!base || code.length !== 6) {
      if (box) box.textContent = '地址不能为空，配对码是 6 位';
      return;
    }
    if (box) box.textContent = '正在配对…';
    try {
      await window.RemoteClient.pair(base, code);
      state.mode = 'remote';
      $('selMode').value = 'remote';
      await initRemote();
    } catch (error) {
      if (box) box.textContent = '配对失败：' + error.message;
    }
  }

  function applyFraming() {
    $('selFraming').value = state.framing;
    stage.setFraming?.(state.framing);
  }

  function saveSettings() {
    state.base = $('inpBase').value.trim() || DEFAULT_BASE;
    state.token = $('inpToken').value.trim();
    state.ttsOn = $('chkTts').checked;
    state.follow = $('chkFollow').checked;
    state.framing = $('selFraming').value || 'half';
    state.apiKey = $('inpApiKey').value.trim();
    state.mode = $('selMode').value === 'remote' ? 'remote' : 'local';
    applyTtsUi();
    applyFollowUi();
    applyFraming();
    localStorage.setItem('vc-settings', JSON.stringify({
      base: state.base,
      token: state.token,
      model: $('inpModel').value.trim(),
      bg: localStorage.getItem('vc-bg') || '',
      tts: state.ttsOn,
      follow: state.follow,
      framing: state.framing,
      apiKey: state.apiKey,
      mode: state.mode,
    }));
    $('settings').hidden = true;
    if (state.mode === 'remote') initRemote();
    else connect();
  }

  function applyBg(url, persist = true) {
    if (!url) return;
    $('sceneImg').style.backgroundImage = `url("${url}")`;
    if (persist) localStorage.setItem('vc-bg', url);
  }

  /** 列出 models/ 里可用的模型（由本地静态服务扫描，不需要令牌）。 */
  async function listModels() {
    try {
      const res = await fetch('/api/models', { cache: 'no-store' });
      const json = await res.json();
      return Array.isArray(json?.models) ? json.models : [];
    } catch {
      return [];
    }
  }

  async function bootModel() {
    const saved = JSON.parse(localStorage.getItem('vc-settings') || '{}');
    let modelUrl = saved.model || MODEL_DEFAULT;
    if (!modelUrl) {
      const list = await listModels();
      modelUrl = list[0]?.url || '';
      if (modelUrl) $('inpModel').value = modelUrl;
    }
    const name = state.hello?.character?.name || '鲸酱';
    if (!modelUrl) {
      // 没有模型也能通话：只放提示层，不阻塞文字/语音
      $('charName').textContent = name;
      $('live2d').innerHTML = '<div class="model-missing">没有模型<br><span>把一个 Cubism 模型放进 models/&lt;名字&gt;/&lt;名字&gt;.model3.json</span></div>';
      return;
    }
    try {
      await stage.load($('live2d'), modelUrl);
      applyFraming();
      $('charName').textContent = name;
    } catch (error) {
      console.error('[boot]', error?.stack || error);
      toast('Live2D 模型加载失败：' + (error?.message || error), true);
    }
  }

  /* ------------------------------ 事件 ------------------------------ */
  function bind() {
    $('btnMin').onclick = () => window.callHost?.window('minimize');
    $('btnFull').onclick = async () => {
      const on = await window.callHost?.toggleFullscreen?.();
      $('btnFull').classList.toggle('on', Boolean(on));
    };

    $('btnClose').onclick = () => window.callHost?.window('close');
    $('btnSettings').onclick = () => ($('settings').hidden = false);
    $('btnCloseSettings').onclick = () => ($('settings').hidden = true);
    $('btnSave').onclick = saveSettings;
    $('selMode').onchange = () => {
      state.mode = $('selMode').value === 'remote' ? 'remote' : 'local';
      toggleRemoteBox();
    };
    $('btnPairNow').onclick = pairRemoteNow;
    $('btnUnpair').onclick = async () => {
      await window.callHost?.remoteClear();
      window.RemoteClient.stop();
      $('remoteState').textContent = '已清除配对信息';
      setConn(false, '远程未配对');
    };
    $('btnPairRemote').onclick = async () => {
      try {
        const r = await api('/remote/pair', { method: 'POST', body: {} });
        $('pairOut').textContent = `配对码：${r.code}（5 分钟内有效）\n远程打开：${r.url}`;
      } catch (e) {
        $('pairOut').textContent = '生成失败：' + e.message;
      }
    };
    $('btnDevices').onclick = async () => {
      try {
        const r = await api('/remote/devices');
        $('devices').textContent = (r.devices || []).length
          ? (r.devices || []).map((d) => `${d.name}  ${d.id.slice(0, 8)}  ${new Date(d.createdAt).toLocaleString('zh-CN')}`).join('\n')
          : '还没有远程设备';
      } catch (e) {
        $('devices').textContent = '读取失败：' + e.message;
      }
    };
    $('btnHistory').onclick = () => ($('drawer').hidden = false);
    $('btnDrawerClose').onclick = () => ($('drawer').hidden = true);
    $('btnCam').onclick = toggleCamera;
    $('btnMute').onclick = () => {
      state.ttsOn = !state.ttsOn;
      applyTtsUi();
      localStorage.setItem('vc-settings', JSON.stringify({
        ...(JSON.parse(localStorage.getItem('vc-settings') || '{}')),
        tts: state.ttsOn,
        follow: state.follow,
      }));
    };
    $('btnFollow').onclick = () => {
      state.follow = !state.follow;
      applyFollowUi();
      localStorage.setItem('vc-settings', JSON.stringify({
        ...(JSON.parse(localStorage.getItem('vc-settings') || '{}')),
        tts: state.ttsOn,
        follow: state.follow,
      }));
    };
    $('chkTts').onchange = () => {
      state.ttsOn = $('chkTts').checked;
      applyTtsUi();
    };
    $('chkFollow').onchange = () => {
      state.follow = $('chkFollow').checked;
      applyFollowUi();
    };
    $('selFraming').onchange = () => {
      state.framing = $('selFraming').value || 'half';
      applyFraming();
      localStorage.setItem('vc-settings', JSON.stringify({
        ...(JSON.parse(localStorage.getItem('vc-settings') || '{}')),
        framing: state.framing,
      }));
    };
    // 鼠标跟随：只吃主进程的全局光标（屏幕坐标）。
    // 不在窗口内再算一套坐标，否则窗口内外切换会跳一下。
    if (window.callHost?.onCursor) {
      window.callHost.onCursor((pos) => {
        if (!state.follow) return;
        stage.setFocus?.(pos.x, pos.y);
      });
    } else {
      let focusRaf = 0;
      let last = { x: 0, y: 0 };
      const flush = () => {
        focusRaf = 0;
        if (state.follow) stage.setFocus?.(last.x, last.y);
      };
      window.addEventListener('mousemove', (e) => {
        last = {
          x: (e.clientX / window.innerWidth) * 2 - 1,
          y: (e.clientY / window.innerHeight) * 2 - 1,
        };
        if (!focusRaf) focusRaf = requestAnimationFrame(flush);
      });
    }

    $('btnHang').onclick = () => {
      stopPlayback();
      state.closedByUser = true;
      state.ws?.close();
      window.callHost?.window('close');
    };
    $('btnSend').onclick = () => send($('textInput').value, 'text');
    $('textInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') send($('textInput').value, 'text');
    });

    const mic = $('btnMic');
    mic.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      startRecording();
    });
    mic.addEventListener('pointerup', () => stopRecording(false));
    mic.addEventListener('pointerleave', () => stopRecording(false));
    mic.addEventListener('keydown', (e) => {
      if (e.code === 'Space') startRecording();
    });
    mic.addEventListener('keyup', (e) => {
      if (e.code === 'Space') stopRecording(false);
    });

    $('inpBg').onchange = (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => applyBg(reader.result);
      reader.readAsDataURL(file);
    };

    $('btnPickHost').onclick = async () => {
      const rec = await window.callHost?.hostRecord();
      if (rec?.token) {
        $('inpToken').value = rec.token;
        $('inpBase').value = rec.baseUrl;
        $('hostHint').textContent = '已读取本机令牌';
      } else {
        $('hostHint').textContent = '没找到 host.json，先启动插件';
      }
    };

    window.addEventListener('beforeunload', () => {
      state.camStream?.getTracks().forEach((t) => t.stop());
      state.micStream?.getTracks().forEach((t) => t.stop());
    });
  }

  async function main() {
    loadSettings();
    try {
      const cfg = await window.callHost?.config?.();
      if (cfg && cfg.mode === 'remote') state.mode = 'remote';
    } catch {}
    const qsMode = new URLSearchParams(location.search).get('mode');
    if (qsMode === 'remote' || qsMode === 'local') state.mode = qsMode;
    $('selMode').value = state.mode;
    toggleRemoteBox();
    const qsFraming = new URLSearchParams(location.search).get('framing');
    if (qsFraming && ['full', 'half', 'close'].includes(qsFraming)) state.framing = qsFraming;
    bind();

    // 本机地址：始终以 host.json 里的令牌为准（避免旧 localStorage 里的令牌过期）
    const isLocalHost = /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(state.base);
    const rec = await window.callHost?.hostRecord();
    if (rec?.token && (isLocalHost || !state.token)) {
      state.token = rec.token;
      $('inpToken').value = rec.token;
      $('inpBase').value = rec.baseUrl || DEFAULT_BASE;
    }

    await bootModel();
    if (state.mode === 'remote') initRemote();
    else connect();
  }

  main();
})();
