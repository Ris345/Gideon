# head-machine

A browser-based talking "hologram" head rendered as glowing cyan particles on
black. Head mesh uses ARKit-style blendshapes; particles follow blendshape
deformation. Webcam drives eye-tracking and off-axis camera projection.

Stack: Vite + TypeScript + Three.js (frontend), Node/Express (backend proxy).
Brain: Claude Opus 4.7 via Anthropic API. Voice: OpenAI Whisper (STT) +
`gpt-4o-mini-tts` (TTS). Lip-sync via client-side WebAudio analysis.

## Setup

```sh
npm install
npm run assets   # downloads facecap.glb + face_landmarker.task (not committed)
```

`npm run assets` fetches the Face Cap head model (`facecap.glb`) and the
MediaPipe FaceLandmarker task file into `frontend/public/models/`. Both are
gitignored. Needed starting Phase 1.

Create `backend/.env` from `backend/.env.example` and fill in:

```
OPENAI_API_KEY=sk-...
ANTHROPIC_API_KEY=sk-ant-...
PORT=8787
```

## Run

```sh
npm run dev
```

- Frontend: http://localhost:5173
- Backend:  http://localhost:8787 (health: `/api/health`)

## Phase status

- [x] Phase 0: scaffold — black canvas + `/api/health`.
- [ ] Phase 1: Presence (particles, blendshapes, tracking, states).
- [ ] Phase 2: Mouth (TTS + amplitude lip-sync).
- [ ] Phase 3: Conversation (push-to-talk, Whisper, Claude, interruption).

## Privacy

Webcam video never leaves the browser. Only transcribed text and TTS requests
hit the backend. All credentials live in `backend/.env`, never in frontend
code.

## Model attribution

The head model is `facecap.glb` by **Face Cap / Bannaflak**
(https://www.bannaflak.com/face-cap). Attribution-only, no explicit license.
This is a prototype; swap the model (via `frontend/src/scene/head.ts`) before
any public distribution.
