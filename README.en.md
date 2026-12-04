# DshLive2DCall-Remote

> A Live2D video-call window for [DeepSeek Harness](https://github.com/deepseek-ai) characters:
> your persona, your memories, your voice — inside a frameless always-on-top window with lip-sync.

```
Call window (Electron)  ──HTTP/WS :4123──►  local host bridge  ──►  SurfCore pet-api
Live2D / camera / mic                        auth, ASR, TTS proxy    persona / memory / TTS
```

## What it is

- **Live2D rendering** via the official **Cubism 5 SDK** (transparent canvas, correct masks).
- **Persona & memory are not duplicated**: chat goes through the DSH SurfCore plugin, so replies use
  the current character card and decay-memory rules, and each turn is written back.
- **Voice**: DeepSeek TTS (24 kHz PCM → WAV), DeepSeek ASR for push-to-talk,
  Windows SAPI as an offline fallback.
- **Remote**: 6-digit pairing code, ECDH P-256 → HKDF → AES-256-GCM frames, browser client at `/remote/`.

## Quick start

```bash
npm install
# put a model at models/<Name>/<Name>.model3.json (folder name must match the JSON name)
npm start
```

Node.js ≥ 20, plus an Electron binary (configured via `config.json`, `VC_ELECTRON`,
`node_modules/electron`, or a DSH runtime). Electron is not vendored in this repo.

Without a model the window still works for text/voice chat and shows a hint layer.

## Layout

| Path | What |
|---|---|
| `app/` | Call UI: Live2D stage, subtitles, camera PiP, settings, remote client |
| `app/sample/` | Live2D Cubism 5 SDK sample build (see `NOTICE.md`) |
| `electron/` | Frameless window, static file server, global cursor, screenshot mode |
| `host/` | Local bridge: auth, SurfCore proxy, ASR/TTS, E2EE remote hub |
| `models/` | Your models (git-ignored — licenses differ per model) |
| `docs/` | Protocol, remote, voice, model, DSH plugin |

## Docs

- [docs/PROTOCOL.md](docs/PROTOCOL.md) — HTTP/WS contract used by both sides
- [docs/REMOTE.md](docs/REMOTE.md) — LAN / browser / second-machine setup
- [docs/VOICE.md](docs/VOICE.md) — TTS & ASR details, key discovery
- [docs/MODEL.md](docs/MODEL.md) — model layout & troubleshooting
- [SECURITY.md](SECURITY.md) — credentials, exposure, threat notes

## License

MIT for this repo's own code (`LICENSE`). `app/sample/` contains Live2D Cubism components under
Live2D's own licenses — see [NOTICE.md](NOTICE.md). Models are **not** included.
