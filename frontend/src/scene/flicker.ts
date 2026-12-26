import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { config } from "../config";
import type { Particles } from "./particles";

export function createFlicker(bloom: UnrealBloomPass, particles: Particles) {
  const baseStrength = config.bloom.strength;
  const seed = Math.random() * 1000;

  // Cheap 1/f-ish flicker via a few summed sines.
  function flicker(t: number): number {
    return (
      0.55 * Math.sin(t * config.flicker.hz * 2 * Math.PI + seed) +
      0.30 * Math.sin(t * config.flicker.hz * 4.3 * Math.PI + seed * 1.3) +
      0.15 * Math.sin(t * config.flicker.hz * 11.1 * Math.PI + seed * 2.1)
    );
  }

  return {
    update(timeSec: number) {
      const f = flicker(timeSec);
      bloom.strength = baseStrength * (1 + config.flicker.bloomJitter * f);
      particles.setOpacity(1 - Math.abs(f) * config.flicker.opacityJitter);
    },
  };
}
