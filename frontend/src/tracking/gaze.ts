import { createFaceTracker, type TrackerHandle } from "./faceLandmarker";
import { createMouseFallback, type ViewerPose } from "./mouseFallback";

export interface Gaze {
  read: () => ViewerPose;
}

export async function createGaze(): Promise<Gaze> {
  let tracker: TrackerHandle | null = null;
  try {
    tracker = await createFaceTracker();
    console.log("[gaze] webcam tracking active");
  } catch (err) {
    console.warn("[gaze] webcam unavailable, falling back to mouse:", err);
  }
  const mouse = createMouseFallback(() => !tracker);
  return {
    read: () => (tracker ? tracker.read() : mouse.read()),
  };
}
