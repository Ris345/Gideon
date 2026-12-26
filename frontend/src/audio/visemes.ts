import type { HeadBundle } from "../scene/head";

/**
 * Formant-ish mouth driver. We don't have Polly viseme marks, so we approximate
 * mouth shape from the live audio spectrum:
 *   RMS                     -> jawOpen         (how open)
 *   low band  (<500 Hz)     -> mouthFunnel     (oo / oh)
 *   mid band  (500-2000 Hz) -> mouthPucker     (uh / ah)
 *   high band (2-4 kHz)     -> mouthSmile      (ee / ih)
 * Each output is exponentially smoothed (separate attack / release).
 */
export class VisemeDriver {
  private jaw = 0;
  private funnel = 0;
  private pucker = 0;
  private smile = 0;

  private tdata: Uint8Array<ArrayBuffer>;
  private fdata: Uint8Array<ArrayBuffer>;

  constructor(private head: HeadBundle, private analyser: AnalyserNode) {
    this.tdata = new Uint8Array(new ArrayBuffer(analyser.fftSize));
    this.fdata = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
  }

  update() {
    this.analyser.getByteTimeDomainData(this.tdata);
    this.analyser.getByteFrequencyData(this.fdata);

    // RMS of the time-domain waveform, 0..1.
    let sumSq = 0;
    for (let i = 0; i < this.tdata.length; i++) {
      const v = (this.tdata[i] - 128) / 128;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / this.tdata.length);

    // FFT bin width = sampleRate / fftSize.
    const binHz = this.analyser.context.sampleRate / (this.analyser.fftSize);
    const binFor = (hz: number) => Math.min(this.fdata.length - 1, Math.max(0, Math.floor(hz / binHz)));
    const lo = this.bandAvg(binFor(80),   binFor(500));
    const mi = this.bandAvg(binFor(500),  binFor(2000));
    const hi = this.bandAvg(binFor(2000), binFor(4000));

    const targets = {
      jaw: clamp(rms * 4.5, 0, 0.9),
      funnel: clamp(lo * 1.4, 0, 0.7),
      pucker: clamp(mi * 1.2, 0, 0.6),
      smile: clamp(hi * 1.5, 0, 0.6),
    };

    // Attack ~15 ms, release ~80 ms, at 60 fps.
    const attack = 0.55, release = 0.17;
    this.jaw    = ease(this.jaw,    targets.jaw,    attack, release);
    this.funnel = ease(this.funnel, targets.funnel, attack, release);
    this.pucker = ease(this.pucker, targets.pucker, attack, release);
    this.smile  = ease(this.smile,  targets.smile,  attack, release);

    this.head.setMorph("jawOpen", this.jaw);
    this.head.setMorph("mouthFunnel", this.funnel);
    this.head.setMorph("mouthPucker", this.pucker);
    this.head.setMorph("mouthSmileLeft", this.smile);
    this.head.setMorph("mouthSmileRight", this.smile);
  }

  resetMouth() {
    this.jaw = this.funnel = this.pucker = this.smile = 0;
    for (const m of ["jawOpen", "mouthFunnel", "mouthPucker", "mouthSmileLeft", "mouthSmileRight"]) {
      this.head.setMorph(m, 0);
    }
  }

  private bandAvg(from: number, to: number): number {
    if (to <= from) return 0;
    let s = 0;
    for (let i = from; i < to; i++) s += this.fdata[i];
    return s / ((to - from) * 255);
  }
}

function clamp(v: number, lo: number, hi: number) { return v < lo ? lo : v > hi ? hi : v; }
function ease(prev: number, next: number, attack: number, release: number) {
  const k = next > prev ? attack : release;
  return prev + (next - prev) * k;
}
