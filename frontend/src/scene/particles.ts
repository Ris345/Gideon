import * as THREE from "three";
import { config } from "../config";

export interface Particles {
  points: THREE.Points;
  update: () => void;
  setOpacity: (v: number) => void;
}

/**
 * Builds a Points cloud by surface-sampling the head mesh, and recomputes each
 * particle's world position per frame by applying the mesh's current morph
 * target influences on the CPU (three.js morphs on GPU — we need the
 * positions back to drive our own geometry).
 */
export function createParticles(mesh: THREE.Mesh): Particles {
  const geo = mesh.geometry as THREE.BufferGeometry;
  const basePos = geo.attributes.position as THREE.BufferAttribute;
  const morphAttrs = (geo.morphAttributes.position ?? []) as THREE.BufferAttribute[];
  const relative = geo.morphTargetsRelative ?? true;

  // Flatten triangle vertex indices.
  const index = geo.index;
  const triCount = index ? index.count / 3 : basePos.count / 3;
  const triVerts = new Uint32Array(triCount * 3);
  for (let i = 0; i < triCount; i++) {
    if (index) {
      triVerts[i * 3] = index.getX(i * 3);
      triVerts[i * 3 + 1] = index.getX(i * 3 + 1);
      triVerts[i * 3 + 2] = index.getX(i * 3 + 2);
    } else {
      triVerts[i * 3] = i * 3;
      triVerts[i * 3 + 1] = i * 3 + 1;
      triVerts[i * 3 + 2] = i * 3 + 2;
    }
  }

  // Per-triangle area → cumulative for weighted sampling.
  const cumArea = new Float32Array(triCount);
  {
    const vA = new THREE.Vector3(), vB = new THREE.Vector3(), vC = new THREE.Vector3();
    let total = 0;
    for (let i = 0; i < triCount; i++) {
      vA.fromBufferAttribute(basePos, triVerts[i * 3]);
      vB.fromBufferAttribute(basePos, triVerts[i * 3 + 1]);
      vC.fromBufferAttribute(basePos, triVerts[i * 3 + 2]);
      total += new THREE.Triangle(vA, vB, vC).getArea();
      cumArea[i] = total;
    }
    // Normalize to [0,1].
    for (let i = 0; i < triCount; i++) cumArea[i] /= total;
  }

  const count = config.particleCount;
  const sampleTri = new Uint32Array(count);
  const sampleBary = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const r = Math.random();
    // binary search
    let lo = 0, hi = triCount - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (cumArea[m] < r) lo = m + 1;
      else hi = m;
    }
    sampleTri[i] = lo;
    let u = Math.random(), v = Math.random();
    if (u + v > 1) { u = 1 - u; v = 1 - v; }
    sampleBary[i * 3] = 1 - u - v;
    sampleBary[i * 3 + 1] = u;
    sampleBary[i * 3 + 2] = v;
  }

  // Scratch morphed vertex buffer.
  const vertCount = basePos.count;
  const morphed = new Float32Array(vertCount * 3);

  // Points geometry.
  const positions = new Float32Array(count * 3);
  const pointsGeo = new THREE.BufferGeometry();
  pointsGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));

  const material = new THREE.PointsMaterial({
    color: new THREE.Color(config.particleColor),
    size: config.particleSize,
    sizeAttenuation: config.particleSizeAttenuation,
    transparent: true,
    opacity: 1,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(pointsGeo, material);
  points.frustumCulled = false;

  function update() {
    // 1) Morphed vertex positions (base + sum influence*delta).
    const baseArr = basePos.array as Float32Array;
    morphed.set(baseArr);
    const infs = mesh.morphTargetInfluences ?? [];
    for (let m = 0; m < morphAttrs.length; m++) {
      const inf = infs[m];
      if (!inf || inf < 0.001) continue;
      const delta = morphAttrs[m].array as Float32Array;
      if (relative) {
        for (let i = 0; i < morphed.length; i++) morphed[i] += delta[i] * inf;
      } else {
        for (let i = 0; i < morphed.length; i++) morphed[i] += (delta[i] - baseArr[i]) * inf;
      }
    }

    // 2) Interpolate per particle.
    for (let i = 0; i < count; i++) {
      const t = sampleTri[i] * 3;
      const a = triVerts[t] * 3, b = triVerts[t + 1] * 3, c = triVerts[t + 2] * 3;
      const bi = i * 3;
      const w0 = sampleBary[bi], w1 = sampleBary[bi + 1], w2 = sampleBary[bi + 2];
      const pi = i * 3;
      positions[pi]     = w0 * morphed[a]     + w1 * morphed[b]     + w2 * morphed[c];
      positions[pi + 1] = w0 * morphed[a + 1] + w1 * morphed[b + 1] + w2 * morphed[c + 1];
      positions[pi + 2] = w0 * morphed[a + 2] + w1 * morphed[b + 2] + w2 * morphed[c + 2];
    }
    (points.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }

  return {
    points,
    update,
    setOpacity: (v) => { material.opacity = v; },
  };
}
