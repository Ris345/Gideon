import type { HeadBundle } from "../scene/head";
import type { ViewerPose } from "../tracking/mouseFallback";
import { idle } from "./idle";
import { listening } from "./listening";
import { thinking } from "./thinking";
import { speaking } from "./speaking";

export type StateName = "idle" | "listening" | "thinking" | "speaking";

export interface StateCtx {
  head: HeadBundle;
  viewer: ViewerPose;
  t: number;      // seconds since start
  dt: number;     // seconds since last frame
}

export interface State {
  name: StateName;
  enter?: (ctx: StateCtx) => void;
  update: (ctx: StateCtx) => void;
  exit?: (ctx: StateCtx) => void;
}

const states: Record<StateName, State> = { idle, listening, thinking, speaking };

export function createStateMachine(initial: StateName = "idle") {
  let current: State = states[initial];

  function set(name: StateName, ctx: StateCtx) {
    if (current.name === name) return;
    current.exit?.(ctx);
    // Reset morphs so states don't bleed between transitions.
    ctx.head.resetMorphs();
    current = states[name];
    current.enter?.(ctx);
    const hud = document.getElementById("hud");
    if (hud) hud.textContent = `gideon · ${name}`;
  }

  function update(ctx: StateCtx) {
    current.update(ctx);
  }

  function attachKeys(ctx: () => StateCtx) {
    window.addEventListener("keydown", (e) => {
      const map: Record<string, StateName> = {
        "1": "idle", "2": "listening", "3": "thinking", "4": "speaking",
      };
      const next = map[e.key];
      if (next) set(next, ctx());
    });
  }

  return { set, update, attachKeys, get current() { return current.name; } };
}
