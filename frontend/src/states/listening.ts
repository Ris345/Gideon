import type { State } from "./stateMachine";

export const listening: State = {
  name: "listening",
  update(ctx) {
    const { head, t } = ctx;
    head.setMorph("browInnerUp", 0.35);
    head.setMorph("eyeWideLeft", 0.25);
    head.setMorph("eyeWideRight", 0.25);
    // Slight head tilt.
    head.root.rotation.z = Math.sin(t * 1.5) * 0.06;
    head.root.rotation.y = Math.sin(t * 0.9) * 0.05;
  },
};
