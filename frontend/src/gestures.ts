/**
 * Thumbs up / down detection on the existing webcam <video>.
 * Runs entirely in the browser (MediaPipe); no frames are uploaded from here.
 */
export type Thumb = "up" | "down";

const SAMPLE_MS = 120;
const MIN_SCORE = 0.6;

/** Turns noisy per-frame labels into one event per deliberate, held gesture. */
export class ThumbHold {
  private current: Thumb | null = null;
  private since = 0;
  private lastSeen = 0;
  private fired = false;

  constructor(private holdMs = 600, private dropoutMs = 300) {}

  update(seen: Thumb | null, now: number): Thumb | null {
    if (this.current && now - this.lastSeen > this.dropoutMs) this.reset();
    if (!seen) return null;
    if (seen !== this.current) {
      this.current = seen;
      this.since = now;
      this.fired = false;
    }
    this.lastSeen = now;
    if (this.fired || now - this.since < this.holdMs) return null;
    this.fired = true; // must lower the hand (or flip it) before firing again
    return seen;
  }

  reset() {
    this.current = null;
    this.fired = false;
  }
}

export async function watchThumbs(opts: {
  video: HTMLVideoElement;
  /** Only run inference while there is a reply to rate. */
  isActive: () => boolean;
  onThumb: (thumb: Thumb) => void;
}): Promise<void> {
  const { FilesetResolver, GestureRecognizer } = await import("@mediapipe/tasks-vision");
  const vision = await FilesetResolver.forVisionTasks("/mediapipe");
  const recognizer = await GestureRecognizer.createFromOptions(vision, {
    baseOptions: { modelAssetPath: "/models/gesture_recognizer.task", delegate: "GPU" },
    runningMode: "VIDEO",
    numHands: 2,
  });

  const hold = new ThumbHold();
  const tick = () => {
    try {
      if (!opts.isActive()) hold.reset();
      else if (opts.video.readyState >= 2) {
        const now = performance.now();
        const top = recognizer.recognizeForVideo(opts.video, now).gestures
          .map((hand) => hand[0])
          .filter((g) => g && g.score >= MIN_SCORE);
        const up = top.some((g) => g.categoryName === "Thumb_Up");
        const down = top.some((g) => g.categoryName === "Thumb_Down");
        // One of each is ambiguous: ignore it.
        const thumb = hold.update(up === down ? null : up ? "up" : "down", now);
        if (thumb) opts.onThumb(thumb);
      }
    } catch (err) {
      console.warn("[gestures] frame failed:", err);
    }
    setTimeout(tick, SAMPLE_MS);
  };
  tick();
}
