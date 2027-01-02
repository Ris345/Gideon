/**
 * Hands-free listening: detects speech on the open mic and hands back each
 * utterance as a WAV. Detection (Silero VAD) runs in the browser; audio only
 * leaves the page once someone has actually spoken.
 */
/** Long background noise must not turn into a long, billed transcription. */
const MAX_CLIP_SAMPLES = 60 * 16_000;

export const VAD_TUNING = {
  positiveSpeechThreshold: 0.35, // sensitive: the lip check filters out music
  negativeSpeechThreshold: 0.25,
  redemptionMs: 1000,  // silence that ends an utterance; raise if it cuts you off
  preSpeechPadMs: 400, // audio kept from before speech was detected
  minSpeechMs: 130,    // short enough for a quick "yes"
};

/** Is this someone telling Gideon to stop talking, rather than mentioning "stop"? */
export function isStopCommand(text: string): boolean {
  const words = text.toLowerCase().replace(/[^a-z' ]/g, " ").trim().split(/\s+/)
    .filter((w) => !["gideon", "please", "ok", "okay", "hey", "now", "just"].includes(w));
  return words.length > 0 && words.length <= 4 &&
    /^(stop( (it|that|talking|speaking|stop))*|be quiet|quiet|shut up|enough|that's enough|cancel( that)?|never ?mind)$/.test(words.join(" "));
}

export async function createListener(opts: {
  audioContext: AudioContext;
  getStream: () => Promise<MediaStream>;
  /** Polled: whether the mic should be listening right now. */
  shouldListen: () => boolean;
  /** True while only "stop" matters, so short phrases are handed over sooner. */
  isBusy: () => boolean;
  onState: (state: "listening" | "hearing you" | "paused") => void;
  /** startedAt is a performance.now() time just before speech was detected. */
  onUtterance: (wav: Blob, startedAt: number) => void;
}): Promise<void> {
  const { MicVAD, utils } = await import("@ricky0123/vad-web");
  // Absolute URL: Vite's dev server refuses root-relative module imports from public/.
  const assets = `${location.origin}/vad/`;
  let startedAt = 0;
  const vad = await MicVAD.new({
    ...VAD_TUNING,
    model: "v5",
    baseAssetPath: assets,
    onnxWASMBasePath: assets,
    ortConfig: (ort) => { ort.env.wasm.numThreads = 1; },
    audioContext: opts.audioContext,
    getStream: opts.getStream,
    // Keep the mic open between turns; the defaults stop and re-request it.
    pauseStream: async () => {},
    resumeStream: async (stream) => stream,
    submitUserSpeechOnPause: false,
    startOnLoad: false,
    onSpeechStart: () => {
      startedAt = performance.now() - VAD_TUNING.preSpeechPadMs;
      opts.onState("hearing you");
    },
    onVADMisfire: () => opts.onState("listening"),
    onSpeechEnd: (audio) => {
      opts.onState("listening");
      if (opts.shouldListen()) {
        opts.onUtterance(new Blob([utils.encodeWAV(audio.slice(0, MAX_CLIP_SAMPLES), 1, 16000, 1, 16)], { type: "audio/wav" }), startedAt);
      }
    },
  });

  let quick = false;
  const sync = async () => {
    try {
      if (opts.isBusy() !== quick) {
        quick = !quick;
        vad.setOptions({ redemptionMs: quick ? 400 : VAD_TUNING.redemptionMs });
      }
      const want = opts.shouldListen();
      if (want && !vad.listening) { await vad.start(); opts.onState("listening"); }
      else if (!want && vad.listening) { await vad.pause(); opts.onState("paused"); }
    } catch (err) {
      console.warn("[hands-free]", err);
    }
    setTimeout(sync, 100);
  };
  await sync();
}
