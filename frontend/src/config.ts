export const config = {
  particleCount: 20_000,
  particleSize: 2.0,          // pixels when sizeAttenuation=false
  particleSizeAttenuation: false,
  debugShowMesh: false,        // set true to see the base head in wireframe
  useOffAxis: false,           // Kooima head-coupled projection; disable while debugging
  useBloom: false,             // post-processing; disable while debugging
  bloom: { strength: 1.1, radius: 0.5, threshold: 0.0 },
  particleColor: "#4fe3ff",
  backend: "/api",
  debug: false,
  flicker: { bloomJitter: 0.18, opacityJitter: 0.12, hz: 7 },
  // Physical monitor (meters) — used for off-axis projection.
  monitor: { widthMeters: 0.31, heightMeters: 0.20 },
  viewer: {
    defaultDistance: 0.5,       // viewer this many meters in front of screen
    range: { x: 0.18, y: 0.12 } // half-range of lateral head movement in meters
  },
  head: {
    // Auto-fit the loaded mesh so its height equals targetHeightMeters,
    // then multiply by scaleMultiplier for fine tuning.
    targetHeightMeters: 0.17,
    scaleMultiplier: 1.0,
    position: [0, 0, -0.05] as [number, number, number],
    rotation: [0, 0, 0] as [number, number, number],
  },
};

declare global {
  interface Window {
    __gideon: { config: typeof config; [k: string]: unknown };
  }
}

window.__gideon = { config };
