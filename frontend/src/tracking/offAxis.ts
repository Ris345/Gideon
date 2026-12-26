import * as THREE from "three";
import { config } from "../config";
import type { ViewerPose } from "./mouseFallback";

/**
 * Head-coupled off-axis projection (Kooima / Robinett).
 * Treats the monitor as a window in the XY plane at z = 0 in world space.
 * The camera is placed at the viewer's eye position (+z) and the projection
 * matrix is built as an asymmetric frustum through the monitor rectangle,
 * giving genuine parallax: the head appears to sit *inside* the screen.
 */
export function applyOffAxis(camera: THREE.PerspectiveCamera, viewer: ViewerPose) {
  const near = 0.05;
  const far = 10;
  const hw = config.monitor.widthMeters * 0.5;
  const hh = config.monitor.heightMeters * 0.5;
  const vx = viewer.x, vy = viewer.y, vz = Math.max(viewer.z, 0.05);

  const left   = ((-hw - vx) * near) / vz;
  const right  = (( hw - vx) * near) / vz;
  const top    = (( hh - vy) * near) / vz;
  const bottom = ((-hh - vy) * near) / vz;

  camera.projectionMatrix.makePerspective(left, right, top, bottom, near, far);
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();

  camera.position.set(vx, vy, vz);
  camera.quaternion.identity(); // look straight down -z
}
