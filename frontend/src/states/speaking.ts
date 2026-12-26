import type { State } from "./stateMachine";

/**
 * In Phase 2+ the mouth is driven directly by the audio player's VisemeDriver,
 * not by this state. This state only handles non-mouth cues (head sway).
 * When no audio is playing (manual key 4), a faint jaw pulse keeps the state
 * visually distinct from idle.
 */
export const speaking: State = {
  name: "speaking",
  update(ctx) {
    const { head, t } = ctx;
    head.root.rotation.y = Math.sin(t * 0.8) * 0.04;

    const player = (window as unknown as { __gideon: { player?: { isPlaying(): boolean } } }).__gideon.player;
    if (!player || !player.isPlaying()) {
      const pulse = (Math.sin(t * 2 * Math.PI * 2.4) * 0.5 + 0.5) * 0.25;
      head.setMorph("jawOpen", 0.08 + pulse);
    }
  },
};
