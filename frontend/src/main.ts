import "./config";
import * as THREE from "three";
import { createListener, isStopCommand } from "./handsFree";
import { watchLips, type LipHistory } from "./lips";
import { needsCamera } from "./visual";
import { watchThumbs, type Thumb } from "./gestures";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { KTX2Loader } from "three/examples/jsm/loaders/KTX2Loader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";

// === Phase 1 + Phase 2 (mouth-from-audio) rebuild. ===

const diagEl = document.createElement("div");
diagEl.style.cssText = "position:fixed;top:8px;left:8px;color:#4fe3ff;font:11px ui-monospace,monospace;opacity:0.9;pointer-events:none;white-space:pre;z-index:9999;";
document.body.appendChild(diagEl);
const diag: Record<string, string | number> = { phase: "boot" };
function updateDiag() {
  diagEl.textContent = Object.entries(diag).map(([k, v]) => `${k}: ${v}`).join("\n");
}
window.addEventListener("error", (e) => { diag.err = (e.error && e.error.message) || e.message; updateDiag(); });
window.addEventListener("unhandledrejection", (e) => { diag.rej = String(e.reason?.message ?? e.reason); updateDiag(); });

async function run() {
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;display:block;";
  document.body.appendChild(canvas);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  const w0 = window.innerWidth, h0 = window.innerHeight;
  renderer.setSize(w0, h0, false);
  renderer.setClearColor(0x000000, 1);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, w0 / h0, 0.01, 10);
  camera.position.set(0, 0, 1.2);
  camera.lookAt(0, 0, 0);

  diag.phase = "loading head"; updateDiag();

  // --- Head load (KTX2 + Meshopt; basis transcoder served locally) ---
  const ktx2 = new KTX2Loader().setTranscoderPath("/basis/").detectSupport(renderer);
  const loader = new GLTFLoader();
  loader.setKTX2Loader(ktx2);
  loader.setMeshoptDecoder(MeshoptDecoder);

  let face: THREE.Mesh | null = null;
  let headRoot: THREE.Object3D | null = null;
  const morphDict: Record<string, number> = {};
  let points: THREE.Points | null = null;

  try {
    const gltf = await loader.loadAsync("/models/facecap.glb");
    headRoot = gltf.scene;

    // Pick the face (largest mesh with morph targets). Drop everything else.
    let bestVerts = -1;
    const all: THREE.Mesh[] = [];
    headRoot.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        all.push(m);
        const v = m.geometry?.attributes?.position?.count ?? 0;
        if (v > bestVerts && m.morphTargetDictionary) { bestVerts = v; face = m; }
      }
    });
    for (const m of all) {
      if (m === face) continue;
      m.visible = false;
      m.parent?.remove(m);
      m.geometry?.dispose?.();
    }

    const faceMesh = face as THREE.Mesh | null;
    if (!faceMesh) throw new Error("no face mesh with morph targets");

    // Black opaque shell so anything inside the head is occluded.
    faceMesh.material = new THREE.MeshBasicMaterial({
      color: 0x000000,
      side: THREE.FrontSide,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });

    // Cyan particle cloud that shares the face's geometry so it inherits
    // GPU morph animation automatically — no CPU morph loop needed.
    const pointsGeo = faceMesh.geometry;
    const pointsMat = new THREE.PointsMaterial({
      color: 0x4fe3ff,
      size: 2.0,
      sizeAttenuation: false,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    points = new THREE.Points(pointsGeo, pointsMat);
    // morphAttributes live on the geometry; three.js auto-enables
    // morphTargets on PointsMaterial when they exist.
    (points as any).morphTargetDictionary = faceMesh.morphTargetDictionary;
    (points as any).morphTargetInfluences = faceMesh.morphTargetInfluences;
    faceMesh.add(points);

    // Morph dict (strip the blendShape1. prefix facecap uses).
    for (const [name, idx] of Object.entries(faceMesh.morphTargetDictionary!)) {
      morphDict[name.replace(/^blendShape1\./, "")] = idx as number;
    }

    // Auto-fit: measure bbox, scale to ~1.1 m tall, recenter at origin.
    const box = new THREE.Box3().setFromObject(headRoot);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const s = 1.1 / Math.max(size.y, 1e-4);
    headRoot.scale.setScalar(s);
    headRoot.position.copy(center).multiplyScalar(-s);
    scene.add(headRoot);

    diag.phase = "running";
    diag.scale = s.toFixed(3);
    diag.morphs = Object.keys(morphDict).length;
  } catch (err) {
    diag.phase = "head failed";
    diag.err = (err as Error).message;
  }
  diag.w = w0; diag.h = h0; diag.dpr = window.devicePixelRatio;
  updateDiag();

  // --- Audio-driven mouth ---
  const audioCtx = new AudioContext();

  // Warmth chain: TTS audio → gentle high-shelf cut (reduces sibilance/sharpness)
  //                        → low-mid boost (chest / body)
  //                        → soft saturation via WaveShaper (adds harmonic richness)
  //                        → analyser (mouth sync) → destination
  const highCut = audioCtx.createBiquadFilter();
  highCut.type = "highshelf";
  highCut.frequency.value = 6000;
  highCut.gain.value = -3;              // -3 dB above 6 kHz: less harsh

  const warmBoost = audioCtx.createBiquadFilter();
  warmBoost.type = "peaking";
  warmBoost.frequency.value = 220;      // body/chest frequency
  warmBoost.Q.value = 0.9;
  warmBoost.gain.value = 3;             // +3 dB around 220 Hz: fuller voice

  // Mild tape-like saturation: x - x^3/3 clipped is a classic warm non-linearity.
  const shaper = audioCtx.createWaveShaper();
  {
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) {
      const x = (i / (curve.length - 1)) * 2 - 1;
      curve[i] = Math.tanh(x * 1.5); // 1.5x drive, tanh = soft clip
    }
    shaper.curve = curve;
    shaper.oversample = "4x";
  }

  const makeup = audioCtx.createGain();
  makeup.gain.value = 0.9;              // compensate loudness after boost + shaping

  const analyser = audioCtx.createAnalyser();
  analyser.fftSize = 1024;
  analyser.smoothingTimeConstant = 0.55;

  highCut.connect(warmBoost);
  warmBoost.connect(shaper);
  shaper.connect(makeup);
  makeup.connect(analyser);
  analyser.connect(audioCtx.destination);
  const tdata = new Uint8Array(new ArrayBuffer(analyser.fftSize));
  const fdata = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
  let currentSource: AudioBufferSourceNode | null = null;
  let speaking = false;
  let lastPhrase = "Hello, I'm Gideon. I'm made of light.";
  let streamedSources: AudioBufferSourceNode[] = [];
  let streamAbort: AbortController | null = null;

  function setMorph(name: string, v: number) {
    if (!face) return;
    const i = morphDict[name];
    if (i === undefined) return;
    face.morphTargetInfluences![i] = Math.max(0, Math.min(1, v));
  }

  let jawS = 0, funS = 0, pucS = 0, smiS = 0;
  function driveMouth() {
    analyser.getByteTimeDomainData(tdata);
    analyser.getByteFrequencyData(fdata);
    let sumSq = 0;
    for (let i = 0; i < tdata.length; i++) { const v = (tdata[i] - 128) / 128; sumSq += v * v; }
    const rms = Math.sqrt(sumSq / tdata.length);
    const binHz = audioCtx.sampleRate / analyser.fftSize;
    const binFor = (hz: number) => Math.min(fdata.length - 1, Math.max(0, Math.floor(hz / binHz)));
    const avg = (a: number, b: number) => {
      let s = 0; for (let i = a; i < b; i++) s += fdata[i]; return s / Math.max((b - a) * 255, 1);
    };
    const lo = avg(binFor(80), binFor(500));
    const mi = avg(binFor(500), binFor(2000));
    const hi = avg(binFor(2000), binFor(4000));
    const tj = Math.min(0.9, rms * 4.5);
    const tf = Math.min(0.7, lo * 1.4);
    const tp = Math.min(0.6, mi * 1.2);
    const ts = Math.min(0.6, hi * 1.5);
    const ease = (p: number, n: number) => p + (n - p) * (n > p ? 0.55 : 0.17);
    jawS = ease(jawS, tj); funS = ease(funS, tf); pucS = ease(pucS, tp); smiS = ease(smiS, ts);
    setMorph("jawOpen", jawS);
    setMorph("mouthFunnel", funS);
    setMorph("mouthPucker", pucS);
    setMorph("mouthSmileLeft", smiS);
    setMorph("mouthSmileRight", smiS);
  }
  function resetMouth() {
    jawS = funS = pucS = smiS = 0;
    for (const n of ["jawOpen", "mouthFunnel", "mouthPucker", "mouthSmileLeft", "mouthSmileRight"]) setMorph(n, 0);
  }

  async function speak(text: string) {
    if (currentSource) { try { currentSource.stop(); } catch {} currentSource = null; }
    if (audioCtx.state === "suspended") await audioCtx.resume();
    const t0 = performance.now();
    const res = await fetch("/api/tts", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }),
    });
    if (!res.ok) throw new Error(`tts http ${res.status}`);
    const buf = await audioCtx.decodeAudioData(await res.arrayBuffer());
    const src = audioCtx.createBufferSource();
    src.buffer = buf;
    src.connect(highCut);
    src.onended = () => { if (currentSource === src) { currentSource = null; speaking = false; resetMouth(); } };
    currentSource = src;
    speaking = true;
    src.start();
    diag.lastTts = `${Math.round(performance.now() - t0)} ms`;
    updateDiag();
  }
  function stopSpeech() {
    if (currentSource) { try { currentSource.stop(); } catch {} currentSource = null; }
    for (const s of streamedSources) { try { s.stop(); } catch {} }
    streamedSources = [];
    if (streamAbort) { streamAbort.abort(); streamAbort = null; }
    speaking = false;
    resetMouth();
  }

  /**
   * Stream reply audio from /api/converse. Each framed MP3 is decoded and
   * scheduled gapless on the audio timeline, so the head starts talking
   * before the LLM has finished generating.
   */
  async function streamConverse(text: string): Promise<void> {
    if (currentSource) { try { currentSource.stop(); } catch {} currentSource = null; }
    streamedSources = [];
    if (audioCtx.state === "suspended") await audioCtx.resume();

    const image = visionEnabled && needsCamera(text) ? grabFrameBase64() : null;
    diag.sentImage = image ? `${Math.round(image.length / 1024)} KB` : "no";
    updateDiag();

    const turnId = crypto.randomUUID();
    streamAbort = new AbortController();
    const res = await fetch("/api/converse", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, image, location: userLocation, turnId }),
      signal: streamAbort.signal,
    });
    if (!res.ok || !res.body) throw new Error(`converse http ${res.status}`);

    diag.method = res.headers.get("X-Gideon-Method") ?? "?";
    updateDiag();

    speaking = true;
    const reader = res.body.getReader();
    let leftover = new Uint8Array(0);
    let nextStart = audioCtx.currentTime + 0.05;
    let scheduled = 0;
    let firstAudioAt = 0;

    // No-op now — we wait on the last source's onended explicitly at the end
    // of this function so the caller's `await streamConverse` blocks until
    // audio has actually finished playing, not merely been scheduled.
    const scheduleEndWatcher = () => {};

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      // Accumulate + parse framed chunks.
      const merged = new Uint8Array(leftover.length + value.length);
      merged.set(leftover); merged.set(value, leftover.length);
      let off = 0;
      while (merged.length - off >= 4) {
        const len = new DataView(merged.buffer, merged.byteOffset + off, 4).getUint32(0, false);
        if (len === 0) { // end marker
          off += 4;
          continue;
        }
        if (merged.length - off - 4 < len) break;
        const mp3 = merged.slice(off + 4, off + 4 + len);
        off += 4 + len;
        try {
          const audioBuf = await audioCtx.decodeAudioData(mp3.slice().buffer);
          const src = audioCtx.createBufferSource();
          src.buffer = audioBuf;
          src.connect(highCut);
          const startAt = Math.max(nextStart, audioCtx.currentTime + 0.02);
          src.start(startAt);
          nextStart = startAt + audioBuf.duration;
          streamedSources.push(src);
          scheduled++;
          if (!firstAudioAt) {
            rateableTurn = turnId; // she has started talking: thumbs now count
            firstAudioAt = performance.now();
            diag.firstAudio = `${Math.round(firstAudioAt - (window as any).__ttsStart)} ms`;
            updateDiag();
          }
          scheduleEndWatcher();
        } catch (err) {
          console.warn("decode failed", err);
        }
      }
      leftover = merged.slice(off);
    }
    diag.sentences = scheduled;
    updateDiag();

    // Wait for the last audio source to finish playing before returning.
    // If no audio was scheduled (empty response / early error), return now.
    if (streamedSources.length > 0) {
      const last = streamedSources[streamedSources.length - 1];
      await new Promise<void>((resolve) => {
        const prior = last.onended as ((this: AudioScheduledSourceNode, ev: Event) => void) | null;
        last.onended = (ev) => {
          if (typeof prior === "function") prior.call(last, ev);
          resolve();
        };
      });
    }

    // Playback is actually done (or was interrupted and sources were stopped).
    speaking = false;
    resetMouth();
    streamedSources = [];
    if (rateableTurn === turnId) rateableUntil = performance.now() + RATE_WINDOW_MS;
  }

  // --- Thumbs up / down feedback on the latest reply ---
  const RATE_WINDOW_MS = 60_000;
  let rateableTurn: string | null = null;
  let rateableUntil = Infinity;
  let tintTimer = 0;

  function tintHead(color: number) {
    if (!points) return;
    const mat = points.material as THREE.PointsMaterial;
    mat.color.setHex(color);
    clearTimeout(tintTimer);
    tintTimer = window.setTimeout(() => mat.color.setHex(0x4fe3ff), 900);
  }

  async function sendFeedback(rating: Thumb) {
    const turnId = rateableTurn;
    if (!turnId) return;
    try {
      const res = await fetch("/api/feedback", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ turnId, rating }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? `http ${res.status}`);
      tintHead(rating === "up" ? 0x5dff9b : 0xff5d5d);
      diag.feedback = rating === "up" ? "👍 saved" : "👎 saved";
    } catch (err) {
      diag.feedback = `not saved: ${(err as Error).message}`;
    }
    updateDiag();
  }

  // --- Geolocation (one-time ask, cached) ---
  let userLocation: { lat: number; lng: number } | null = null;
  if ("geolocation" in navigator) {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        userLocation = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        diag.loc = `${userLocation.lat.toFixed(2)},${userLocation.lng.toFixed(2)}`;
        updateDiag();
      },
      (err) => {
        diag.loc = `denied: ${err.message}`;
        updateDiag();
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 10 * 60 * 1000 },
    );
  }

  // --- Webcam vision feed ---
  let videoEl: HTMLVideoElement | null = null;
  let camStream: MediaStream | null = null;
  const captureCanvas = document.createElement("canvas");
  let visionEnabled = true;

  async function ensureCam(): Promise<void> {
    if (videoEl && camStream) return;
    try {
      camStream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1280 },
          height: { ideal: 720 },
          facingMode: "user",
        },
        audio: false,
      });
      videoEl = document.createElement("video");
      videoEl.autoplay = true; videoEl.playsInline = true; videoEl.muted = true;
      videoEl.srcObject = camStream;
      videoEl.style.cssText = "position:fixed;bottom:8px;right:8px;width:160px;height:120px;opacity:0.35;border:1px solid #4fe3ff44;border-radius:4px;pointer-events:none;z-index:9999;";
      document.body.appendChild(videoEl);
      await new Promise<void>((r) => (videoEl!.onloadedmetadata = () => r()));
      await videoEl.play();
      diag.cam = "on"; updateDiag();
    } catch (err) {
      diag.cam = "denied"; updateDiag();
      console.warn("webcam unavailable:", err);
    }
  }

  function grabFrameBase64(maxSide = 1024, quality = 0.92): string | null {
    if (!videoEl || !camStream || videoEl.readyState < 2) return null;
    const vw = videoEl.videoWidth, vh = videoEl.videoHeight;
    if (!vw || !vh) return null;
    const scale = Math.min(1, maxSide / Math.max(vw, vh));
    const w = Math.round(vw * scale), h = Math.round(vh * scale);
    captureCanvas.width = w; captureCanvas.height = h;
    const ctx2d = captureCanvas.getContext("2d")!;
    ctx2d.drawImage(videoEl, 0, 0, w, h);
    const dataUrl = captureCanvas.toDataURL("image/jpeg", quality);
    return dataUrl.split(",")[1] ?? null;
  }

  // Kick the camera off during startup so the stream is warm when the user talks.
  const camReady = ensureCam();
  camReady.then(async () => {
    if (!videoEl) return;
    try {
      await watchThumbs({
        video: videoEl,
        isActive: () => rateableTurn !== null && performance.now() < rateableUntil,
        onThumb: sendFeedback,
      });
      diag.gestures = "on";
    } catch (err) {
      diag.gestures = "unavailable";
      console.warn("gesture recognition unavailable:", err);
    }
    updateDiag();
  });

  // --- Push-to-talk (spacebar) ---
  let recorder: MediaRecorder | null = null;
  let chunks: Blob[] = [];
  let micStream: MediaStream | null = null;
  let spaceHeld = false;
  let captureStart = 0;
  // Stays true from the moment recording starts until playback finishes.
  // Blocks a second turn starting while the first is still mid-pipeline.
  let turnActive = false;
  // Bumped when a turn starts or is interrupted, so a stale turn can tell it
  // has been superseded and must not speak or clear the new turn's state.
  let turnSeq = 0;

  async function ensureMic(): Promise<MediaStream> {
    if (micStream) return micStream;
    micStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    });
    return micStream;
  }

  // Wrapped in an object so the inner promise isn't flattened by `await`.
  async function beginRecording(): Promise<{ wait: Promise<Blob> }> {
    const stream = await ensureMic();
    chunks = [];
    recorder = new MediaRecorder(stream, { mimeType: "audio/webm;codecs=opus" });
    recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
    const wait = new Promise<Blob>((resolve) => {
      recorder!.onstop = () => resolve(new Blob(chunks, { type: "audio/webm" }));
    });
    captureStart = performance.now();
    recorder.start();
    diag.ptt = "recording"; updateDiag();
    return { wait };
  }

  async function finishRecording(wait: Promise<Blob>): Promise<Blob> {
    if (recorder && recorder.state !== "inactive") recorder.stop();
    return wait;
  }

  async function sendTurn(audio: Blob, seq: number) {
    const captureMs = Math.round(performance.now() - captureStart);
    const fd = new FormData();
    fd.append("audio", audio, audio.type === "audio/wav" ? "clip.wav" : "clip.webm");

    diag.ptt = "transcribing"; updateDiag();
    const sttT = performance.now();
    const sttRes = await fetch("/api/stt", { method: "POST", body: fd });
    if (sttRes.status === 429) {
      const { error } = await sttRes.json() as { error: string };
      speechSynthesis.speak(new SpeechSynthesisUtterance(error)); // the browser's own voice is free
      throw new Error(error);
    }
    if (!sttRes.ok) throw new Error(`stt http ${sttRes.status}`);
    const { text } = await sttRes.json() as { text: string };
    const sttMs = Math.round(performance.now() - sttT);
    if (seq !== turnSeq) return; // interrupted while transcribing
    diag.heard = text.slice(0, 60);

    if (!text.trim()) { diag.ptt = "heard nothing"; updateDiag(); return; }

    rateableTurn = null; // new turn: the previous reply is no longer rateable
    rateableUntil = Infinity;
    diag.ptt = "thinking+speaking"; updateDiag();
    const convT = performance.now();
    (window as any).__ttsStart = convT;
    await streamConverse(text);
    const convMs = Math.round(performance.now() - convT);

    diag.ptt = "idle";
    diag.latency = `cap ${captureMs} · stt ${sttMs} · converse ${convMs}`;
    updateDiag();
    console.table({ capture: captureMs, stt: sttMs, converse: convMs });

    try {
      const u = await (await fetch("/api/usage")).json();
      diag.today = `$${u.today.spent.toFixed(3)} of $${u.today.limit.toFixed(2)}`;
      diag.speech = `$${u.speechToday.spent.toFixed(3)} of $${u.speechToday.limit.toFixed(2)}`;
      diag.cost = `$${u.totalCost} · ${u.turns}t · in ${u.llm.inputTokens} (${u.llm.cachedTokens} cached) out ${u.llm.outputTokens}`;
      updateDiag();
    } catch {}
  }

  function interrupt() {
    stopSpeech(); // also aborts the request, which cancels the backend's work
    turnActive = false;
    turnSeq++;
    rateableUntil = performance.now() + RATE_WINDOW_MS;
    diag.ptt = "interrupted"; updateDiag();
  }

  let pttPromise: Promise<Blob> | null = null;
  window.addEventListener("keydown", async (e) => {
    if (e.code === "Space" && !e.repeat) {
      e.preventDefault();
      // Space interrupts anything in flight (speaking OR mid-pipeline).
      if (turnActive) {
        interrupt();
        return;
      }
      if (spaceHeld) return;
      spaceHeld = true;
      turnActive = true;
      turnSeq++;
      try { pttPromise = (await beginRecording()).wait; }
      catch (err) { diag.err = (err as Error).message; updateDiag(); spaceHeld = false; turnActive = false; }
    }
    if (e.key === "t") {
      const text = prompt("say:", lastPhrase);
      if (!text) return;
      lastPhrase = text;
      try { await speak(text); } catch (err) { diag.err = (err as Error).message; updateDiag(); }
    } else if (e.key === "p") {
      try { await speak(lastPhrase); } catch (err) { diag.err = (err as Error).message; updateDiag(); }
    } else if (e.key === "s") {
      stopSpeech();
    } else if (e.key === "r") {
      try {
        const r = await fetch("/api/reset", { method: "POST" });
        const j = await r.json();
        diag.ptt = `history cleared (${j.cleared})`;
        updateDiag();
      } catch (err) { diag.err = (err as Error).message; updateDiag(); }
    } else if (e.key === "h") {
      handsFree = !handsFree;
      localStorage.setItem("gideon.handsFree", handsFree ? "on" : "off");
      diag.mic = handsFree ? "starting" : "off (h)";
      updateDiag();
    } else if (e.key === "v") {
      visionEnabled = !visionEnabled;
      diag.vision = visionEnabled ? "on" : "off";
      if (videoEl) videoEl.style.opacity = visionEnabled ? "0.35" : "0.1";
      updateDiag();
    }
  });

  window.addEventListener("keyup", async (e) => {
    if (e.code !== "Space" || !spaceHeld) return;
    e.preventDefault();
    spaceHeld = false;
    if (!pttPromise || !recorder) { turnActive = false; return; }
    const wait = pttPromise;
    pttPromise = null;
    await runTurn(async () => finishRecording(wait));
  });

  async function runTurn(getAudio: () => Promise<Blob>) {
    const seq = ++turnSeq;
    turnActive = true;
    try {
      await sendTurn(await getAudio(), seq);
    } catch (err) {
      if (seq === turnSeq) {
        diag.ptt = "error";
        diag.err = (err as Error).message;
        updateDiag();
      }
    } finally {
      if (seq === turnSeq) turnActive = false;
    }
  }

  // --- Hands-free listening (default on; "h" mutes it, Space still works) ---
  let handsFree = localStorage.getItem("gideon.handsFree") !== "off";
  let busyUntil = 0; // short gap after Gideon stops, so she doesn't hear her own tail
  function isBusy(): boolean { return turnActive || speaking; }
  function shouldListen(): boolean {
    const now = performance.now();
    // While she's busy, keep listening for "stop", but only if the lip check can
    // tell your voice from hers.
    if (spaceHeld || (isBusy() && !lips)) busyUntil = now + 300;
    return handsFree && audioCtx.state === "running" && now >= busyUntil;
  }
  // Browsers may keep audio suspended until the first click or key press.
  const unlockAudio = () => { if (audioCtx.state === "suspended") void audioCtx.resume(); };
  window.addEventListener("pointerdown", unlockAudio);
  window.addEventListener("keydown", unlockAudio);
  diag.mic = !handsFree ? "off (h)" : audioCtx.state === "running" ? "starting" : "click once to start";
  updateDiag();

  async function checkForStop(wav: Blob) {
    const seq = turnSeq;
    const fd = new FormData();
    fd.append("audio", wav, "clip.wav");
    try {
      const { text } = await (await fetch("/api/stt", { method: "POST", body: fd })).json() as { text?: string };
      if (text && seq === turnSeq && isBusy() && isStopCommand(text)) interrupt();
    } catch (err) {
      console.warn("stop check failed:", err);
    }
  }

  // Only accept speech while the person on camera is moving their lips, so
  // background music or TV is ignored. Without a camera, any speech counts.
  let lips: LipHistory | null = null;
  camReady.then(async () => {
    if (videoEl) lips = await watchLips(videoEl, shouldListen);
    diag.lips = lips ? "on" : "no camera: any voice counts";
  }).catch((err) => {
    diag.lips = "unavailable: any voice counts";
    console.warn("lip check unavailable:", err);
  }).finally(updateDiag);

  createListener({
    audioContext: audioCtx,
    getStream: ensureMic,
    shouldListen,
    isBusy,
    onState: (state) => { diag.mic = handsFree ? state : "off (h)"; updateDiag(); },
    onUtterance: (wav, startedAt) => {
      const verdict = lips?.during(startedAt, performance.now());
      if (verdict) {
        diag.lips = `${verdict.talking ? "you" : "ignored"}: ${verdict.reason} (${verdict.movement.toFixed(3)})`;
        updateDiag();
        if (!verdict.talking) {
          diag.lastIgnored = `${new Date().toLocaleTimeString()} ${verdict.reason} (${verdict.movement.toFixed(3)})`;
          updateDiag();
          return;
        }
      }
      if (isBusy()) { void checkForStop(wav); return; }
      captureStart = performance.now();
      void runTurn(async () => wav);
    },
  }).catch((err) => {
    diag.mic = "hands-free unavailable, hold space";
    updateDiag();
    console.warn("hands-free unavailable:", err);
  });

  // --- Render loop ---
  let frames = 0;
  const t0 = performance.now();
  function loop() {
    const t = (performance.now() - t0) / 1000;
    if (headRoot) headRoot.rotation.y = Math.sin(t * 0.4) * 0.15;
    if (face) {
      // Idle: eye blinks only. No idle jaw — mouth reserved for audio.
      const infs = face.morphTargetInfluences!;
      const bL = morphDict["eyeBlinkLeft"], bR = morphDict["eyeBlinkRight"];
      const blink = (Math.sin(t * 0.9) > 0.985) ? 1 : 0;
      if (bL !== undefined) infs[bL] = blink;
      if (bR !== undefined) infs[bR] = blink;
      if (speaking) driveMouth();
    }
    renderer.render(scene, camera);
    frames++;
    if (frames % 60 === 0) { diag.frames = frames; updateDiag(); }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  window.addEventListener("resize", () => {
    const W = window.innerWidth, H = window.innerHeight;
    renderer.setSize(W, H, false);
    camera.aspect = W / H; camera.updateProjectionMatrix();
    diag.w = W; diag.h = H; updateDiag();
  });

  (window as any).__gideon = { scene, camera, renderer, face, points, morphDict, speak, stopSpeech };
}

run();
