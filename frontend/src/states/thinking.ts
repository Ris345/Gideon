import type { State } from "./stateMachine";

export const thinking: State = {
  name: "thinking",
  update(ctx) {
    const { head, t } = ctx;
    // Eyes drift up-left; subtle squint.
    head.setMorph("eyeLookUpLeft", 0.45);
    head.setMorph("eyeLookUpRight", 0.45);
    head.setMorph("eyeLookOutLeft", 0.35);
    head.setMorph("eyeLookInRight", 0.35);
    head.setMorph("browDownLeft", 0.15);
    head.setMorph("browDownRight", 0.15);
    head.setMorph("mouthPressLeft", 0.1 + Math.sin(t * 1.3) * 0.05);
    head.setMorph("mouthPressRight", 0.1 + Math.sin(t * 1.3) * 0.05);
    head.root.rotation.y = -0.1 + Math.sin(t * 0.4) * 0.03;
    head.root.rotation.x = -0.05;
  },
};
