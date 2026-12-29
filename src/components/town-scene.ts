import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { openOverlay, OVERLAY_CHANGE_EVENT, overlayOpen, type OverlayName } from "./game-ui";

// Fixed hero framing: the shop street with the stairwell, drifting a few degrees.
const FOV = 34;
const CAM_POSITION = new THREE.Vector3(-2, 2, -30);
const TARGET = new THREE.Vector3(2, 6, -6);
const ORBIT_RADIUS = Math.hypot(CAM_POSITION.x - TARGET.x, CAM_POSITION.z - TARGET.z);
const CAM_HEIGHT = CAM_POSITION.y;

// All three signs fit from this aspect up. Below it the view widens to keep
// them in frame, and below NARROW_ASPECT (phones and tablets held upright) that
// would shrink them to nothing, so the camera visits one sign at a time.
const WIDE_ASPECT = 1.85;
const NARROW_ASPECT = 1.2;

// The post pass renders this many pixels whatever the screen's shape, then gets
// upscaled in whole steps. Raise it for finer pixels on big screens.
const LOWRES_PIXELS = 640 * 360;
const MIN_PIXEL_SIZE = 2;
// The narrow camera stands right in front of a sign, so it takes bigger pixels
// and fewer colours to look as retro as the whole street does.
const NARROW_PIXEL_SIZE = 3;
const COLOR_LEVELS = 32;
const NARROW_COLOR_LEVELS = 22;

// The glow blurs a fixed number of pixels, tuned for a picture this big; finer
// pictures step wider so the glow keeps its size on screen.
const GLOW_PIXELS = 480 * 270;

// Farther than this and a press is a drag, not a tap on a sign.
const TAP_SLOP = 10;

const SKY_CLEAR = 0x0a1030;

// The glow breathes slowly around this, so the lit sign draws the eye.
const GLOW_STRENGTH = 0.8;
const GLOW_SWING = 0.14;

// The three repainted shop signs are the district links: each opens its stall
// over the town. They run left to right along the street, which is also the
// order swipes and arrow keys walk them in. The shot is the narrow-screen
// camera for that sign.
interface SignRoute {
  texture: string;
  overlay: OverlayName;
  shot: { position: THREE.Vector3; target: THREE.Vector3 };
  /** How brightly the sign is lit from within when nothing points at it. */
  rest: number;
}

const SIGN_ROUTES: SignRoute[] = [
  {
    texture: "im_100000_c_6000",
    overlay: "shop",
    shot: { position: new THREE.Vector3(5, 2.6, -23), target: new THREE.Vector3(11.5, 4, -6.7) },
    rest: 0.5,
  },
  {
    texture: "im_a0000_c_2f00",
    overlay: "equipment",
    shot: { position: new THREE.Vector3(-1, 2, -26), target: new THREE.Vector3(1.1, 6.4, 1.6) },
    rest: 0,
  },
  {
    texture: "im_130000_c_9000",
    overlay: "letters",
    shot: { position: new THREE.Vector3(-6, 2, -20), target: new THREE.Vector3(-7.8, 2.6, -7.3) },
    rest: 0.8,
  },
];
const LAST_STOP = SIGN_ROUTES.length - 1;
const START_STOP = SIGN_ROUTES.findIndex((route) => route.overlay === "equipment");

// Lamp posts stand in front of the shop signs. Near the camera they dither
// away so the sign stays readable and clickable; distant ones stay solid.
const SEE_THROUGH: string[] = ["im_b0000_c_3e00", "im_20000_c_3c00", "im_a0000_c_3200"];

const DITHER_FUNCS = `
float bayer2(vec2 a) { a = floor(a); return fract(a.x * 0.5 + a.y * a.y * 0.75); }
float bayer4(vec2 a) { return bayer2(0.5 * a) * 0.25 + bayer2(a); }
`;

const DITHER_MAIN = `
  {
    float camDistance = length(vViewPosition);
    float near = 1.0 - smoothstep(9.0, 21.0, camDistance);
    if (near > 0.02 && bayer4(gl_FragCoord.xy) < near * 0.86) discard;
  }
`;

// The exporter keeps one material per mesh, but both forms have to be handled.
const materialsOf = (mesh: { material: THREE.Material | THREE.Material[] }): THREE.Material[] =>
  Array.isArray(mesh.material) ? mesh.material : [mesh.material];

// Picking runs on every pointer move, so its scratch vectors are made once.
const pickPoint = new THREE.Vector3();
const pickProjected = new THREE.Vector3();
const pickCenter = new THREE.Vector3();

const makeSeeThrough = (material: THREE.Material): void => {
  material.onBeforeCompile = (shader) => {
    // vViewPosition is already a varying in the standard material, so the
    // dither only needs to hook the fragment stage.
    shader.fragmentShader = shader.fragmentShader
      .replace("void main() {", `${DITHER_FUNCS}\nvoid main() {`)
      .replace(
        "#include <clipping_planes_fragment>",
        `#include <clipping_planes_fragment>\n${DITHER_MAIN}`,
      );
  };
  material.needsUpdate = true;
};

interface SignVisual {
  material: THREE.MeshStandardMaterial;
  /** The sign's silhouette in the glow scene, as bright as its glow. */
  mask: THREE.ShaderMaterial;
  box: THREE.Box3;
  glow: number;
  route: SignRoute;
}

export interface TownHooks {
  /** Share of the model downloaded, or null when the server sends no length. */
  onProgress: (ratio: number | null) => void;
  onReady: () => void;
  onFail: (error: unknown) => void;
  /** The narrow camera turned to this sign; null when all signs are in frame. */
  onFocus: (name: OverlayName | null) => void;
}

export interface Town {
  start: () => void;
  stop: () => void;
  /** Lights a sign and, on narrow screens, turns the camera to it. */
  select: (name: OverlayName | null) => void;
  /** Downloads the town; call again after onFail to retry. */
  load: () => void;
}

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

// The glow of a lit sign is made on the finished picture, not in the scene: its
// silhouette is drawn on its own, blurred, and added around the sign. Light
// that hung in the scene got cut off wherever it met a wall or the postbox.
const maskVertex = `
uniform mat3 uvTransform;
varying vec2 vUv;
void main() {
  vUv = (uvTransform * vec3(uv, 1.0)).xy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const maskFragment = `
uniform sampler2D map;
uniform float glow;
varying vec2 vUv;
void main() {
  // Low, because the tech sign is half transparent across its middle.
  if (texture2D(map, vUv).a < 0.1) discard;
  gl_FragColor = vec4(glow, 0.0, 0.0, 1.0);
}
`;

const screenVertex = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// One direction of a gaussian; run across, then down.
const blurFragment = `
uniform sampler2D tMask;
uniform vec2 direction;
varying vec2 vUv;
void main() {
  float sum = 0.0;
  float total = 0.0;
  for (int i = -8; i <= 8; i++) {
    float weight = exp(-float(i * i) / 24.0);
    sum += texture2D(tMask, vUv + direction * float(i)).r * weight;
    total += weight;
  }
  gl_FragColor = vec4(sum / total, 0.0, 0.0, 1.0);
}
`;

const postFragment = `
uniform sampler2D tDiffuse;
uniform vec2 uRes;
uniform sampler2D tMask;
uniform sampler2D tGlow;
uniform float strength;
uniform float levels;
varying vec2 vUv;

${DITHER_FUNCS}
void main() {
  vec3 c = texture2D(tDiffuse, vUv).rgb;

  // Warm night grade so the PS2-era textures read golden instead of muddy.
  c = pow(c, vec3(0.94)) * vec3(1.08, 1.0, 0.9);
  c += vec3(0.03, 0.018, 0.0);

  // Only around the sign: over its own face the light would wash the letters
  // out. The root keeps the falloff long, so it fades instead of stopping.
  float around = sqrt(texture2D(tGlow, vUv).r) * (1.0 - texture2D(tMask, vUv).r);
  c += vec3(1.0, 0.56, 0.18) * around * strength;

  // 5-bit colour with ordered dither: the actual "it's 2002" cue.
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

export function mountTown(canvas: HTMLCanvasElement, hooks: TownHooks): Town | null {
  const host = canvas.parentElement;
  if (host === null) return null;

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    alpha: false,
    powerPreference: "high-performance",
  });
  renderer.setClearColor(SKY_CLEAR, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.7;

  const scene = new THREE.Scene();
  const override = readCamOverride();
  const target = override?.target.clone() ?? TARGET.clone();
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

  const lowres = new THREE.WebGLRenderTarget(1, 1, {
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthBuffer: true,
  });

  // The blur runs at half the size, which doubles its reach for free.
  const mask = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  const blurred = [0, 1].map(() => new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false }));
  const glowScene = new THREE.Scene();

  const postScene = new THREE.Scene();
  const postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const resolution = new THREE.Vector2(1, 1);
  const postMaterial = new THREE.ShaderMaterial({
    uniforms: {
      tDiffuse: { value: lowres.texture },
      uRes: { value: resolution },
      tMask: { value: mask.texture },
      tGlow: { value: blurred[1].texture },
      strength: { value: GLOW_STRENGTH },
      levels: { value: COLOR_LEVELS },
    },
    vertexShader: screenVertex,
    fragmentShader: postFragment,
  });
  const screen = new THREE.PlaneGeometry(2, 2);
  postScene.add(new THREE.Mesh(screen, postMaterial));

  const direction = new THREE.Vector2();
  const blurMaterial = new THREE.ShaderMaterial({
    uniforms: { tMask: { value: mask.texture }, direction: { value: direction } },
    vertexShader: screenVertex,
    fragmentShader: blurFragment,
  });
  const blurScene = new THREE.Scene();
  blurScene.add(new THREE.Mesh(screen, blurMaterial));

  const renderGlow = (): void => {
    const [across, down] = blurred;
    const step = Math.max(1, Math.sqrt((mask.width * mask.height) / GLOW_PIXELS));
    renderer.setClearColor(0x000000, 1);
    renderer.setRenderTarget(mask);
    renderer.render(glowScene, camera);
    blurMaterial.uniforms.tMask.value = mask.texture;
    direction.set(step / across.width, 0);
    renderer.setRenderTarget(across);
    renderer.render(blurScene, postCamera);
    blurMaterial.uniforms.tMask.value = across.texture;
    direction.set(0, step / down.height);
    renderer.setRenderTarget(down);
    renderer.render(blurScene, postCamera);
    renderer.setClearColor(SKY_CLEAR, 1);
  };

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const view = { position: new THREE.Vector3(), target: target.clone(), manual: false };
  const baseAngle = Math.atan2(CAM_POSITION.x - target.x, CAM_POSITION.z - target.z);
  const pointer = { x: 0, y: 0 };

  // Where the narrow camera is along the signs and where it is heading; 1.5 is
  // halfway between the second and the third.
  let narrow = false;
  let stop = START_STOP;
  let goal = START_STOP;
  let focused: OverlayName | null = null;

  const reportFocus = (): void => {
    const next = narrow ? (SIGN_ROUTES[Math.round(goal)]?.overlay ?? null) : null;
    if (next === focused) return;
    focused = next;
    hooks.onFocus(next);
  };

  const resize = (): void => {
    const w = host.clientWidth;
    const h = host.clientHeight;
    if (w === 0 || h === 0) return;
    renderer.setPixelRatio(1);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    narrow = camera.aspect < NARROW_ASPECT;
    postMaterial.uniforms.levels.value = narrow ? NARROW_COLOR_LEVELS : COLOR_LEVELS;

    const pixel = Math.max(
      narrow ? NARROW_PIXEL_SIZE : MIN_PIXEL_SIZE,
      Math.round(Math.sqrt((w * h) / LOWRES_PIXELS)),
    );
    const lowW = Math.ceil(w / pixel);
    const lowH = Math.ceil(h / pixel);
    lowres.setSize(lowW, lowH);
    resolution.set(lowW, lowH);
    mask.setSize(lowW, lowH);
    for (const target of blurred) target.setSize(Math.ceil(lowW / 2), Math.ceil(lowH / 2));

    const widen = narrow ? 1 : Math.max(1, WIDE_ASPECT / camera.aspect);
    const half = Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * widen;
    camera.fov = THREE.MathUtils.radToDeg(Math.atan(half) * 2);
    camera.updateProjectionMatrix();
    reportFocus();
    // Resizing clears the canvas, and a paused town would stay blank.
    wake();
  };

  let townRoot: THREE.Object3D | null = null;

  const applySeeThrough = (root: THREE.Object3D): void => {
    root.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      for (const material of materialsOf(child)) {
        if (SEE_THROUGH.includes(material.name)) makeSeeThrough(material);
      }
    });
  };
  const signVisuals: SignVisual[] = [];

  // Signs are texture faces on the town mesh, so find their geometry groups
  // once and give each one a silhouette for the glow and an emissive boost.
  // The exporter splits the town into one mesh per material, so a sign is
  // simply the mesh whose material is one of the three repainted textures.
  const buildSignVisuals = (root: THREE.Object3D): void => {
    root.updateMatrixWorld(true);
    root.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const [material] = materialsOf(child);
      if (!(material instanceof THREE.MeshStandardMaterial)) return;
      const route = SIGN_ROUTES.find((entry) => material.name.startsWith(entry.texture));
      if (route === undefined) return;
      if (signVisuals.some((entry) => entry.material === material)) return;

      const geometry = child.geometry as THREE.BufferGeometry;
      geometry.computeBoundingBox();
      const localBox = geometry.boundingBox ?? new THREE.Box3();
      const box = localBox.clone().applyMatrix4(child.matrixWorld);
      if (box.isEmpty()) return;

      const size = box.getSize(new THREE.Vector3());
      const radius = Math.max(size.x, size.y, size.z);
      // One sign texture is also smeared over a huge wall panel; only a
      // sign-sized quad should ever become a hover target.
      if (radius > 8 || radius < 0.2) return;

      const { map } = material;
      if (map === null) return;
      map.updateMatrix();
      const maskMaterial = new THREE.ShaderMaterial({
        uniforms: { map: { value: map }, uvTransform: { value: map.matrix }, glow: { value: 0 } },
        vertexShader: maskVertex,
        fragmentShader: maskFragment,
        side: material.side,
      });
      const silhouette = new THREE.Mesh(geometry, maskMaterial);
      silhouette.matrixAutoUpdate = false;
      silhouette.matrix.copy(child.matrixWorld);
      glowScene.add(silhouette);

      // Click target reaches down the shop front so the door and the stall
      // under the sign count too. It scales with the sign, otherwise the small
      // mailbox plate would claim half the street.
      const side = THREE.MathUtils.clamp(size.x * 0.8, 0.5, 1.8);
      const down = THREE.MathUtils.clamp(size.y * 2, 1.5, 3.6);
      const depth = THREE.MathUtils.clamp(size.y * 1.2, 0.8, 2.4);
      const hitBox = new THREE.Box3(
        new THREE.Vector3(box.min.x - side, box.min.y - down, box.min.z - depth),
        new THREE.Vector3(box.max.x + side, box.max.y + size.y * 0.3, box.max.z + depth),
      );

      // Lit through its own texture, so the lettering brightens instead of
      // washing out.
      material.emissive = new THREE.Color(0xffffff);
      material.emissiveMap = material.map;
      material.emissiveIntensity = route.rest;
      material.needsUpdate = true;
      signVisuals.push({
        material,
        mask: maskMaterial,
        box: hitBox,
        glow: 0,
        route,
      });
    });
  };

  // Hover targets are the sign's projected hit box: the sign, the door under
  // it and the stall beside it all land in one padded 2D rectangle. The nearest
  // box under the pointer wins, so two overlapping signs never fight.
  const pickSign = (clientX: number, clientY: number): SignVisual | null => {
    if (townRoot === null) return null;
    const rect = canvas.getBoundingClientRect();
    const pad = 16;
    let nearest: SignVisual | null = null;
    let nearestDepth = Number.POSITIVE_INFINITY;

    for (const visual of signVisuals) {
      let minX = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      for (let i = 0; i < 8; i += 1) {
        pickPoint.set(
          (i & 1) === 0 ? visual.box.min.x : visual.box.max.x,
          (i & 2) === 0 ? visual.box.min.y : visual.box.max.y,
          (i & 4) === 0 ? visual.box.min.z : visual.box.max.z,
        );
        pickProjected.copy(pickPoint).project(camera);
        const px = rect.left + ((pickProjected.x + 1) / 2) * rect.width;
        const py = rect.top + ((1 - pickProjected.y) / 2) * rect.height;
        minX = Math.min(minX, px);
        maxX = Math.max(maxX, px);
        minY = Math.min(minY, py);
        maxY = Math.max(maxY, py);
      }
      const inside =
        clientX >= minX - pad &&
        clientX <= maxX + pad &&
        clientY >= minY - pad &&
        clientY <= maxY + pad;
      if (!inside) continue;
      const depth = visual.box.getCenter(pickCenter).distanceTo(camera.position);
      if (depth >= nearestDepth) continue;
      nearestDepth = depth;
      nearest = visual;
    }

    return nearest;
  };

  const lookFrom = new THREE.Vector3();
  const lookAt = new THREE.Vector3();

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
    if (narrow) {
      const from = SIGN_ROUTES[Math.floor(stop)].shot;
      const to = SIGN_ROUTES[Math.ceil(stop)].shot;
      lookFrom.lerpVectors(from.position, to.position, stop % 1);
      lookAt.lerpVectors(from.target, to.target, stop % 1);
      camera.position.copy(lookFrom);
      camera.position.x += drift * 8;
      camera.lookAt(lookAt);
      return;
    }
    const angle = baseAngle + drift + pointer.x * 0.05;
    camera.position.set(
      target.x + Math.sin(angle) * ORBIT_RADIUS,
      CAM_HEIGHT - pointer.y * 0.8,
      target.z + Math.cos(angle) * ORBIT_RADIUS,
    );
    camera.lookAt(target);
  };

  // A hovered sign wins over the one the keyboard is on, which wins over the
  // one the narrow camera faces.
  let hovered: SignVisual | null = null;
  let selected: OverlayName | null = null;
  const litSign = (): OverlayName | null => hovered?.route.overlay ?? selected ?? focused;

  // Eases by elapsed time, so the town moves the same on a 120 Hz screen.
  const ease = (rate: number, dt: number): number => (reduced ? 1 : 1 - Math.exp(-rate * dt));

  // Returns whether anything is still easing towards its target.
  const drawFrame = (time: number, dt: number): boolean => {
    const lit = litSign();
    let moving = false;
    for (const entry of signVisuals) {
      const glowTarget = entry.route.overlay === lit ? 1 : 0;
      entry.glow += (glowTarget - entry.glow) * ease(12, dt);
      if (Math.abs(glowTarget - entry.glow) > 0.01) moving = true;
      entry.material.emissiveIntensity = entry.route.rest + entry.glow * 0.5;
      entry.mask.uniforms.glow.value = entry.glow;
    }
    stop += (goal - stop) * ease(7, dt);
    if (Math.abs(goal - stop) > 0.001) moving = true;
    else stop = goal;

    postMaterial.uniforms.strength.value =
      GLOW_STRENGTH + (reduced ? 0 : Math.sin(time * 2.4) * GLOW_SWING);
    place(time);
    renderGlow();
    renderer.setRenderTarget(lowres);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.render(postScene, postCamera);
    return moving;
  };

  // The page decides when the town is on screen, so the loop follows an
  // explicit start/stop. It also sleeps behind an open stall, and with reduced
  // motion it only draws when something changed; wake() draws the next frame.
  let active = false;
  let raf = 0;
  let clock = 0;
  let previous = 0;

  const loop = (now: number): void => {
    raf = 0;
    // Capped, so the drift carries on after a pause instead of jumping.
    const dt = Math.min(0.05, Math.max(0, (now - previous) / 1000));
    previous = now;
    clock += dt;
    const moving = drawFrame(clock, dt);
    if (!reduced && (moving || !overlayOpen())) wake();
  };

  const wake = (): void => {
    if (!active || raf !== 0 || townRoot === null || document.hidden) return;
    raf = requestAnimationFrame(loop);
  };

  const pause = (): void => {
    cancelAnimationFrame(raf);
    raf = 0;
  };

  const turnTo = (index: number): void => {
    goal = THREE.MathUtils.clamp(index, 0, LAST_STOP);
    reportFocus();
    wake();
  };

  resize();
  new ResizeObserver(resize).observe(host);

  const hover = (next: SignVisual | null): void => {
    if (next === hovered) return;
    hovered = next;
    wake();
  };

  // A press is a tap until it travels; on a narrow screen travelling sideways
  // turns the camera along the signs.
  let drag: { id: number; x: number; y: number; stop: number } | null = null;
  let dragged = false;

  canvas.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, stop: Math.round(goal) };
    dragged = false;
    canvas.setPointerCapture(event.pointerId);
  });

  canvas.addEventListener("pointermove", (event) => {
    if (event.pointerType === "mouse") {
      const rect = canvas.getBoundingClientRect();
      pointer.x = ((event.clientX - rect.left) / rect.width - 0.5) * 2;
      pointer.y = ((event.clientY - rect.top) / rect.height - 0.5) * 2;
      hover(pickSign(event.clientX, event.clientY));
    }
    if (drag?.id !== event.pointerId) return;
    const dx = event.clientX - drag.x;
    if (Math.hypot(dx, event.clientY - drag.y) > TAP_SLOP) dragged = true;
    if (!narrow || !dragged) return;
    stop = THREE.MathUtils.clamp(drag.stop - dx / canvas.clientWidth, 0, LAST_STOP);
    goal = stop;
    wake();
  });

  const endDrag = (event: PointerEvent): void => {
    if (drag?.id !== event.pointerId) return;
    const dx = event.clientX - drag.x;
    const from = drag.stop;
    drag = null;
    if (!narrow || !dragged) return;
    const far = event.type === "pointerup" && Math.abs(dx) > canvas.clientWidth * 0.12;
    turnTo(far ? from - Math.sign(dx) : from);
  };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);

  canvas.addEventListener("pointerleave", () => {
    hover(null);
  });

  // On click rather than pointerdown: a stall opened on the press would receive
  // the click of the same tap.
  canvas.addEventListener("click", (event) => {
    if (dragged) return;
    const hit = pickSign(event.clientX, event.clientY);
    if (hit === null) return;
    turnTo(SIGN_ROUTES.indexOf(hit.route));
    openOverlay(hit.route.overlay);
  });

  document.addEventListener(OVERLAY_CHANGE_EVENT, wake);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) pause();
    else wake();
  });

  if (import.meta.env.DEV) {
    (window as unknown as { __town?: unknown }).__town = {
      THREE,
      scene,
      camera,
      renderer,
      scene01: postMaterial,
      pickAt: (x: number, y: number): string | null => pickSign(x, y)?.route.overlay ?? null,
      highlight: litSign,
      shots: SIGN_ROUTES.map((route) => route.shot),
      frames: () => renderer.info.render.frame,
      boxes: () =>
        signVisuals.map((entry) => ({
          name: entry.route.overlay,
          min: entry.box.min.toArray().map((v) => Number(v.toFixed(1))),
          max: entry.box.max.toArray().map((v) => Number(v.toFixed(1))),
        })),
      setCam: (p: number[], t: number[]): void => {
        view.manual = true;
        view.position.set(p[0] ?? 0, p[1] ?? 0, p[2] ?? 0);
        view.target.set(t[0] ?? 0, t[1] ?? 0, t[2] ?? 0);
      },
    };
  }

  let loading = false;

  const load = (): void => {
    if (loading || townRoot !== null) return;
    loading = true;
    new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).load(
      "/traverse-town.glb",
      (gltf) => {
        loading = false;
        gltf.scene.traverse((child) => {
          if (!(child instanceof THREE.Mesh)) return;
          for (const material of materialsOf(child)) {
            if (!(material instanceof THREE.MeshStandardMaterial)) continue;
            // The rip marks every material alphaMode BLEND; blending a whole
            // town kills depth writes and washes the image out.
            material.transparent = false;
            material.depthWrite = true;
            material.alphaTest = 0.5;
            material.metalness = 0;
            material.roughness = 1;
          }
        });
        townRoot = gltf.scene;
        scene.add(gltf.scene);
        applySeeThrough(gltf.scene);
        buildSignVisuals(gltf.scene);
        hooks.onReady();
        wake();
      },
      (event) => {
        hooks.onProgress(event.lengthComputable ? event.loaded / event.total : null);
      },
      (error) => {
        loading = false;
        hooks.onFail(error);
      },
    );
  };

  return {
    start: () => {
      active = true;
      wake();
    },
    stop: () => {
      active = false;
      pause();
    },
    select: (name) => {
      selected = name;
      const index = SIGN_ROUTES.findIndex((route) => route.overlay === name);
      if (index !== -1) turnTo(index);
      else wake();
    },
    load,
  };
}
