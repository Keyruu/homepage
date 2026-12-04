import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

// Fixed hero framing: the shop street with the stairwell, drifting a few degrees.
const FOV = 34;
const CAM_POSITION = new THREE.Vector3(-4, 2, -30);
const TARGET = new THREE.Vector3(0, 6, -6);
const ORBIT_RADIUS = Math.hypot(CAM_POSITION.x - TARGET.x, CAM_POSITION.z - TARGET.z);
const CAM_HEIGHT = CAM_POSITION.y;

// The whole post pass renders at this width, then gets upscaled as chunky pixels.
const LOWRES_WIDTH = 480;

// The three repainted shop signs are the district links: a ray onto the
// town finds which sign texture was hit and opens that district.
const SIGN_ROUTES: { texture: string; href: string }[] = [
  { texture: "im_a0000_c_2f00", href: "/tech" },
  { texture: "im_100000_c_6000", href: "/music" },
  { texture: "im_130000_c_9000", href: "/blog" },
];

const skyVertex = `
varying vec3 vPos;
void main() {
  vPos = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const skyFragment = `
uniform vec3 topColor;
uniform vec3 horizonColor;
uniform vec3 warmColor;
varying vec3 vPos;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}

void main() {
  vec3 dir = normalize(vPos);
  float h = dir.y * 0.5 + 0.5;
  vec3 c = mix(horizonColor, topColor, smoothstep(0.5, 1.0, h));
  float glow = pow(max(0.0, 1.0 - abs(h - 0.5) * 2.4), 3.0);
  c = mix(c, warmColor, glow * 0.5);

  // Stars: one candidate per spherical cell, only high ones, only some lit.
  vec2 cell = floor(vec2(atan(dir.z, dir.x) * 42.0, asin(clamp(dir.y, -1.0, 1.0)) * 42.0));
  float rnd = hash(cell);
  if (rnd > 0.972 && dir.y > 0.16) {
    vec2 sub = fract(vec2(atan(dir.z, dir.x) * 42.0, asin(clamp(dir.y, -1.0, 1.0)) * 42.0)) - 0.5;
    float dotSize = 0.16 + 0.22 * fract(rnd * 91.7);
    float star = smoothstep(dotSize, 0.0, length(sub));
    c += vec3(1.0, 0.94, 0.78) * star * (0.35 + 0.5 * fract(rnd * 53.1));
  }

  gl_FragColor = vec4(c, 1.0);
}
`;

const postFragment = `
uniform sampler2D tDiffuse;
uniform vec2 uRes;
varying vec2 vUv;

float bayer2(vec2 a) {
  a = floor(a);
  return fract(a.x * 0.5 + a.y * a.y * 0.75);
}

float bayer4(vec2 a) {
  return bayer2(0.5 * a) * 0.25 + bayer2(a);
}

void main() {
  vec3 c = texture2D(tDiffuse, vUv).rgb;

  // Warm night grade so the PS2-era textures read golden instead of muddy.
  c = pow(c, vec3(0.94)) * vec3(1.08, 1.0, 0.9);
  c += vec3(0.03, 0.018, 0.0);

  // 5-bit colour with ordered dither: the actual "it's 2002" cue.
  float levels = 26.0;
  float d = bayer4(vUv * uRes) - 0.35;
  c = floor(c * levels + d) / levels;

  float vig = length(vUv - 0.5) * 1.45;
  c *= 1.0 - 0.34 * pow(vig, 2.1);

  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`;

interface CamOverride {
  position: THREE.Vector3;
  target: THREE.Vector3;
}

const readCamOverride = (): CamOverride | null => {
  if (!import.meta.env.DEV) return null;
  const raw = new URLSearchParams(window.location.search).get("cam");
  if (raw === null) return null;
  const n = raw.split(",").map(Number);
  if (n.length !== 6 || n.some((v) => Number.isNaN(v))) return null;
  const [x, y, z, tx, ty, tz] = n as [number, number, number, number, number, number];
  return {
    position: new THREE.Vector3(x, y, z),
    target: new THREE.Vector3(tx, ty, tz),
  };
};

export function mountTown(canvas: HTMLCanvasElement): void {
  const host = canvas.parentElement;
  if (host === null) return;

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    alpha: false,
    powerPreference: "high-performance",
  });
  renderer.setClearColor(0x0a1030, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.7;

  const scene = new THREE.Scene();
  const target = readCamOverride()?.target.clone() ?? TARGET.clone();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.5, 600);

  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(280, 24, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: new THREE.Color("#0b1338") },
        horizonColor: { value: new THREE.Color("#4a4472") },
        warmColor: { value: new THREE.Color("#c9803f") },
      },
      vertexShader: skyVertex,
      fragmentShader: skyFragment,
    }),
  );
  scene.add(sky);

  scene.add(new THREE.HemisphereLight(0x9db2e8, 0x4a3320, 3.2));
  scene.add(new THREE.AmbientLight(0xffe3bd, 3.6));

  const key = new THREE.DirectionalLight(0xffd6a5, 4.2);
  key.position.set(28, 54, 26);
  scene.add(key);

  const fill = new THREE.DirectionalLight(0x5f7ec4, 0.7);
  fill.position.set(-30, 22, -32);
  scene.add(fill);

  // Lantern pools, roughly where the plaza lamps sit.
  const lampSpots: [number, number, number][] = [
    [-12, 7, -6],
    [14, 7, 4],
    [2, 6, -18],
  ];
  for (const [x, y, z] of lampSpots) {
    const lamp = new THREE.PointLight(0xffb347, 140, 58, 2);
    lamp.position.set(x, y, z);
    scene.add(lamp);
  }

  // Cinematic fog keeps the far roofs from popping against the sky.
  scene.fog = new THREE.FogExp2(0x232a52, 0.006);

  const lowres = new THREE.WebGLRenderTarget(LOWRES_WIDTH, 270, {
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthBuffer: true,
  });

  const postScene = new THREE.Scene();
  const postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const resolution = new THREE.Vector2(LOWRES_WIDTH, 270);
  const postMaterial = new THREE.ShaderMaterial({
    uniforms: {
      tDiffuse: { value: lowres.texture },
      uRes: { value: resolution },
    },
    vertexShader: `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`,
    fragmentShader: postFragment,
  });
  postScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), postMaterial));

  const resize = (): void => {
    const w = host.clientWidth;
    const h = host.clientHeight;
    if (w === 0 || h === 0) return;
    renderer.setPixelRatio(1);
    renderer.setSize(w, h, false);
    const lowH = Math.max(1, Math.round((LOWRES_WIDTH * h) / w));
    lowres.setSize(LOWRES_WIDTH, lowH);
    resolution.set(LOWRES_WIDTH, lowH);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(host);

  const pointer = { x: 0, y: 0 };
  host.addEventListener("pointermove", (event) => {
    const rect = host.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / rect.width - 0.5) * 2;
    pointer.y = ((event.clientY - rect.top) / rect.height - 0.5) * 2;
  });

  const raycaster = new THREE.Raycaster();
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const override = readCamOverride();
  const view = { position: new THREE.Vector3(), target: target.clone(), manual: false };
  const baseAngle = Math.atan2(CAM_POSITION.x - target.x, CAM_POSITION.z - target.z);
  let raf = 0;

  let townRoot: THREE.Object3D | null = null;

  const place = (time: number): void => {
    if (view.manual) {
      camera.position.copy(view.position);
      camera.lookAt(view.target);
      return;
    }
    if (override !== null) {
      camera.position.copy(override.position);
      camera.lookAt(override.target);
      return;
    }
    const drift = reduced ? 0 : Math.sin(time * 0.06) * 0.05;
    const angle = baseAngle + drift + pointer.x * 0.05;
    camera.position.set(
      target.x + Math.sin(angle) * ORBIT_RADIUS,
      CAM_HEIGHT - pointer.y * 0.8,
      target.z + Math.cos(angle) * ORBIT_RADIUS,
    );
    camera.lookAt(target);
  };

  const drawFrame = (time: number): void => {
    place(time);
    renderer.setRenderTarget(lowres);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.render(postScene, postCamera);
  };

  const loop = (now: number): void => {
    drawFrame(now / 1000);
    raf = requestAnimationFrame(loop);
  };

  const start = (): void => {
    if (raf !== 0) return;
    if (reduced) {
      drawFrame(0);
      return;
    }
    raf = requestAnimationFrame(loop);
  };

  const stop = (): void => {
    if (raf === 0) return;
    cancelAnimationFrame(raf);
    raf = 0;
  };

  canvas.addEventListener("pointerdown", (event) => {
    if (townRoot === null) return;
    const rect = canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObject(townRoot, true);
    const hit: THREE.Intersection | undefined = hits.length > 0 ? hits[0] : undefined;
    if (hit === undefined || hit.face === null) return;
    const face = hit.face;
    const mesh = hit.object as THREE.Mesh;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const material =
      materials.length > face.materialIndex ? materials[face.materialIndex] : undefined;
    if (material === undefined) return;
    const route = SIGN_ROUTES.find((entry) => material.name.startsWith(entry.texture));
    if (route !== undefined) window.location.href = route.href;
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stop();
    else start();
  });

  if (import.meta.env.DEV) {
    (window as unknown as { __town?: unknown }).__town = {
      THREE,
      scene,
      camera,
      renderer,
      scene01: postMaterial,
      setCam: (p: number[], t: number[]): void => {
        view.manual = true;
        view.position.set(p[0] ?? 0, p[1] ?? 0, p[2] ?? 0);
        view.target.set(t[0] ?? 0, t[1] ?? 0, t[2] ?? 0);
      },
    };
  }

  new GLTFLoader().load(
    "/traverse-town.glb",
    (gltf) => {
      gltf.scene.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.castShadow = false;
          child.receiveShadow = false;
          const materials = Array.isArray(child.material) ? child.material : [child.material];
          for (const material of materials) {
            if (material instanceof THREE.MeshStandardMaterial) {
              // The rip marks every material alphaMode BLEND; blending a whole
              // town kills depth writes and washes the image out.
              material.transparent = false;
              material.depthWrite = true;
              material.alphaTest = 0.5;
              material.metalness = 0;
              material.roughness = 1;
            }
          }
        }
      });
      townRoot = gltf.scene;
      scene.add(gltf.scene);
      host.classList.add("town-ready");
      start();
    },
    undefined,
    () => {
      host.classList.add("town-failed");
      start();
    },
  );
}
