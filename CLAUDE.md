# head-machine — Claude Code context

A browser-based holographic head ("Gideon," modeled on The Flash's AI) that
listens, sees, thinks, and acts via tools. Push-to-talk → OpenAI Whisper →
Claude Haiku 4.5 → OpenAI TTS → audio-driven lip sync on a particle head
rendered in three.js. MCP servers give Gideon real-world capabilities
(browser, memory, eventually Gmail / Calendar / Drive).

## Run

```sh
npm install
npm run assets       # one-time: downloads facecap.glb + basis transcoder
npm run dev          # starts frontend (5173) + backend (8787) via concurrently
```

Open http://localhost:5173, grant mic + camera + geolocation. Hold **space** to
talk. See **Key bindings** below.

### Required env (`backend/.env`, gitignored)

```
OPENAI_API_KEY=sk-...
ANTHROPIC_API_KEY=sk-ant-...
PORT=8787
```

## Architecture

```
frontend/ (Vite + TS + three.js) ──/api/*──> backend/ (Express + TS)
  │                                             │
  │                                             ├── OpenAI (Whisper STT, gpt-4o-mini-tts)
  │                                             ├── Anthropic (Claude Haiku 4.5 + web_search)
  │                                             └── MCP servers (stdio subprocesses)
  │                                                   • memory (knowledge graph)
  │                                                   • playwright (browser automation)
  │
  Head: facecap.glb mesh → cyan particle cloud (sampled from mesh verts) →
        mouth blendshapes driven by AnalyserNode RMS + 3 FFT bands.
```

### Request flow (one voice turn)

```
hold space  → MediaRecorder (webm/opus)
release     → POST /api/stt           → Whisper → text
              POST /api/converse      → Claude Haiku 4.5 streaming
                                        ├─ runs tools (local + MCP + web_search)
                                        └─ emits each sentence → OpenAI TTS
                                           → streamed back as length-prefixed MP3 frames
browser     ← decode each MP3 frame → AudioBufferSource → AnalyserNode → mouth
```

## File map

```
backend/
  src/
    server.ts                # Express + route mounting + initMcp() on boot
    config.ts                # env + model IDs (claudeModel, ttsVoice, etc.)
    persona.ts               # Gideon's system prompt — the whole personality
    conversation.ts          # rolling 10-turn history, persisted to .gideon-history.json
    context.ts               # per-turn user context (geolocation) for tools
    feedback.ts              # thumbs up/down store + system-prompt section
    usage.ts                 # running token/char/second cost ledger
    clients/
      openai.ts              # lazy singleton
      anthropic.ts           # lazy singleton
    mcp/
      client.ts              # MCP subprocess manager + tool registry
    routes/
      converse.ts            # the big one: streaming LLM + sentence TTS + tool loop
      stt.ts                 # Whisper (with guards for empty/undecodable clips)
      chat.ts                # non-streaming chat (legacy; converse supersedes)
      tts.ts                 # non-streaming TTS (legacy; converse supersedes)
      usage.ts               # GET snapshot
      reset.ts               # POST wipe conversation history
    tools/
      index.ts               # local tool registry + merge with MCP + server tools
      time.ts                # get_current_time
      weather.ts             # get_weather (Open-Meteo, no key, 7-day forecast)
  mcp.servers.json           # user-editable MCP server declarations
  .env                       # secrets (gitignored)
  .gideon-history.json       # conversation state (gitignored)
  .memory.jsonl              # MCP memory server storage (gitignored)
  google-oauth.json          # Google Cloud OAuth credentials (gitignored)

frontend/
  src/
    main.ts                  # ONE file holds: render loop, head/particles, audio,
                             # STT upload, converse streaming, PTT, vision, geo, HUD
    handsFree.ts             # open-mic speech detection (Silero VAD, local)
    lips.ts                  # ignores speech unless your lips are moving (MediaPipe, local)
    gestures.ts              # webcam thumbs up/down detection (MediaPipe, local)
  public/
    models/facecap.glb       # Face Cap head model (fetched by npm run assets, gitignored)
    models/face_landmarker.task  # MediaPipe (gitignored)
    basis/                   # basis transcoder for KTX2 (fetched by npm run assets, gitignored)
```

> Note: `frontend/src/main.ts` is intentionally monolithic. Earlier Phase 1
> structure (`scene/`, `tracking/`, `states/`, `audio/`, `voice/` modules) still
> exists on disk but is not imported — we simplified to inline everything after
> a difficult debug session. Don't delete those files without checking first.

## Key bindings (browser)

| Key          | Action |
|--------------|--------|
| *(just talk)* | Hands-free: speech is detected, sent after ~1 s of silence |
| **h**        | Hands-free listening on/off (remembered) |
| **Space** (hold) | Record speech; release to send |
| **Space** (tap during reply) | Interrupt — stops TTS immediately |
| **t**        | Prompt for text, speak it via TTS (bypasses STT + LLM) |
| **p**        | Replay last spoken phrase |
| **s**        | Stop any current speech |
| **r**        | Wipe conversation history (frontend fires POST /api/reset) |
| **v**        | Toggle webcam vision on/off (saves image tokens) |

## Conversation model

- **History**: in-memory ring buffer (`conversation.ts`), capped at 10 turn-pairs, persisted to `backend/.gideon-history.json` after every turn. Survives restart. Press **r** in browser to wipe.
- **Persona**: all in `backend/src/persona.ts`. One string. Edit to taste — no restart needed if backend was running (tsx watch picks it up).
- **User context**: geolocation sent per request, injected into system prompt dynamically. Vision frame (if enabled) attaches only to the current user turn, never persisted.
- **Feedback**: hold a thumbs up/down to the webcam for ~0.6 s while Gideon is talking or within 60 s after. Head flashes green/red. Recognition is local and works even with vision (`v`) off. Ratings persist to `backend/.gideon-feedback.json` (last 200); the latest 5 of each go into the system prompt. In-context steering, not training. `r` does not clear them. A thumbs up never counts as a SAFETY_HOLD confirmation.
- **Safety gate** (`safety.ts`): destructive calls are always held first. A short "yes" on the next turn (within 2 min) approves only that exact call, once. Sub-agents can never run destructive tools.
- **Hands-free**: while Gideon is busy only a spoken "stop" counts (needs the camera); Space also interrupts. Interrupting cancels remaining backend calls. Speech is sent to Whisper only if the person on camera was moving their lips (HUD `lips` shows the measured value; tune `MIN_MOVEMENT` in `lips.ts`). Without a camera, all nearby speech is sent. Space bypasses the check.
- **Prompting method** (`strategy.ts`): keyword rules pick direct, examples (few-shot) or plan per request; plan forces a `make_plan` call before any other tool. Claude may also call it unprompted. HUD shows `method`.
- **Screen** (`tools/screen.ts` + `scripts/helper.swift`): list windows, capture one window or the main display via ScreenCaptureKit. Private windows are blocked in Swift (`isPrivate`). Every look is announced aloud. Editing `helper.swift` triggers a rebuild on `npm run dev`, and macOS may re-ask for permissions.
- **Budget** (`usage.ts`): daily estimate persisted to `.gideon-usage.json`; `converse` and sub-agents check `budget().over` before each Claude call.
- **Instant answers** (`instant.ts`): whole-sentence patterns handled without Claude; returning null falls through.
- **Token savings**: every tool's schema is sent with each call, so keep `includeTools` in `mcp.servers.json` tight (unfiltered, `workspace_docs` alone is 128 tools, ~34k tokens). tools + persona are prompt-cached (`promptCache.ts`), as is past conversation. Anything that varies per turn must go through `buildTurnMessages` context, never into `SYSTEM_PROMPT` or the tool list, or everything after it is billed at full price. Webcam frames are sent only for visual questions (`frontend/src/visual.ts`). The backend logs a `[tokens]` line per LLM call.
- **Cost accounting**: `backend/src/usage.ts` tracks LLM tokens, TTS chars, STT seconds with USD estimates. `GET /api/usage` returns current totals. HUD shows after each turn.

## Tool system

Three tool sources merge into one list passed to Claude every turn:

1. **Local tools** (`backend/src/tools/*.ts`) — synchronous or async handlers we implement. Currently: `get_current_time`, `get_weather`.
2. **MCP tools** (`backend/mcp.servers.json`) — stdio subprocesses spawned on boot. Tools are namespaced `mcp__<server>__<tool>`. Currently: `memory`, `playwright`.
3. **Anthropic server tools** — `web_search_20250305` (Anthropic-hosted, no key).

Adding a local tool:
```ts
// backend/src/tools/my_tool.ts
import type { LocalToolSpec } from "./index.js";
export const MY_TOOL_SPEC: LocalToolSpec = {
  name: "my_tool",
  description: "...",
  input_schema: { type: "object", properties: {}, required: [] },
};
export function myTool(input: Record<string, unknown>): string { ... }
```
Then register in `tools/index.ts`.

Adding an MCP server: edit `backend/mcp.servers.json`, add an entry under `servers`, restart backend. Tools surface automatically as `mcp__<name>__<tool>`.

## Streaming audio pipeline

`/api/converse` returns a binary stream of length-prefixed MP3 frames:
```
[uint32 BE length][length bytes mp3][...][uint32 BE 0]  // zero = end
```
Each frame is one sentence of Claude's reply, synthesized server-side as it
completes. Frontend decodes each with `AudioContext.decodeAudioData` and
schedules gaplessly on the audio timeline. First audio typically plays
< 1.5 s after the user stops talking, regardless of reply length.

## Common gotchas

- **`tsx watch` only reloads TypeScript sources.** Editing `.env`, `mcp.servers.json`, or `.gideon-history.json` requires a manual restart.
- **AudioContext needs a user gesture.** First keypress unlocks it; TTS won't play before that.
- **Few-shot bias from history.** If Gideon's prior replies include refusals ("I can't do that"), she'll keep refusing even after the persona is fixed. Press `r` to wipe.
- **MCP subprocess errors are non-fatal.** `initMcp` logs and continues if a server fails. Check startup logs for `[mcp] failed to start server "xxx"`.
- **Vision tokens are per-image.** Keep the webcam at 1024 px / q0.92 (default). Press `v` to disable when not needed.
- **`turnActive` flag** in `main.ts` blocks parallel turns. If audio feels stuck, it may not have been cleared; check `onended` handlers in `streamConverse`.
- **Keys rotate on secret leak.** If an API key ends up in a tracked file, rotate it immediately — don't just delete from the file.

## Models

All model IDs centralized in `backend/src/config.ts`:

- `claudeModel: "claude-haiku-4-5"` — brain + tool orchestration
- `ttsModel: "gpt-4o-mini-tts"`, `ttsVoice: "shimmer"` — speech synthesis
- `sttModel: "whisper-1"` — transcription

Change those four strings to swap providers/voices. Swap ratios (cost/quality/latency) documented in `usage.ts`.

## Credits

- Head model: `facecap.glb` by Face Cap / Bannaflak (https://www.bannaflak.com/face-cap) — attribution only, no explicit license. Prototype-only; swap before any public distribution.
- MediaPipe FaceLandmarker: Google, Apache 2.0.
- `basis_universal` transcoder: Binomial, Apache 2.0.
