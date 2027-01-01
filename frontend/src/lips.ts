/**
 * "Was that you?" check for hands-free mode: speech only counts if the person
 * on camera was moving their lips, which rules out music, TV and people out of
 * frame. Runs locally (MediaPipe). It does not recognise whose voice it is.
 */
const SAMPLE_MS = 100;
const KEEP_MS = 60_000;
const MIN_SAMPLES = 3;
/** Lip-gap change, as a share of face height, that counts as talking. */
const MIN_MOVEMENT = 0.012;

export type LipVerdict = { talking: boolean; reason: "moving" | "still" | "no face"; movement: number };

export class LipHistory {
  private samples: Array<{ at: number; gap: number }> = [];

  add(gap: number, at: number) {
    this.samples.push({ at, gap });
    while (this.samples[0].at < at - KEEP_MS) this.samples.shift();
  }

  during(from: number, to: number): LipVerdict {
    const gaps = this.samples.filter((s) => s.at >= from && s.at <= to)
      .map((s) => s.gap).sort((a, b) => a - b);
    if (gaps.length < MIN_SAMPLES) return { talking: false, reason: "no face", movement: 0 };
    // Drop the single largest value so one glitchy frame can't count as talking.
    const movement = gaps[gaps.length - 2] - gaps[0];
    const talking = movement >= MIN_MOVEMENT;
    return { talking, reason: talking ? "moving" : "still", movement };
  }
}

export async function watchLips(video: HTMLVideoElement, isActive: () => boolean): Promise<LipHistory> {
  const { FilesetResolver, FaceLandmarker } = await import("@mediapipe/tasks-vision");
  const vision = await FilesetResolver.forVisionTasks("/mediapipe");
  const landmarker = await FaceLandmarker.createFromOptions(vision, {
    baseOptions: { modelAssetPath: "/models/face_landmarker.task", delegate: "GPU" },
    runningMode: "VIDEO",
    numFaces: 1,
  });
  const history = new LipHistory();
  const tick = () => {
    try {
      if (isActive() && video.readyState >= 2) {
        const now = performance.now();
        const face = landmarker.detectForVideo(video, now).faceLandmarks[0];
        if (face) {
          const aspect = video.videoWidth / video.videoHeight; // landmarks are 0..1 per axis
          const dist = (a: number, b: number) =>
            Math.hypot((face[a].x - face[b].x) * aspect, face[a].y - face[b].y);
          history.add(dist(13, 14) / dist(10, 152), now); // inner lips / forehead to chin
        }
      }
    } catch (err) {
      console.warn("[lips] frame failed:", err);
    }
    setTimeout(tick, SAMPLE_MS);
  };
  tick();
  return history;
}
