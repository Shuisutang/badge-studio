/**
 * 3D preview (lazy-loaded chunk; the 2D app never imports three.js directly).
 *
 * Tin badge: a height-field face (rolled rim + gentle dome) with the print as
 * texture and a clear-coat, a brushed-metal back. Acrylic: a thick extruded
 * plate with a real drill hole, physical transmission/IOR/dispersion, and the
 * print sitting on its back face. A studio environment map makes highlights
 * slide across the surface as you drag.
 */
import type { ItemSettings } from '../model/types';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { ACRYLIC_FACE, ACRYLIC_HOLE, BADGE_FACE, DESIGN, SQUARE_CORNER } from '../render/geometry';
import { ACRYLIC_LIGHT } from '../render/lighting';
import { faceUv, projectToRoundedRect, roundedRectSdf, tinHeight, tinWallUv, TIN_SIDE_DEPTH, type TinShape } from './geometry3d';
import { roundedShape } from './modelGeometry';
import { createTinBack } from './tinBack';

type Finish = Pick<ItemSettings, 'finish' | 'finishStrength'>;

function applyFinish(mat: THREE.MeshPhysicalMaterial, input: Finish) {
  const k = input.finishStrength / 100;
  if (!k || input.finish === 'standard') return;
  if (input.finish === 'matte') {
    mat.roughness += (0.83 - mat.roughness) * k;
    mat.clearcoat *= 1 - k;
    mat.clearcoatRoughness = 0.65 * k;
    return;
  }
  mat.roughness *= 1 - 0.83 * k;
  mat.clearcoat += (1 - mat.clearcoat) * k;
  mat.clearcoatRoughness *= 1 - 0.85 * k;
  if (input.finish === 'holo') {
    mat.iridescence = k;
    mat.iridescenceIOR = 1.65;
    mat.iridescenceThicknessRange = [140, 490];
    mat.specularIntensity += (1 - mat.specularIntensity) * k;
  }
}

export interface ViewerInput extends Finish {
  /** print-only render on the 960 design canvas (any resolution, square) */
  print: HTMLCanvasElement;
  /** Tin side wrap uses the same artwork with the front watermark omitted. */
  sidePrint?: HTMLCanvasElement;
  /** acrylic: alpha footprint of the printed art panel (where the back white ink is) */
  inkMask?: HTMLCanvasElement;
  style: 'rounded' | 'square' | 'tilted' | 'acrylic';
  /** design-space corner radius of the badge face */
  radius: number;
  hole: boolean;
  /** 0…1 from the 弧面强度 slider */
  bevel: number;
  /** 0…0.6 from 表面高光 */
  gloss: number;
  background: string;
}

export interface Viewer {
  update(input: ViewerInput): void;
  setFinish(input: Finish): void;
  resetView(): void;
  flip(): void;
  dispose(): void;
  /** for tests */
  readonly info: { frames: number; triangles: number; style: string; camera: number[] };
}

const isSmall = () => Math.min(window.innerWidth, window.innerHeight) < 700;

/** Broad softboxes and narrow strip lights, visible only in material reflections. */
function studioEnvironment(): THREE.Scene {
  const room = new THREE.Scene();
  room.background = new THREE.Color(0x454a52);
  const cards: [number, number, number, number, number, number][] = [
    [-2, 0.7, 4, 0.85, 4, 3], [4, 0.5, 2, 0.65, 4, 4],
    [0, 5, 0, 4, 2, 5], [-1.5, 1, -4, 2.4, 4, 4],
    [3, -1, -3, 0.7, 3, 2],
  ];
  for (const [x, y, z, w, h, intensity] of cards) {
    const card = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color().setScalar(intensity), side: THREE.DoubleSide }));
    card.position.set(x, y, z);
    card.lookAt(0, 0, 0);
    card.rotateZ(-0.25);
    room.add(card);
  }
  return room;
}

function tinFaceGeometry(shape: TinShape, seg: number, face: typeof BADGE_FACE): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(shape.hx * 2, shape.hy * 2, seg, seg);
  const pos = g.attributes.position as THREE.BufferAttribute;
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    if (roundedRectSdf(x, y, shape.hx, shape.hy, shape.r) > 0) [x, y] = projectToRoundedRect(x, y, shape.hx, shape.hy, shape.r);
    pos.setXYZ(i, x, y, tinHeight(x, y, shape));
    const [u, v] = faceUv(x, y, shape.hx, shape.hy, face, DESIGN);
    uv.setXY(i, u, v);
  }
  g.computeVertexNormals();
  return g;
}

/** soft round shadow texture for the floor */
function shadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const x = c.getContext('2d')!;
  const g = x.createRadialGradient(128, 128, 0, 128, 128, 128);
  g.addColorStop(0, 'rgba(40,54,76,.32)');
  g.addColorStop(0.45, 'rgba(40,54,76,.14)');
  g.addColorStop(1, 'rgba(40,54,76,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
}

export function createViewer(host: HTMLElement, first: ViewerInput): Viewer {
  const small = isSmall();
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, small ? 2 : 1.75));
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  host.appendChild(renderer.domElement);
  renderer.domElement.style.touchAction = 'none';

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = studioEnvironment();
  const envTarget = pmrem.fromScene(room, 0.015);
  room.traverse((o) => {
    if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); }
  });
  const env = envTarget.texture;
  scene.environment = env;
  scene.environmentIntensity = 0.9;

  const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 50);
  const key = new THREE.DirectionalLight(0xffffff, 1.6);
  key.position.set(-2.2, 2.8, 3.2);
  const backLight = new THREE.DirectionalLight(0xffffff, 1.1);
  backLight.position.set(1.8, 2.2, -3);
  backLight.castShadow = true;
  backLight.shadow.mapSize.set(1024, 1024);
  Object.assign(backLight.shadow.camera, { left: -0.8, right: 0.8, top: 0.8, bottom: -0.8, near: 0.1, far: 8 });
  backLight.shadow.bias = -0.0002;
  backLight.shadow.normalBias = 0.001;
  scene.add(key, backLight, new THREE.HemisphereLight(0xffffff, 0xcfd8e4, 0.35));

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(1.9, 0.5),
    new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.64;
  scene.add(floor);

  const pivot = new THREE.Group();
  scene.add(pivot);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.09;
  controls.enablePan = false;
  controls.rotateSpeed = small ? 0.9 : 0.7;
  controls.minDistance = 1.3;
  controls.maxDistance = 4.5;
  controls.minPolarAngle = Math.PI * 0.18;
  controls.maxPolarAngle = Math.PI * 0.78;

  let texture: THREE.CanvasTexture | null = null;
  let disposables: { dispose(): void }[] = [];
  const info = { frames: 0, triangles: 0, style: '', camera: [] as number[] };

  // Retain the uncoated parameters so slider changes never accumulate.
  const surfaces = new Map<THREE.MeshPhysicalMaterial, THREE.MeshPhysicalMaterialParameters>();
  function trackSurface(mat: THREE.MeshPhysicalMaterial) {
    const { roughness, clearcoat, clearcoatRoughness, iridescence, specularIntensity } = mat;
    surfaces.set(mat, { roughness, clearcoat, clearcoatRoughness, iridescence, specularIntensity });
    // Diffraction bands follow the reflection vector, so the colour travels
    // with the viewing angle even across the nearly flat centre of a badge.
    mat.onBeforeCompile = shader => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
        #ifdef USE_IRIDESCENCE
          vec3 filmRay = reflect(-normalize(vViewPosition), normal);
          float order = dot(filmRay, vec3(0.86, -0.51, 0.0));
          float phase = 24.0 * order;
          vec3 spectrum = 0.5 + 0.5 * cos(phase + vec3(0.0, 2.0944, 4.1888));
          float band = smoothstep(-0.8, 1.0, cos(order * 13.0 + 0.6));
          outgoingLight += iridescence * (0.06 + 0.28 * band) * spectrum;
        #endif
        #include <opaque_fragment>
      `);
    };
  }

  function setFinish(input: Finish) {
    for (const [mat, original] of surfaces) {
      mat.setValues(original);
      applyFinish(mat, input);
    }
    dirty = true;
  }

  function clearModel(): void {
    surfaces.clear();
    for (const d of disposables) d.dispose();
    disposables = [];
    pivot.clear();
  }

  function build(input: ViewerInput): void {
    clearModel();
    scene.background = new THREE.Color(input.background);
    texture?.dispose();
    texture = new THREE.CanvasTexture(input.print);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    texture.generateMipmaps = true;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    info.style = input.style;
    if (input.style === 'acrylic') buildAcrylic(input, texture);
    else buildTin(input, texture);
    setFinish(input);
    info.triangles = 0;
    pivot.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && m.geometry.index) info.triangles += m.geometry.index.count / 3;
      else if (m.isMesh) info.triangles += (m.geometry.attributes.position as THREE.BufferAttribute).count / 3;
    });
  }

  function buildTin(input: ViewerInput, map: THREE.Texture): void {
    const f = BADGE_FACE;
    const hx = 0.5;
    const hy = 0.5;
    const r = (input.style === 'square' ? SQUARE_CORNER : input.radius) / f.w;
    const sq = input.style === 'square';
    // 直角吧唧 has a flat face and a tight rim; the rounded one is gently domed
    const shape: TinShape = sq
      ? { hx, hy, r: Math.max(0.004, r), roll: 0.022, rimH: 0.026, domeH: 0.002 + 0.004 * input.bevel }
      : { hx, hy, r: Math.max(0.004, r), roll: 0.045, rimH: 0.03 + 0.012 * input.bevel, domeH: 0.008 + 0.022 * input.bevel };
    const geo = tinFaceGeometry(shape, small ? 140 : 200, f);
    const mat = new THREE.MeshPhysicalMaterial({
      map,
      roughness: 0.42 - input.gloss * 0.4,
      metalness: 0,
      clearcoat: 1,
      clearcoatRoughness: 0.14 - input.gloss * 0.15,
      specularIntensity: 0.6,
    });
    const side = TIN_SIDE_DEPTH;
    const face = new THREE.Mesh(geo, mat);
    face.position.z = side / 2;
    // The printed paper/film wraps the entire shell side, including square tins.
    const wallGeo = new THREE.ExtrudeGeometry(roundedShape(hx, hy, shape.r), { depth: side, bevelEnabled: false, curveSegments: 24 });
    wallGeo.translate(0, 0, -side / 2);
    const wuv = wallGeo.attributes.uv as THREE.BufferAttribute;
    const wpos = wallGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < wpos.count; i++) {
      const [u, v] = tinWallUv(wpos.getX(i), wpos.getY(i), wpos.getZ(i), shape, side, f, DESIGN);
      wuv.setXY(i, u, v);
    }
    const wallMat = mat.clone();
    trackSurface(mat);
    trackSurface(wallMat);
    if (input.sidePrint) {
      const sideMap = new THREE.CanvasTexture(input.sidePrint);
      sideMap.colorSpace = map.colorSpace;
      sideMap.anisotropy = map.anisotropy;
      sideMap.minFilter = map.minFilter;
      wallMat.map = sideMap;
      disposables.push(sideMap);
    }
    // Omit the solid extrusion caps: the separate recessed back must remain visible.
    const sideGroups = wallGeo.groups.filter((g) => g.materialIndex === 1);
    wallGeo.clearGroups();
    for (const g of sideGroups) wallGeo.addGroup(g.start, g.count, 0);
    // An array is intentional: three.js applies geometry groups only to material arrays.
    const wall = new THREE.Mesh(wallGeo, [wallMat]);
    const back = createTinBack(shape.r);
    back.model.traverse((o) => {
      if (o instanceof THREE.Mesh) { o.castShadow = true; o.receiveShadow = true; }
    });
    pivot.add(face, wall, back.model);
    disposables.push(geo, mat, wallGeo, wallMat, ...back.disposables);
  }

  function buildAcrylic(input: ViewerInput, map: THREE.Texture): void {
    const f = ACRYLIC_FACE;
    const hx = 0.5;
    const hy = 0.5;
    const r = ACRYLIC_LIGHT.radius / f.w;
    const T = 0.075; // approximately 3.75 mm on a 50 mm plate
    const bevel = 0.004;
    const outline = roundedShape(hx - bevel, hy - bevel, Math.max(0.002, r - bevel));
    const holeX = -hx + ACRYLIC_HOLE.dx / f.w;
    const holeY = -hy + ACRYLIC_HOLE.dy / f.w;
    const holeR = (ACRYLIC_HOLE.r + ACRYLIC_LIGHT.hole.wall) / f.w;
    if (input.hole) {
      const h = new THREE.Path();
      h.absarc(holeX, holeY, holeR + bevel, 0, Math.PI * 2, true);
      outline.holes.push(h);
    }
    const geo = new THREE.ExtrudeGeometry(outline, { depth: T - 2 * bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 4, curveSegments: 24 });
    geo.translate(0, 0, -T / 2 + bevel);
    const mat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      metalness: 0,
      roughness: 0.045 - input.gloss * 0.035,
      transmission: 1,
      thickness: T,
      ior: 1.49,
      dispersion: 0.035,
      attenuationColor: new THREE.Color(0xf1faf9),
      attenuationDistance: 1.8,
      specularIntensity: 1,
      envMapIntensity: 0.85,
    });
    // The cut edge is subtly less polished than the faces, and catches the strip lights.
    trackSurface(mat);
    const edgeMat = mat.clone();
    edgeMat.roughness = 0.085;
    edgeMat.envMapIntensity = 1.25;
    // The drill wall is a short optical path. Reusing the full plate thickness
    // here samples the dark print behind it and makes the hole look inked black.
    const holeMat = mat.clone();
    holeMat.roughness = 0.16;
    holeMat.thickness = T * 0.12;
    holeMat.transmission = 0.96;
    holeMat.envMapIntensity = 1.1;
    if (input.hole) {
      const groups = geo.groups.slice();
      const positions = geo.attributes.position as THREE.BufferAttribute;
      geo.clearGroups();
      for (const group of groups) {
        let start = group.start;
        let material = -1;
        for (let i = group.start; i < group.start + group.count; i += 3) {
          let isHole = group.materialIndex === 1;
          for (let j = i; j < i + 3 && isHole; j++) {
            isHole = Math.hypot(positions.getX(j) - holeX, positions.getY(j) - holeY) < holeR + bevel * 2 + 0.002;
          }
          const next = isHole ? 2 : group.materialIndex!;
          if (next !== material) {
            if (i > start) geo.addGroup(start, i - start, material);
            start = i;
            material = next;
          }
        }
        geo.addGroup(start, group.start + group.count - start, material);
      }
    }
    const plate = new THREE.Mesh(geo, [mat, edgeMat, holeMat]);

    // The print, on the back face inside the plate, seen through the acrylic.
    const printShape = roundedShape(hx - 0.002, hy - 0.002, Math.max(0.002, r - 0.002));
    if (input.hole) {
      const h = new THREE.Path();
      h.absarc(holeX, holeY, holeR, 0, Math.PI * 2, true);
      printShape.holes.push(h);
    }
    const pGeo = new THREE.ShapeGeometry(printShape, 24);
    const pos = pGeo.attributes.position as THREE.BufferAttribute;
    const uv = pGeo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const [u, v] = faceUv(pos.getX(i), pos.getY(i), hx, hy, f, DESIGN, 1);
      uv.setXY(i, u, v);
    }
    // Alpha test keeps the print in the opaque transmission pass while cutting away
    // the unprinted margin. A transparent material would disappear behind the glass.
    const pMat = new THREE.MeshStandardMaterial({ map, alphaTest: 0.02, roughness: 0.65, metalness: 0 });
    const print = new THREE.Mesh(pGeo, pMat);
    print.position.z = -T / 2 - 0.0003;
    // Back-printed plate seen from behind: a crisp, flat, slightly translucent
    // white-ink layer exactly under the art panel (mirrored by BackSide), with
    // clear acrylic around it. It sits just outside the back face so it blends
    // over the transmissive plate instead of being hidden inside it.
    const backTex = new THREE.CanvasTexture(backPrintCanvas(input.print, input.inkMask));
    backTex.colorSpace = THREE.SRGBColorSpace;
    backTex.anisotropy = map.anisotropy;
    const wMat = new THREE.MeshStandardMaterial({ map: backTex, transparent: true, depthWrite: false, roughness: 0.8, metalness: 0, side: THREE.BackSide });
    const white = new THREE.Mesh(pGeo, wMat);
    white.position.z = -T / 2 - 0.0008;
    white.renderOrder = 2;
    pivot.add(print, white, plate);
    disposables.push(geo, mat, edgeMat, holeMat, pGeo, pMat, wMat, backTex);
  }

  function resize(): void {
    const w = host.clientWidth || 1;
    const h = host.clientHeight || 1;
    renderer.setSize(w, h, false);
    renderer.domElement.style.width = w + 'px';
    renderer.domElement.style.height = h + 'px';
    camera.aspect = w / h;
    // keep the plate fully in view on tall phones: widen the vertical FOV
    // instead of backing off, so the badge fills the screen width.
    const dist = 2.6;
    const half = 0.72 / dist; // tan of the half-angle that fits ±0.72 (plate + margin)
    camera.fov = (2 * Math.atan(camera.aspect < 1 ? Math.min(Math.tan((65 * Math.PI) / 360), half / camera.aspect) : half) * 180) / Math.PI;
    if (!userMoved) camera.position.setLength(dist);
    camera.updateProjectionMatrix();
    dirty = true;
  }

  let userMoved = false;
  let dirty = true;
  let flipTarget = 0;
  let flipCur = 0;
  let intro = 0;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  function resetView(): void {
    camera.position.set(0.8, 0.4, 2.45);
    controls.target.set(0, 0, 0);
    userMoved = false;
    flipTarget = 0;
    intro = reduceMotion.matches ? 0 : performance.now();
    resize();
  }
  controls.addEventListener('start', () => {
    userMoved = true;
    intro = 0;
  });
  controls.addEventListener('change', () => (dirty = true));

  let raf = 0;
  let last = performance.now();
  function loop(now: number): void {
    raf = requestAnimationFrame(loop);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (document.hidden) return;
    let sway = 0;
    if (intro && !reduceMotion.matches) {
      // gentle intro sway so the highlight visibly slides across the face
      const t = (now - intro) / 1000;
      if (t < 4) sway = Math.sin(t * 1.6) * 0.38 * (1 - t / 4);
      else intro = 0;
      dirty = true;
    }
    if (flipCur !== flipTarget) {
      flipCur = reduceMotion.matches ? flipTarget : flipCur + (flipTarget - flipCur) * (1 - Math.exp(-dt * 7));
      if (Math.abs(flipTarget - flipCur) < 1e-3) flipCur = flipTarget;
      dirty = true;
    }
    pivot.rotation.y = flipCur + sway;
    if (controls.update()) dirty = true;
    if (!dirty) return;
    dirty = false;
    renderer.render(scene, camera);
    info.frames++;
    info.camera = [...camera.position.toArray(), ...controls.target.toArray(), camera.fov].map((v) => Math.round(v * 1000) / 1000);
  }

  const ro = new ResizeObserver(resize);
  ro.observe(host);
  build(first);
  resetView();
  raf = requestAnimationFrame(loop);

  return {
    info,
    setFinish,
    update(input) {
      build(input);
      dirty = true;
    },
    resetView,
    flip() {
      intro = 0;
      dirty = true;
      flipTarget = flipTarget === 0 ? Math.PI : 0;
      dirty = true;
    },
    dispose() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      clearModel();
      texture?.dispose();
      envTarget.dispose();
      pmrem.dispose();
      floor.geometry.dispose();
      floor.material.map?.dispose();
      floor.material.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
}

/** Back white-ink colour (≈ #e6e6e8) and its opacity. */
export const BACK_INK = { rgb: [230, 230, 232] as const, opacity: 0.88, artHint: 0.04 };

/**
 * The back of a back-printed acrylic plate: the white-ink layer as a crisp
 * silhouette of the printed art panel (mask alpha, no blur), flat off-white,
 * ~88 % opaque, with at most a 4 % hint of the art's luminance. Outside the
 * mask the texture is fully transparent, so the clear acrylic margin stays clear.
 */
export function backPrintCanvas(print: HTMLCanvasElement, mask?: HTMLCanvasElement, size = Math.min(1024, print.width)): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = out.height = size;
  const ctx = out.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(print, 0, 0, size, size);
  const art = ctx.getImageData(0, 0, size, size).data;
  let m: Uint8ClampedArray | null = null;
  if (mask) {
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(mask, 0, 0, size, size);
    m = ctx.getImageData(0, 0, size, size).data;
  }
  const img = ctx.createImageData(size, size);
  const d = img.data;
  const [ir, ig, ib] = BACK_INK.rgb;
  for (let i = 0; i < d.length; i += 4) {
    const a = m ? m[i + 3]! / 255 : art[i + 3]! / 255;
    const lum = (0.299 * art[i]! + 0.587 * art[i + 1]! + 0.114 * art[i + 2]! - 128) * BACK_INK.artHint;
    d[i] = ir + lum;
    d[i + 1] = ig + lum;
    d[i + 2] = ib + lum;
    d[i + 3] = 255 * a * BACK_INK.opacity;
  }
  ctx.putImageData(img, 0, 0);
  return out;
}
