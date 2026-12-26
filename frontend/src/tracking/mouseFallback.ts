import { config } from "../config";

export interface ViewerPose {
  x: number; // meters from screen center, +right
  y: number; // meters, +up
  z: number; // meters in front of screen (positive)
  source: "camera" | "mouse" | "none";
}

export function createMouseFallback(getActive: () => boolean) {
  let nx = 0.5, ny = 0.5;
  window.addEventListener("pointermove", (e) => {
    nx = e.clientX / window.innerWidth;
    ny = e.clientY / window.innerHeight;
  });

  function read(): ViewerPose {
    if (!getActive()) return { x: 0, y: 0, z: config.viewer.defaultDistance, source: "none" };
    return {
      x: (nx - 0.5) * 2 * config.viewer.range.x,
      y: -(ny - 0.5) * 2 * config.viewer.range.y,
      z: config.viewer.defaultDistance,
      source: "mouse",
    };
  }

  return { read };
}
