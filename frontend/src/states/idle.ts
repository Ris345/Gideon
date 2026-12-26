import type { State, StateCtx } from "./stateMachine";

// 1D value noise for smooth drift.
function noise(seed: number, t: number) {
  const s = Math.sin(t * 0.7 + seed) * 0.6 + Math.sin(t * 0.23 + seed * 2.1) * 0.4;
  return s * 0.5;
}

let nextBlinkAt = 0;
let blinkStart = -1;

export const idle: State = {
  name: "idle",
  enter(ctx) {
    nextBlinkAt = ctx.t + 2 + Math.random() * 3;
    blinkStart = -1;
  },
  update(ctx: StateCtx) {
    const { head, t } = ctx;

    // Blink.
    if (blinkStart < 0 && t >= nextBlinkAt) blinkStart = t;
    if (blinkStart >= 0) {
      const d = t - blinkStart;
      const dur = 0.22;
      const v = d < dur * 0.4
        ? d / (dur * 0.4)
        : d < dur
          ? 1 - (d - dur * 0.4) / (dur * 0.6)
          : 0;
      head.setMorph("eyeBlinkLeft", v);
      head.setMorph("eyeBlinkRight", v);
      if (d >= dur) {
        blinkStart = -1;
        nextBlinkAt = t + 3 + Math.random() * 3;
      }
    }

    // Breathing — subtle jaw.
    const breath = (Math.sin(t * 2 * Math.PI * 0.25) * 0.5 + 0.5) * 0.06;
    head.setMorph("jawOpen", breath);

    // Head drift via root rotation.
    head.root.rotation.y = noise(1.3, t) * 0.08;
    head.root.rotation.x = noise(4.7, t) * 0.05;
  },
};
