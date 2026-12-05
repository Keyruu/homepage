import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

// Fixed hero framing: the shop street with the stairwell, drifting a few degrees.
const FOV = 34;
const CAM_POSITION = new THREE.Vector3(-2, 2, -30);
const TARGET = new THREE.Vector3(2, 6, -6);
const ORBIT_RADIUS = Math.hypot(CAM_POSITION.x - TARGET.x, CAM_POSITION.z - TARGET.z);
const CAM_HEIGHT = CAM_POSITION.y;

// The whole post pass renders at this width, then gets upscaled as chunky pixels.
const LOWRES_WIDTH = 480;

type SignOverlay = "shop" | "equipment" | "letters";

// The three repainted shop signs are the district links: a ray onto the
// town finds which sign texture was hit and opens that district. The record
// shop, the equipment menu and the postbox are stalls in this street, so
// their signs open an overlay instead.
// This order is also the order the arrow keys walk them in.
const SIGN_ROUTES: { texture: string; href: string; overlay?: SignOverlay }[] = [
  { texture: "im_100000_c_6000", href: "/music", overlay: "shop" },
  { texture: "im_a0000_c_2f00", href: "/tech", overlay: "equipment" },
  { texture: "im_130000_c_9000", href: "/blog", overlay: "letters" },
];

// Soft warm disc that blooms behind a sign while it is hovered.
const haloTexture = (): THREE.Texture => {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  if (ctx !== null) {
    const gradient = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
    gradient.addColorStop(0, "rgba(255, 236, 186, 0.9)");
    gradient.addColorStop(0.5, "rgba(255, 186, 92, 0.4)");
    gradient.addColorStop(1, "rgba(255, 150, 60, 0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 64, 64);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
};

// Lamp posts stand in front of the shop signs. Near the camera they dither
// away so the sign stays readable and clickable; distant ones stay solid.
// Per-sign nudge for the hover bloom, in world units: the music sign sits
// behind a lamp so its glow reads better pushed forward and to the right.
const SIGN_HALO_OFFSET: Partial<Record<string, [number, number, number]>> = {
  im_100000_c_6000: [-0.7, -0.1, -0.8],
};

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
  halo: THREE.Sprite;
  box: THREE.Box3;
  glow: number;
  href: string;
  overlay?: SignOverlay;
}

interface SignHit {
  material: THREE.Material;
  href: string;
  overlay?: SignOverlay;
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

export function mountTown(
  canvas: HTMLCanvasElement,
  options: { onShop?: () => void; onEquipment?: () => void; onLetters?: () => void } = {},
): {
  start: () => void;
  stop: () => void;
} | null {
  const { onShop, onEquipment, onLetters } = options;
  const host = canvas.parentElement;
  if (host === null) return null;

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

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const override = readCamOverride();
  const view = { position: new THREE.Vector3(), target: target.clone(), manual: false };
  const baseAngle = Math.atan2(CAM_POSITION.x - target.x, CAM_POSITION.z - target.z);
  let raf = 0;

  let townRoot: THREE.Object3D | null = null;

  const applySeeThrough = (root: THREE.Object3D): void => {
    root.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const childMaterial = child.material as THREE.Material | THREE.Material[];
      for (const material of Array.isArray(childMaterial) ? childMaterial : [childMaterial]) {
        if (SEE_THROUGH.includes(material.name)) makeSeeThrough(material);
      }
    });
  };
  const signVisuals: SignVisual[] = [];
  let highlighted: THREE.Material | null = null;

  // Signs are texture faces on the town mesh, so find their geometry groups
  // once and hang a halo sprite plus an emissive boost off each one.
  // The exporter splits the town into one mesh per material, so a sign is
  // simply the mesh whose material is one of the three repainted textures.
  const buildSignVisuals = (root: THREE.Object3D): void => {
    root.updateMatrixWorld(true);
    const disc = haloTexture();
    root.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const childMaterial = child.material as THREE.Material | THREE.Material[];
      const material = Array.isArray(childMaterial) ? childMaterial[0] : childMaterial;
      if (!(material instanceof THREE.MeshStandardMaterial)) return;
      const route = SIGN_ROUTES.find((entry) => material.name.startsWith(entry.texture));
      if (route === undefined) return;
      if (signVisuals.some((entry) => entry.material === material)) return;

      const geometry = child.geometry as THREE.BufferGeometry;
      const positions = geometry.getAttribute("position") as THREE.BufferAttribute | undefined;
      const normals = geometry.getAttribute("normal") as THREE.BufferAttribute | undefined;
      const index = geometry.getIndex();
      if (positions === undefined) return;

      const box = new THREE.Box3();
      const normal = new THREE.Vector3();
      const point = new THREE.Vector3();
      const total = index === null ? positions.count : index.count;
      for (let i = 0; i < total; i += 1) {
        const vertex = index === null ? i : index.getX(i);
        point.fromBufferAttribute(positions, vertex);
        box.expandByPoint(point);
        if (normals !== undefined) {
          normal.x += normals.getX(vertex);
          normal.y += normals.getY(vertex);
          normal.z += normals.getZ(vertex);
        }
      }
      if (box.isEmpty()) return;

      box.applyMatrix4(child.matrixWorld);
      const center = box.getCenter(new THREE.Vector3());
      const size = box.getSize(new THREE.Vector3());
      const radius = Math.max(size.x, size.y, size.z);
      // One sign texture is also smeared over a huge wall panel; only a
      // sign-sized quad should ever become a hover target.
      if (radius > 8 || radius < 0.2) return;
      normal.transformDirection(child.matrixWorld).normalize();

      const halo = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: disc,
          blending: THREE.AdditiveBlending,
          transparent: true,
          depthWrite: false,
          opacity: 0,
        }),
      );
      halo.position.copy(center).addScaledVector(normal, radius * 0.35);
      const offset: [number, number, number] | undefined = SIGN_HALO_OFFSET[route.texture];
      if (offset !== undefined) {
        halo.position.x += offset[0];
        halo.position.y += offset[1];
        halo.position.z += offset[2];
      }
      halo.scale.setScalar(radius * 1.6);
      scene.add(halo);

      // Click target reaches down the shop front so the door and the stall
      // under the sign count too. It scales with the sign, otherwise the small
      // mailbox plate would claim half the street.
      const clamp = (value: number, min: number, max: number): number =>
        Math.min(max, Math.max(min, value));
      const side = clamp(size.x * 0.8, 0.5, 1.8);
      const down = clamp(size.y * 2, 1.5, 3.6);
      const depth = clamp(size.y * 1.2, 0.8, 2.4);
      const hitBox = new THREE.Box3(
        new THREE.Vector3(box.min.x - side, box.min.y - down, box.min.z - depth),
        new THREE.Vector3(box.max.x + side, box.max.y + size.y * 0.3, box.max.z + depth),
      );

      material.emissive = new THREE.Color(0xffcf7a);
      material.emissiveIntensity = 0;
      signVisuals.push({
        material,
        halo,
        box: hitBox,
        glow: 0,
        href: route.href,
        overlay: route.overlay,
      });
    });

    // The glb yields the signs in file order, which is not a route order;
    // sort them so the keyboard walk is music, tech, blog.
    signVisuals.sort(
      (a, b) =>
        SIGN_ROUTES.findIndex((route) => route.href === a.href) -
        SIGN_ROUTES.findIndex((route) => route.href === b.href),
    );
  };

  // Hover targets are the sign's projected hit box: the sign, the door under
  // it and the stall beside it all land in one padded 2D rectangle.
  const pickSign = (clientX: number, clientY: number): SignHit | null => {
    if (townRoot === null) return null;
    const rect = canvas.getBoundingClientRect();
    const pad = 16;
    const point = new THREE.Vector3();
    const projected = new THREE.Vector3();

    const candidates: { visual: SignVisual; depth: number }[] = [];
    for (const visual of signVisuals) {
      let minX = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      for (let i = 0; i < 8; i += 1) {
        point.set(
          (i & 1) === 0 ? visual.box.min.x : visual.box.max.x,
          (i & 2) === 0 ? visual.box.min.y : visual.box.max.y,
          (i & 4) === 0 ? visual.box.min.z : visual.box.max.z,
        );
        projected.copy(point).project(camera);
        const px = rect.left + ((projected.x + 1) / 2) * rect.width;
        const py = rect.top + ((1 - projected.y) / 2) * rect.height;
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
      candidates.push({
        visual,
        depth: visual.box.getCenter(projected).distanceTo(camera.position),
      });
    }

    if (candidates.length === 0) return null;
    const sorted = candidates.sort((a, b) => a.depth - b.depth);
    const near: { visual: SignVisual; depth: number } | undefined =
      sorted.length > 0 ? sorted[0] : undefined;
    return near === undefined
      ? null
      : {
          material: near.visual.material,
          href: near.visual.href,
          overlay: near.visual.overlay,
        };
  };

  // A sign with an overlay opens it over the town; anything else navigates.
  const openSign = (sign: { href: string; overlay?: SignOverlay }): void => {
    if (sign.overlay === "shop" && onShop !== undefined) onShop();
    else if (sign.overlay === "equipment" && onEquipment !== undefined) onEquipment();
    else if (sign.overlay === "letters" && onLetters !== undefined) onLetters();
    else window.location.href = sign.href;
  };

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
    for (const entry of signVisuals) {
      const target = entry.material === highlighted ? 1 : 0;
      entry.glow += (target - entry.glow) * 0.18;
      entry.material.emissiveIntensity = entry.glow * 0.18;
      const halo = entry.halo.material;
      if (halo instanceof THREE.SpriteMaterial) halo.opacity = entry.glow * 0.5;
    }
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

  // The page decides when the town is on screen, so the loop follows an
  // explicit start/stop instead of running for the whole visit.
  let active = false;

  const resume = (): void => {
    if (raf !== 0) return;
    if (reduced) {
      drawFrame(0);
      return;
    }
    raf = requestAnimationFrame(loop);
  };

  const pause = (): void => {
    if (raf === 0) return;
    cancelAnimationFrame(raf);
    raf = 0;
  };

  const start = (): void => {
    active = true;
    resume();
  };

  const stop = (): void => {
    active = false;
    pause();
  };

  canvas.addEventListener("pointermove", (event) => {
    if (event.pointerType !== "mouse") return;
    highlighted = pickSign(event.clientX, event.clientY)?.material ?? null;
  });

  canvas.addEventListener("pointerleave", () => {
    highlighted = null;
  });

  canvas.addEventListener("pointerdown", (event) => {
    const hit = pickSign(event.clientX, event.clientY);
    if (hit !== null) openSign(hit);
  });

  // The street is also walkable from the keyboard: the arrows move the glow
  // from sign to sign and Enter takes the one it is on. An open overlay owns
  // the keyboard, so it claims those keys first.
  const selectSign = (delta: number): void => {
    if (signVisuals.length === 0) return;
    const current = signVisuals.findIndex((entry) => entry.material === highlighted);
    const next =
      current === -1
        ? Math.max(0, delta > 0 ? 0 : signVisuals.length - 1)
        : (current + delta + signVisuals.length) % signVisuals.length;
    highlighted = signVisuals[next]?.material ?? null;
  };

  document.addEventListener("keydown", (event) => {
    const html = document.documentElement;
    if (
      !active ||
      html.classList.contains("shop-open") ||
      html.classList.contains("equipment-open") ||
      html.classList.contains("mail-open")
    )
      return;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      selectSign(1);
      event.preventDefault();
      return;
    }
    if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      selectSign(-1);
      event.preventDefault();
      return;
    }
    if (event.key !== "Enter" && event.key !== " ") return;
    const visual = signVisuals.find((entry) => entry.material === highlighted);
    if (visual === undefined) return;
    event.preventDefault();
    openSign(visual);
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) pause();
    else if (active) resume();
  });

  if (import.meta.env.DEV) {
    (window as unknown as { __town?: unknown }).__town = {
      THREE,
      scene,
      camera,
      renderer,
      scene01: postMaterial,
      pickAt: (x: number, y: number): string | null => pickSign(x, y)?.href ?? null,
      highlight: (): string | null =>
        signVisuals.find((entry) => entry.material === highlighted)?.href ?? null,
      boxes: () =>
        signVisuals.map((entry) => ({
          href: entry.href,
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
      applySeeThrough(gltf.scene);
      buildSignVisuals(gltf.scene);
      host.classList.add("town-ready");
      if (active) resume();
    },
    undefined,
    () => {
      host.classList.add("town-failed");
      if (active) resume();
    },
  );

  return { start, stop };
}
