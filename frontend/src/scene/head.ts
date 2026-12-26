import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { KTX2Loader } from "three/examples/jsm/loaders/KTX2Loader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { config } from "../config";

export interface HeadBundle {
  root: THREE.Group;
  mesh: THREE.Mesh;
  morphDict: Record<string, number>;
  morphNames: string[];
  setMorph: (name: string, value: number) => void;
  getMorph: (name: string) => number;
  resetMorphs: () => void;
}

export async function loadHead(renderer: THREE.WebGLRenderer): Promise<HeadBundle> {
  const ktx2 = new KTX2Loader().setTranscoderPath("/basis/").detectSupport(renderer);

  const loader = new GLTFLoader();
  loader.setKTX2Loader(ktx2);
  loader.setMeshoptDecoder(MeshoptDecoder);

  const gltf = await loader.loadAsync("/models/facecap.glb");

  // Find the first mesh with morph targets.
  let mesh: THREE.Mesh | null = null;
  gltf.scene.traverse((obj) => {
    if (!mesh && (obj as THREE.Mesh).isMesh) {
      const m = obj as THREE.Mesh;
      if (m.morphTargetDictionary && m.morphTargetInfluences) mesh = m;
    }
  });
  if (!mesh) throw new Error("facecap.glb: no mesh with morph targets found");

  const foundMesh: THREE.Mesh = mesh;
  // Keep the mesh in the graph (so its local transform + GPU morphs run), but
  // make it invisible by swapping in a fully transparent material. Hiding via
  // `visible=false` would skip the subtree we parent particles under.
  foundMesh.material = config.debugShowMesh
    ? new THREE.MeshBasicMaterial({ color: 0x1b3a44, wireframe: true })
    : new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });

  const morphDict: Record<string, number> = {};
  const rawDict = foundMesh.morphTargetDictionary as Record<string, number>;
  for (const [name, idx] of Object.entries(rawDict)) {
    const clean = name.replace(/^blendShape1\./, "");
    morphDict[clean] = idx;
  }
  const morphNames = Object.keys(morphDict);

  const root = new THREE.Group();
  root.add(gltf.scene);
  root.position.set(...config.head.position);
  root.rotation.set(...config.head.rotation);

  // Auto-fit: measure native bounding box and scale to targetHeightMeters.
  const box = new THREE.Box3().setFromObject(gltf.scene);
  const nativeHeight = Math.max(box.max.y - box.min.y, 1e-4);
  const fit = (config.head.targetHeightMeters / nativeHeight) * config.head.scaleMultiplier;
  root.scale.setScalar(fit);
  // Re-center on origin (vertically too) so the head sits at the monitor plane.
  const center = box.getCenter(new THREE.Vector3());
  gltf.scene.position.sub(center);

  const influences = foundMesh.morphTargetInfluences!;

  return {
    root,
    mesh: foundMesh,
    morphDict,
    morphNames,
    setMorph(name, value) {
      const i = morphDict[name];
      if (i === undefined) return;
      influences[i] = Math.max(0, Math.min(1, value));
    },
    getMorph(name) {
      const i = morphDict[name];
      return i === undefined ? 0 : influences[i];
    },
    resetMorphs() {
      influences.fill(0);
    },
  };
}
