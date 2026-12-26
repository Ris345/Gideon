import { FilesetResolver, FaceLandmarker } from "@mediapipe/tasks-vision";
import { config } from "../config";
import type { ViewerPose } from "./mouseFallback";

const WASM_CDN = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22/wasm";

export interface TrackerHandle {
  read: () => ViewerPose;
  dispose: () => void;
  active: boolean;
}

export async function createFaceTracker(): Promise<TrackerHandle> {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { width: 640, height: 480, facingMode: "user" },
    audio: false,
  });

  const video = document.createElement("video");
  video.autoplay = true;
  video.playsInline = true;
  video.muted = true;
  video.srcObject = stream;
  video.style.cssText = "position:fixed;bottom:8px;right:8px;width:120px;height:90px;opacity:0.25;border:1px solid #4fe3ff33;pointer-events:none;";
  document.body.appendChild(video);
  await new Promise<void>((resolve) => (video.onloadedmetadata = () => resolve()));
  await video.play();

  const vision = await FilesetResolver.forVisionTasks(WASM_CDN);
  const landmarker = await FaceLandmarker.createFromOptions(vision, {
    baseOptions: { modelAssetPath: "/models/face_landmarker.task", delegate: "GPU" },
    runningMode: "VIDEO",
    numFaces: 1,
    outputFacialTransformationMatrixes: true,
  });

  let last: ViewerPose = { x: 0, y: 0, z: config.viewer.defaultDistance, source: "camera" };
  let disposed = false;

  function tick() {
    if (disposed) return;
    const now = performance.now();
    const res = landmarker.detectForVideo(video, now);
    const lm = res.faceLandmarks?.[0];
    if (lm && lm.length > 0) {
      // Landmark 1 is nose tip in MediaPipe's 478-point mesh.
      // Mirror x (video is user-facing).
      const nx = 1 - lm[1].x;
      const ny = lm[1].y;
      const tx = (nx - 0.5) * 2 * config.viewer.range.x;
      const ty = -(ny - 0.5) * 2 * config.viewer.range.y;
      // Simple smoothing.
      last = {
        x: last.x * 0.7 + tx * 0.3,
        y: last.y * 0.7 + ty * 0.3,
        z: config.viewer.defaultDistance,
        source: "camera",
      };
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  return {
    read: () => last,
    active: true,
    dispose() {
      disposed = true;
      stream.getTracks().forEach((t) => t.stop());
      video.remove();
      landmarker.close();
    },
  };
}
