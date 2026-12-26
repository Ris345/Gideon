import type { HeadBundle } from "../scene/head";
import { VisemeDriver } from "./visemes";

export interface SpeakResult {
  ttfbMs: number;      // time from request to first byte received
  totalMs: number;     // request -> playback end
  durationMs: number;  // audio buffer duration
}

export interface Player {
  speak(text: string): Promise<SpeakResult>;
  stop(): void;
  update(): void;           // call per frame
  isPlaying(): boolean;
  readonly events: EventTarget;
}

export function createPlayer(head: HeadBundle): Player {
  const ctx = new AudioContext();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  analyser.smoothingTimeConstant = 0.6;
  analyser.connect(ctx.destination);

  const driver = new VisemeDriver(head, analyser);
  const events = new EventTarget();

  let source: AudioBufferSourceNode | null = null;
  let playing = false;

  async function speak(text: string): Promise<SpeakResult> {
    stop();
    if (ctx.state === "suspended") await ctx.resume();

    const t0 = performance.now();
    const res = await fetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    if (!res.ok) throw new Error(`tts http ${res.status}: ${await res.text()}`);
    const ttfbMs = performance.now() - t0;

    const buf = await ctx.decodeAudioData(await res.arrayBuffer());

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(analyser);
    source = src;
    playing = true;
    events.dispatchEvent(new Event("start"));

    const done = new Promise<void>((resolve) => {
      src.onended = () => {
        if (source === src) {
          playing = false;
          source = null;
          driver.resetMouth();
          events.dispatchEvent(new Event("end"));
        }
        resolve();
      };
    });
    src.start();
    await done;
    const totalMs = performance.now() - t0;
    return { ttfbMs, totalMs, durationMs: buf.duration * 1000 };
  }

  function stop() {
    if (source) {
      try { source.stop(); } catch {}
      source.disconnect();
      source = null;
    }
    if (playing) {
      playing = false;
      driver.resetMouth();
      events.dispatchEvent(new Event("end"));
    }
  }

  function update() {
    if (playing) driver.update();
  }

  return {
    speak, stop, update, events,
    isPlaying: () => playing,
  };
}
