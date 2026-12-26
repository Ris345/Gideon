import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { config } from "../config";

export interface SceneBundle {
  renderer: THREE.WebGLRenderer;
  composer: EffectComposer;
  bloom: UnrealBloomPass;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  resize: () => void;
}

export function createSceneBundle(canvas: HTMLCanvasElement): SceneBundle {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearColor(0x000000, 1);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);

  const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 10);
  camera.position.set(0, 0, 0.6);
  camera.lookAt(0, 0, 0);

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(
    new THREE.Vector2(1, 1),
    config.bloom.strength,
    config.bloom.radius,
    config.bloom.threshold,
  );
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  function resize() {
    // Fall back to window inner size if the canvas hasn't laid out yet.
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    const dpr = renderer.getPixelRatio();
    renderer.setSize(w, h, false);
    composer.setSize(w * dpr, h * dpr);
    bloom.setSize(w * dpr, h * dpr);
    camera.aspect = w / Math.max(h, 1);
    camera.updateProjectionMatrix();
    console.log("[gideon] resize", { w, h, dpr });
  }
  resize();
  // Resize again after the first paint, in case CSS layout wasn't ready.
  requestAnimationFrame(resize);
  window.addEventListener("resize", resize);

  return { renderer, composer, bloom, scene, camera, resize };
}
