# Gideon

**A holographic AI head that lives in your browser. It listens, sees, talks back, and gets things done on your Mac.**

Talk to it like a person: no wake button, no typing. Gideon hears you, thinks with Claude, answers out loud with lip-synced speech, and can text a friend, tidy your Chrome tabs, check your calendar or look at what you're holding. Inspired by the AI from *The Flash*.

`TypeScript` · `three.js` · `Claude` · `OpenAI speech` · `MCP` · `MediaPipe` · `Silero VAD`

> **Status:** working personal prototype, built for one user on macOS. See [Limitations](#limitations) before deploying it anywhere.

## What it does

- **Hands-free conversation.** Just talk. Local voice detection finds your speech, and a webcam lip-movement check filters out music, TV and people off camera. Say "stop" to interrupt.
- **A face that speaks.** A particle head whose mouth follows the audio as it plays. Replies stream sentence by sentence, so it starts talking before it has finished thinking.
- **Sight on request.** "What am I holding?" attaches a webcam frame. Other questions don't.
- **Sees your Mac when you ask.** "What's this error?" lists your windows and looks at the right one. It always says when it looks, and skips password managers, private windows and banking pages.
- **Reads your open PDFs.** "Analyze the two PDFs I have open" finds them in Preview or Chrome and reads every page.
- **Real actions.** macOS apps, volume, clipboard, files, Apple Music, iMessage, Contacts and Chrome tabs, plus Gmail, Calendar, Google Docs, GitHub and a browser through MCP.
- **Learns what you like.** Hold a thumbs up or down to the camera. Recent ratings steer later replies through the prompt; no model is trained.
- **Asks before it acts.** Sending, deleting, moving and copying are held until you say yes.
- **Specialist sub-agents** for research, multi-step browsing and memory clean-up.

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser (Vite + three.js)"]
    Mic[Microphone] --> VAD[Voice detection<br/>Silero VAD]
    Cam[Webcam] --> Lips[Lip check + thumbs<br/>MediaPipe]
    VAD --> Gate{Lips moving?}
    Lips --> Gate
    Head[Particle head<br/>+ lip sync]
  end

  subgraph Backend["Backend (Express + TypeScript)"]
    STT["/api/stt"]
    Loop["/api/converse<br/>agent loop"]
    Safety{Safety gate}
    Agents[Sub-agents]
  end

  Gate -->|WAV| STT
  STT <--> Whisper[OpenAI Whisper]
  STT -->|text, via browser| Loop
  Loop <--> Claude[Claude Haiku 4.5]
  Loop --> Safety
  Safety --> Local[macOS + Chrome tools]
  Safety --> MCP[MCP servers<br/>Gmail, Calendar, Docs,<br/>GitHub, memory, browser]
  Loop --> Agents
  Agents --> MCP
  Loop --> TTS[OpenAI TTS]
  TTS -->|MP3 per sentence| Head
```

### One turn, start to finish

1. **Hear.** The browser detects speech and waits for about a second of silence.
2. **Check.** If the person on camera wasn't moving their lips, the clip is dropped and never leaves the page.
3. **Transcribe.** The clip goes to Whisper.
4. **Choose a method.** Simple requests are answered directly, writing tasks get examples, and multi-step requests must be broken into a silent plan before anything runs.
5. **Think.** Claude gets the text, recent history, your feedback and the available tools, and calls tools in a loop until it has an answer.
6. **Speak.** Each finished sentence is synthesized and streamed back as a length-prefixed MP3 frame.
7. **Animate.** The browser plays the frames back to back and drives the mouth from the live audio.

### Design choices

| Problem | Approach |
|---|---|
| Long replies feel slow | Stream speech one sentence at a time |
| Background music triggers the mic | Require both a voice and moving lips |
| A stray "yeah" could approve an email | "Yes" approves only the exact call that was held, once, within 2 minutes |
| Sub-agents can't ask for permission | They are refused destructive tools outright |
| Tool definitions dominate token cost | Prompt caching, images only when needed, 10-exchange history |
| The model claims work it didn't do | Failed or held actions are annotated in the saved history |

## Getting started

**You need:** macOS 14+, Node.js 22+, Chrome, Xcode Command Line Tools (`xcode-select --install`), and [Anthropic](https://platform.claude.com) and [OpenAI](https://platform.openai.com) API keys with credit.

```sh
git clone https://github.com/Ris345/Gideon.git
cd Gideon
npm install                            # also builds the macOS helper app
cp backend/.env.example backend/.env   # then add your two API keys
npm run dev                            # downloads models on first run
```

Open http://localhost:5173, allow the microphone, camera and location, click the page once, and say hello.

Gideon calls its user "Ris". Change the name in `backend/src/persona.ts`, and its pronunciation in `backend/src/tts.ts`.

### Optional integrations

- **Chrome tabs:** open `chrome://extensions`, turn on Developer mode, and load the `extension/` folder unpacked.
- **Gmail, Calendar, Docs:** follow the Google Cloud steps in `backend/mcp.servers.json`.
- **GitHub (read-only):** set `GITHUB_PERSONAL_ACCESS_TOKEN` in `backend/.env`.

Remove any server you don't use from `backend/mcp.servers.json`. Fewer tools means cheaper messages.

### Spending

Gideon stops calling Claude after **$0.50 a day** and warns you at 80%. Change it with `GIDEON_DAILY_LIMIT_USD` in `backend/.env`. The time, date, volume, Apple Music and opening common apps are handled without Claude and keep working past the limit. OpenAI speech has its own cap of **$0.25 a day** (`GIDEON_SPEECH_LIMIT_USD`); past it, Gideon stops listening until tomorrow. Costs are estimates, so set limits in the Anthropic and OpenAI consoles too.

### Controls

| Input | Action |
|---|---|
| Just talk | Send a message |
| "Stop" | Interrupt (needs your face on camera) |
| 👍 / 👎 to the camera | Rate the latest reply |
| `h` | Hands-free on or off |
| `v` | Sending webcam images on or off |
| `s` / `p` / `t` | Silence / replay / speak typed text |
| `r` | Clear conversation history |

## Privacy

| Data | Where it goes |
|---|---|
| Voice detection, lip check, gestures | Stay in the browser |
| Speech that passes the lip check | OpenAI, for transcription |
| Messages, history, location, tool results | Anthropic |
| Webcam frame | Anthropic, only for visual questions |
| Text of PDFs you ask about | Anthropic |
| Window titles and screen captures | Anthropic, only when you ask about your screen; captures are never saved |
| Reply text | OpenAI, for speech |
| History, ratings, memory | Local files, gitignored |

With no camera, the lip check is off and any nearby speech may be transcribed. Press `h` to mute.

## Development

```sh
npm test                         # safety gate, feedback, lip check, stop, caching
npm --workspace backend run eval # scored conversations; uses API credit
```

```
frontend/src/   main.ts (scene, audio, turns) · handsFree.ts · lips.ts · gestures.ts
backend/src/    routes/ · tools/ · agents/ · mcp/ · safety.ts · feedback.ts · promptCache.ts
extension/      Chrome tab bridge
scripts/        asset download and macOS helper build
docker/, k8s/   container deployment
```

[CLAUDE.md](CLAUDE.md) has deeper notes. See [docker/](docker/README.md) and [k8s/](k8s/README.md) for containers; macOS tools don't work there.

## Limitations

- **There is no login.** Don't expose it publicly without putting authentication in front: anyone with the URL could spend your API credit and reach connected accounts. The Cloudflare tunnel in the Docker and Kubernetes setups is off by default for this reason.
- It serves one user, with one shared conversation.
- The lip check confirms that *someone on camera* is talking, not *who*.
- The safety gate classifies tools by name. It can't judge every click the browser agent makes on a website.

## Roadmap

- [ ] Homelab hosting, with a login in front of remote access
- [ ] Morning briefing from calendar, email and weather
- [ ] Spoken reminders and timers
- [ ] "Hey Gideon" wake word and voice recognition
- [ ] Head that follows you and shows expressions
- [ ] Lasting preferences learned from ratings
- [ ] Faster, on-device "stop"

## License

[MIT](LICENSE) for the code in this repo. The head model and other downloaded assets keep their own terms.

## Credits

- Head model: `facecap.glb` by [Face Cap / Bannaflak](https://www.bannaflak.com/face-cap). It has no explicit license, so it is downloaded at setup, not included here. Replace it before distributing the app.
- [MediaPipe](https://github.com/google-ai-edge/mediapipe) for face and gesture tracking, [Silero VAD](https://github.com/snakers4/silero-vad) through [vad-web](https://github.com/ricky0123/vad) for speech detection.
- Gideon is a character from DC's *The Flash*. This is an unaffiliated fan project.
