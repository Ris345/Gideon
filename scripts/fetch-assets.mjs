// Downloads large binary assets that are deliberately not committed:
//   - facecap.glb        (Face Cap head model, from three.js examples)
//   - face_landmarker.task (MediaPipe FaceLandmarker model)
//   - gesture_recognizer.task (MediaPipe thumbs up/down model)
//
// Safe to re-run; skips files that already exist with non-zero size.

import { copyFile, mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const modelsDir = resolve(here, "..", "frontend", "public", "models");

const assets = [
  {
    name: "facecap.glb",
    url: "https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/models/gltf/facecap.glb",
  },
  {
    name: "face_landmarker.task",
    url: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
  },
  {
    name: "gesture_recognizer.task",
    url: "https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task",
    optional: true, // the app runs without it, minus thumbs feedback
  },
];

await mkdir(modelsDir, { recursive: true });

for (const a of assets) {
  const out = resolve(modelsDir, a.name);
  try {
    const s = await stat(out);
    if (s.size > 0) {
      console.log(`[assets] skip ${a.name} (${s.size} bytes)`);
      continue;
    }
  } catch {}
  console.log(`[assets] fetching ${a.name}`);
  let buf;
  try {
    const res = await fetch(a.url);
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
    buf = Buffer.from(await res.arrayBuffer());
  } catch (err) {
    console.error(`[assets] ${a.name} failed: ${err.cause?.message ?? err.message}`);
    if (a.optional) continue;
    process.exit(1);
  }
  await writeFile(out, buf);
  console.log(`[assets] wrote ${a.name} (${buf.length} bytes)`);
}

// Copy the basis_universal transcoder from three's node_modules so KTX2Loader
// doesn't need any CDN at runtime (ad-blockers sometimes kill jsdelivr).
const basisSrc = resolve(here, "..", "node_modules", "three", "examples", "jsm", "libs", "basis");
const basisDst = resolve(here, "..", "frontend", "public", "basis");
try {
  await mkdir(basisDst, { recursive: true });
  const files = await readdir(basisSrc);
  for (const f of files) {
    const from = resolve(basisSrc, f);
    const to = resolve(basisDst, f);
    try {
      const d = await stat(to);
      if (d.size > 0) { console.log(`[assets] skip basis/${f}`); continue; }
    } catch {}
    await copyFile(from, to);
    console.log(`[assets] copied basis/${f}`);
  }
} catch (err) {
  console.warn(`[assets] basis copy skipped:`, err?.message ?? err);
}

// Browser runtimes served locally. Always overwritten so they stay in step
// with the installed package versions.
const modules = resolve(here, "..", "node_modules");
const publicDir = resolve(here, "..", "frontend", "public");
async function copyInto(dir, from, files) {
  await mkdir(resolve(publicDir, dir), { recursive: true });
  for (const f of files) await copyFile(resolve(from, f), resolve(publicDir, dir, f));
  console.log(`[assets] copied ${dir}/ (${files.length} files)`);
}
const mpWasm = resolve(modules, "@mediapipe", "tasks-vision", "wasm");
await copyInto("mediapipe", mpWasm, await readdir(mpWasm));
await copyInto("vad", resolve(modules, "@ricky0123", "vad-web", "dist"), ["silero_vad_v5.onnx", "vad.worklet.bundle.min.js"]);
await copyInto("vad", resolve(modules, "onnxruntime-web", "dist"), ["ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"]);
