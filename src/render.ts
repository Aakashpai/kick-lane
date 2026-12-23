// Everything three.js. Reads race state from sim.ts and never changes it.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { track, toWorld, heightAt, slopeAt, zoneAt, rng, clamp, lerp, STEP, START, FINISH, TOTAL, ROAD_HALF, VMAX, CRASH_T, ATK_T, RIDERS, ZONES, type Race, type Bike } from './sim.ts';

export const INK = 0x1a1b2e, CREAM = 0xf4e9d0, RED = 0xe2452f, TEAL = 0x1f8a84, MUSTARD = 0xf0b23a;
const STEEL = 0x8d8f99, DARK = 0x2b2d3a, PLAYER = { bike: RED, jacket: CREAM, helmet: RED, scale: 1 };

// One look per zone: screen-print poster, banded sky, flat colour, a huge low sun.
const ENV = [
  { top: 0xe9b06c, hor: 0xfbeed3, fog: 0xf6e2bc, sun: 0xfffbea, sunY: 0.2, sil: 0xe7b182, light: 0xfff3dc, li: 2.1, hemi: 1.5, fogN: 220, fogF: 950 },
  { top: 0x6fb09a, hor: 0xe3efdc, fog: 0xcfe3d2, sun: 0xfdfff2, sunY: 0.34, sil: 0x86b89f, light: 0xf4ffe6, li: 1.8, hemi: 1.4, fogN: 70, fogF: 560 },
  { top: 0xdf5a2b, hor: 0xf8cf82, fog: 0xf3bb78, sun: 0xfff0c2, sunY: 0.13, sil: 0xc65a35, light: 0xffdcae, li: 2.1, hemi: 1.4, fogN: 220, fogF: 950 },
  { top: 0x0f1530, hor: 0xc2573a, fog: 0x3b2c44, sun: 0xe2452f, sunY: 0.03, sil: 0x12162c, light: 0xaab4ff, li: 1.0, hemi: 1.25, fogN: 110, fogF: 720 },
].map((e) => ({ ...e, top: new THREE.Color(e.top), hor: new THREE.Color(e.hor), fog: new THREE.Color(e.fog), sun: new THREE.Color(e.sun), sil: new THREE.Color(e.sil), light: new THREE.Color(e.light) }));

// terrain cross-section per zone: heights at XS metres from the centre line, [left, right], then colours near to far
const XS = [8.2, 22, 48, 95];
const PROF = [
  [[-0.1, -2.2, -3.2, -3.2], [-0.1, 1.2, 6, 15]],
  [[-0.1, 2, 11, 32], [-0.1, 2.5, 13, 36]],
  [[-0.1, 3, 24, 46], [-0.1, 2, 20, 42]],
  [[-0.1, 0, 0, 0], [-0.1, 0, 0, 0]],
];
const ROUGH = [[0, 1], [1, 1], [1, 1], [0, 0]];
const TINT = [
  [[0xe6c583, 0xdcc07e, 0x2a9d96, 0x1f8a84], [0xe6c583, 0xdcb873, 0xcf9f5f, 0xc28a52]],
  [[0x5a9a5c, 0x468a50, 0x2f6e4a, 0x235a45], [0x5a9a5c, 0x468a50, 0x2f6e4a, 0x235a45]],
  [[0xd27045, 0xc9603a, 0xa8452e, 0x8f3b2a], [0xd27045, 0xc9603a, 0xa8452e, 0x8f3b2a]],
  [[0x2a3050, 0x232848, 0x1d2238, 0x1d2238], [0x2a3050, 0x232848, 0x1d2238, 0x1d2238]],
];

const m4 = new THREE.Matrix4(), quat = new THREE.Quaternion(), eul = new THREE.Euler(), v3 = new THREE.Vector3(), sc3 = new THREE.Vector3(), col = new THREE.Color(), col2 = new THREE.Color();
const W = { x: 0, y: 0, z: 0, h: 0 }, W2 = { x: 0, y: 0, z: 0, h: 0 };

// zone blend at s: zi -> zj by zt, smoothed over 240 m around each border
let zi = 0, zj = 0, zt = 0;
function zoneW(s: number) {
  zi = zj = zoneAt(s); zt = 0;
  for (let i = 1; i < ZONES.length; i++) {
    const d = s - ZONES[i].from;
    if (Math.abs(d) < 120) { zi = i - 1; zj = i; const t = (d + 120) / 240; zt = t * t * (3 - 2 * t); }
  }
}
const hash = (a: number, b: number) => { const n = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return n - Math.floor(n); };
function terrainY(s: number, x: number) {
  const base = heightAt(s), ax = Math.abs(x), side = x < 0 ? 0 : 1, i = Math.round(s / STEP);
  if (ax <= XS[0]) return base - 0.1;
  zoneW(s);
  const hAt = (k: number) => {
    const h = lerp(PROF[zi][side][k], PROF[zj][side][k], zt), rough = lerp(ROUGH[zi][side], ROUGH[zj][side], zt);
    return h + (hash(i, k * 7 + side) - 0.5) * rough * (0.5 * Math.abs(h) + (k > 0 ? 0.6 : 0));
  };
  for (let k = 1; k < XS.length; k++) if (ax <= XS[k]) return base + lerp(hAt(k - 1), hAt(k), (ax - XS[k - 1]) / (XS[k] - XS[k - 1]));
  return base + hAt(XS.length - 1);
}

function part(g: THREE.BufferGeometry, hex: number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  const geo = g.index ? g.toNonIndexed() : g;
  geo.applyMatrix4(m4.compose(v3.set(x, y, z), quat.setFromEuler(eul.set(rx, ry, rz)), sc3.set(sx, sy, sz)));
  col.setHex(hex);
  const n = geo.attributes.position.count, c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.toArray(c, i * 3);
  return geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
}
const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const cyl = (rt: number, rb: number, h: number, seg = 6) => new THREE.CylinderGeometry(rt, rb, h, seg);
const cone = (r: number, h: number, seg = 6) => new THREE.ConeGeometry(r, h, seg);
const merge = (gs: THREE.BufferGeometry[]) => mergeGeometries(gs)!;
const lit = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
const HALF = Math.PI / 2;

function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---- bikes and riders ----
const HIPS = new THREE.Vector3(0, 1.02, 0.42);
function limb(mat: THREE.Material, w: number, len: number, hex: number, end: THREE.BufferGeometry) {
  const g = new THREE.Group(), low = new THREE.Group();
  g.add(new THREE.Mesh(part(box(w, len, w), hex, 0, -len / 2, 0), mat), low);
  low.position.y = -len;
  low.add(new THREE.Mesh(merge([part(box(w * 0.85, len, w * 0.85), hex, 0, -len / 2, 0), end]), mat));
  return { g, low };
}
function makeBike(c: { bike: number; jacket: number; helmet: number; scale: number }, ghost = false) {
  const mat = ghost ? new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, transparent: true, opacity: 0.42, depthWrite: false }) : lit;
  const root = new THREE.Group(), tilt = new THREE.Group(), frame = new THREE.Group(), rider = new THREE.Group();
  root.rotation.order = 'YXZ';
  root.scale.setScalar(c.scale * 1.15);
  root.add(tilt); tilt.add(frame, rider);
  frame.add(new THREE.Mesh(merge([
    part(box(0.42, 0.3, 0.7), c.bike, 0, 0.95, -0.15), part(box(0.4, 0.42, 0.32), c.bike, 0, 1.04, -0.62, 0.3), part(box(0.24, 0.14, 0.06), CREAM, 0, 1.04, -0.8),
    part(box(0.34, 0.22, 0.04), INK, 0, 1.3, -0.66, -0.5), part(box(0.36, 0.12, 0.6), INK, 0, 0.92, 0.45), part(box(0.3, 0.2, 0.42), c.bike, 0, 0.99, 0.86, 0.25),
    part(box(0.22, 0.08, 0.05), RED, 0, 1.02, 1.08), part(box(0.36, 0.4, 0.55), DARK, 0, 0.55, 0), part(box(0.3, 0.2, 0.5), c.bike, 0, 0.36, -0.05),
    part(cyl(0.035, 0.035, 0.9), STEEL, 0.14, 0.72, -0.8, 0.42), part(cyl(0.035, 0.035, 0.9), STEEL, -0.14, 0.72, -0.8, 0.42),
    part(cyl(0.03, 0.03, 0.74), INK, 0, 1.18, -0.55, 0, 0, HALF), part(box(0.08, 0.08, 0.7), STEEL, 0.12, 0.38, 0.55), part(box(0.08, 0.08, 0.7), STEEL, -0.12, 0.38, 0.55),
    part(cyl(0.07, 0.1, 0.85), 0xc9c4b8, 0.25, 0.52, 0.62, HALF + 0.15), part(box(0.17, 0.06, 0.5), c.bike, 0, 0.75, -0.95, 0.1),
  ]), mat));
  const wheelGeo = merge([part(new THREE.TorusGeometry(0.27, 0.1, 6, 14), INK, 0, 0, 0, 0, HALF), part(cyl(0.2, 0.2, 0.09, 8), c.bike, 0, 0, 0, 0, 0, HALF), part(box(0.1, 0.5, 0.07), CREAM)]);
  const wheels = [-0.95, 0.85].map((z) => { const w = new THREE.Mesh(wheelGeo, mat); w.position.set(0, 0.37, z); frame.add(w); return w; });
  // rider, built around the hips so a tumble spins about the body
  rider.position.copy(HIPS);
  const torso = new THREE.Mesh(merge([
    part(box(0.46, 0.62, 0.28), c.jacket, 0, 0.31, 0), part(box(0.3, 0.26, 0.04), c.bike, 0, 0.36, 0.15), part(box(0.48, 0.1, 0.3), INK, 0, 0.04, 0),
    part(new THREE.SphereGeometry(0.21, 7, 5), c.helmet, 0, 0.84, -0.03), part(box(0.3, 0.11, 0.14), INK, 0, 0.87, -0.17, 0.2),
  ]), mat);
  torso.rotation.x = -0.65;
  rider.add(torso);
  const arms = [-1, 1].map((sd) => { const a = limb(mat, 0.13, 0.36, c.jacket, part(box(0.13, 0.12, 0.13), INK, 0, -0.4, 0)); a.g.position.set(sd * 0.28, 0.446, -0.339); rider.add(a.g); return a; });
  const legs = [-1, 1].map((sd) => { const l = limb(mat, 0.17, 0.44, DARK, part(box(0.15, 0.12, 0.3), INK, 0, -0.46, -0.08)); l.g.position.set(sd * 0.17, -0.02, 0); rider.add(l.g); return l; });
  const iron = new THREE.Mesh(merge([part(cyl(0.04, 0.04, 0.95), MUSTARD, 0, -0.45, -0.42, HALF), part(box(0.16, 0.1, 0.1), MUSTARD, 0, -0.45, -0.9)]), mat);
  iron.visible = false;
  arms[1].low.add(iron);
  const flame = new THREE.Mesh(cone(0.16, 1.6, 6).rotateX(HALF).translate(0.25, 0.62, 1.85), new THREE.MeshBasicMaterial({ color: MUSTARD, fog: false }));
  flame.visible = false;
  frame.add(flame);
  let spin = 0, dir = 1;

  function update(b: Bike, dt: number, time: number) {
    toWorld(b.s, b.x, W);
    root.position.set(W.x, b.y, W.z);
    root.rotation.set(Math.atan(slopeAt(b.s)) + clamp(b.vy * 0.004, -0.2, 0.25) * (b.airT > 0 ? 1 : 0), -(W.h + Math.atan2(b.vx, Math.max(b.v, 14))), 0);
    root.visible = b.safeT <= 0 || b.safeT > 100 || Math.floor(time * 14) % 2 === 0; // blink while safe after a remount
    spin += (b.v * dt) / 0.37;
    wheels[0].rotation.x = wheels[1].rotation.x = -spin;
    iron.visible = b.weapon > 0;
    flame.visible = b.boosting;
    flame.scale.z = 0.7 + Math.random() * 0.6;
    if (b.crashT <= 0) {
      tilt.rotation.z = -b.lean;
      frame.rotation.set(0, 0, 0);
      rider.position.copy(HIPS); rider.rotation.set(0, 0, 0);
      const a = b.atk, ph = a ? a.t / ATK_T : 0, ext = a ? (ph < 0.3 ? ph / 0.3 : 1 - (ph - 0.3) / 0.7) : 0;
      if (a && iron.parent !== arms[a.side < 0 ? 0 : 1].low) arms[a.side < 0 ? 0 : 1].low.add(iron);
      for (let i = 0; i < 2; i++) {
        const sd = i ? 1 : -1, on = a && a.side === sd ? ext : 0, pu = a && a.kind !== 'kick' ? on : 0, ki = a && a.kind === 'kick' ? on : 0;
        arms[i].g.rotation.set(lerp(1.14, 0.2, pu), 0, sd * 1.45 * pu); arms[i].low.rotation.x = lerp(0.25, 0, pu);
        legs[i].g.rotation.set(lerp(1.05, 0.35, ki), 0, sd * lerp(0.18, 1.35, ki)); legs[i].low.rotation.x = lerp(-1.5, -0.1, ki);
      }
      const reel = b.stunT > 0 ? Math.sin(b.stunT * 30) * 0.25 : 0;
      torso.rotation.set(-0.65 + (a ? 0.2 * ext : 0), 0, (a ? -a.side * 0.35 * ext : 0) + reel);
      dir = b.vx >= 0 ? 1 : -1;
    } else {
      // thrown clear, bounce, tumble, then scramble back on in the last half second
      const tt = CRASH_T - b.crashT, out = clamp(b.crashT / 0.45, 0, 1);
      const fly = 6 * (1 - Math.exp(-1.8 * tt)), up = Math.min(1, tt * 5), hop = Math.abs(Math.sin(tt * 5.5)) * Math.exp(-1.4 * tt) * 2.4;
      tilt.rotation.z = 0;
      frame.rotation.set(0, dir * Math.min(tt, 1) * 0.9 * out, dir * 1.4 * Math.min(1, tt * 6) * out);
      rider.position.set(HIPS.x + dir * fly * 0.35 * out, lerp(HIPS.y, lerp(HIPS.y, 0.3, up) + hop, out), HIPS.z - fly * out);
      rider.rotation.set(-lerp(Math.PI * 4, Math.min(tt * 11, Math.PI * 4.5), out), 0, dir * 0.5 * out);
      for (let i = 0; i < 2; i++) {
        const sd = i ? 1 : -1, f = Math.sin(tt * 13 + i * 2) * out;
        arms[i].g.rotation.set(lerp(1.14, 2.6 + f, out), 0, sd * (1.1 + f * 0.5) * out); arms[i].low.rotation.x = 0.25;
        legs[i].g.rotation.set(lerp(1.05, 0.3 - f, out), 0, sd * lerp(0.18, 0.6, out)); legs[i].low.rotation.x = lerp(-1.5, -0.5 + f, out);
      }
    }
  }
  return { root, update };
}

function carGeo(body: number) {
  const g = [part(box(1.9, 0.62, 4.4), body, 0, 0.62, 0), part(box(1.66, 0.55, 2.3), 0x23263a, 0, 1.2, 0.25), part(box(1.7, 0.07, 2.1), body, 0, 1.5, 0.25),
    part(box(1.5, 0.16, 0.06), CREAM, 0, 0.72, -2.2), part(box(1.5, 0.14, 0.06), RED, 0, 0.74, 2.2), part(box(1.94, 0.14, 4.44), INK, 0, 0.36, 0)];
  for (const x of [-0.92, 0.92]) for (const z of [-1.45, 1.45]) g.push(part(cyl(0.34, 0.34, 0.26, 8), INK, x, 0.34, z, 0, 0, HALF));
  return merge(g);
}
function truckGeo() {
  const g = [part(box(2.3, 1.9, 1.9), RED, 0, 1.55, -2.7), part(box(1.9, 0.6, 0.06), 0x23263a, 0, 1.95, -3.66), part(box(2.5, 2.7, 5.4), CREAM, 0, 2, 1),
    part(box(2.5, 0.5, 5.42), TEAL, 0, 1.3, 1), part(box(2, 0.18, 0.06), CREAM, 0, 0.8, -3.66), part(box(2.2, 0.16, 0.06), RED, 0, 0.9, 3.7), part(box(2.2, 0.3, 7.2), INK, 0, 0.55, 0)];
  for (const x of [-1.05, 1.05]) for (const z of [-2.7, 1.2, 2.6]) g.push(part(cyl(0.45, 0.45, 0.3, 8), INK, x, 0.45, z, 0, 0, HALF));
  return merge(g);
}

export function createView(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(64, 1, 0.5, 1400);
  scene.fog = new THREE.Fog(0xffffff, 200, 900);
  scene.add(camera);
  const hemi = new THREE.HemisphereLight(0xffffff, 0x8a7a66, 1.4), sunLight = new THREE.DirectionalLight(0xffffff, 2);
  sunLight.position.set(-0.4, 0.9, 0.6);
  scene.add(hemi, sunLight);
  const rand = rng(11);

  // sky: banded gradient, sun disc and a jagged far ridge, all following the camera
  const far = { depthWrite: false, depthTest: false, fog: false };
  const skyU = { top: { value: new THREE.Color() }, hor: { value: new THREE.Color() } };
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1200, 24, 12), new THREE.ShaderMaterial({
    ...far, side: THREE.BackSide, uniforms: skyU,
    vertexShader: 'varying vec3 d;\nvoid main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform vec3 top; uniform vec3 hor; varying vec3 d;\nvoid main(){ float h = clamp(normalize(d).y * 2.4, 0.0, 1.0); h = floor(pow(h, 0.75) * 7.0 + 0.5) / 7.0;\n gl_FragColor = vec4(mix(hor, top, h), 1.0);\n#include <colorspace_fragment>\n}',
  }));
  const sun = new THREE.Mesh(new THREE.CircleGeometry(95, 40), new THREE.MeshBasicMaterial({ ...far }));
  const ridgePts: number[] = [];
  for (let i = 0, h0 = 60; i < 72; i++) {
    const a0 = (i / 72) * Math.PI * 2, a1 = ((i + 1) / 72) * Math.PI * 2, h1 = i === 71 ? 60 : 40 + rand() * 150;
    const x0 = Math.cos(a0) * 1100, z0 = Math.sin(a0) * 1100, x1 = Math.cos(a1) * 1100, z1 = Math.sin(a1) * 1100;
    ridgePts.push(x0, -200, z0, x1, -200, z1, x1, h1, z1, x0, -200, z0, x1, h1, z1, x0, h0, z0);
    h0 = h1;
  }
  const ridge = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(ridgePts, 3)), new THREE.MeshBasicMaterial({ ...far, side: THREE.DoubleSide }));
  sky.renderOrder = -3; sun.renderOrder = -2; ridge.renderOrder = -1;
  sky.frustumCulled = sun.frustumCulled = ridge.frustumCulled = false;
  scene.add(sky, sun, ridge);

  // Only the stretch of road between here and the fog is drawn: see cull().
  const CHUNK = 250, chunks: { mesh: THREE.Object3D; s: number }[] = [], ribbons: { g: THREE.BufferGeometry; row: number }[] = [];
  function cull(from: number, to: number) {
    for (const c of chunks) c.mesh.visible = c.s + CHUNK > from && c.s < to;
    const a = clamp(Math.floor(from / STEP), 0, track.n - 1), b = clamp(Math.ceil(to / STEP), a, track.n - 1);
    for (const r of ribbons) r.g.setDrawRange(a * r.row, (b - a) * r.row);
  }
  // road ribbon
  const n = track.n, RW = ROAD_HALF + 0.9;
  {
    const pos = new Float32Array(n * 6), uv = new Float32Array(n * 4), idx: number[] = [];
    for (let i = 0; i < n; i++) {
      toWorld(i * STEP, -RW, W); pos.set([W.x, W.y, W.z], i * 6);
      toWorld(i * STEP, RW, W); pos.set([W.x, W.y, W.z], i * 6 + 3);
      uv.set([0, (i * STEP) / 24, 1, (i * STEP) / 24], i * 4);
      if (i < n - 1) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    }
    const g = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(pos, 3)).setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx); g.computeVertexNormals();
    const tex = canvasTex(512, 512, (c) => {
      const m = 512 / (2 * RW), X = (x: number) => (x + RW) * m;
      c.fillStyle = '#3b3c48'; c.fillRect(0, 0, 512, 512);
      for (let i = 0; i < 700; i++) { c.fillStyle = rand() < 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.12)'; c.fillRect(rand() * 512, rand() * 512, 2, 14 + rand() * 40); }
      for (let i = 0; i < 4; i++) for (const x of [0, 512 - 0.9 * m]) { c.fillStyle = '#e2452f'; c.fillRect(x, i * 128, 0.9 * m, 64); c.fillStyle = '#f4e9d0'; c.fillRect(x, i * 128 + 64, 0.9 * m, 64); }
      c.fillStyle = '#f4e9d0';
      for (const x of [-ROAD_HALF + 0.15, ROAD_HALF - 0.33]) c.fillRect(X(x), 0, 0.18 * m, 512);
      for (const x of [-3.5, 3.5]) c.fillRect(X(x) - 0.09 * m, 0, 0.18 * m, 200);
      c.fillStyle = '#f0b23a';
      for (const x of [-0.26, 0.12]) c.fillRect(X(x), 0, 0.14 * m, 512);
    });
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    const road = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: tex }));
    road.frustumCulled = false;
    ribbons.push({ g, row: 6 });
    scene.add(road);
  }
  // terrain: eight columns either side of the road, vertex coloured per zone
  {
    const cols = [-3, -2, -1, 0, 0, 1, 2, 3], pos = new Float32Array(n * 8 * 3), colr = new Float32Array(n * 8 * 3), idx: number[] = [];
    for (let i = 0; i < n; i++) for (let j = 0; j < 8; j++) {
      const s = i * STEP, k = Math.abs(cols[j]), side = j < 4 ? 0 : 1, x = (side ? 1 : -1) * XS[k];
      toWorld(s, x, W);
      pos.set([W.x, terrainY(s, x), W.z], (i * 8 + j) * 3);
      zoneW(s);
      col.setHex(TINT[zi][side][k]).lerp(col2.setHex(TINT[zj][side][k]), zt).multiplyScalar(0.93 + hash(i, j) * 0.14).toArray(colr, (i * 8 + j) * 3);
      if (i < n - 1 && j < 7) { const a = i * 8 + j; idx.push(a, a + 1, a + 8, a + 1, a + 9, a + 8); }
    }
    const g = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(pos, 3)).setAttribute('color', new THREE.BufferAttribute(colr, 3));
    g.setIndex(idx); g.computeVertexNormals();
    const land = new THREE.Mesh(g, lit);
    land.frustumCulled = false;
    ribbons.push({ g, row: 42 });
    scene.add(land);
  }
  // scenery: one InstancedMesh per kind
  const glow: number[] = [];
  {
    const mats: Record<string, THREE.Matrix4[][]> = {}; // per kind, then per CHUNK metres of road
    const put = (key: string, s: number, x: number, sx: number, sy: number, sz: number, ry = 0) => {
      toWorld(s, x, W);
      ((mats[key] ??= [])[Math.floor(s / CHUNK)] ??= []).push(new THREE.Matrix4().compose(new THREE.Vector3(W.x, terrainY(s, x), W.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry - W.h, 0)), new THREE.Vector3(sx, sy, sz)));
    };
    const side = () => (rand() < 0.5 ? -1 : 1);
    for (let s = 0; s < TOTAL; s += 6) {
      const z = zoneAt(s), k = track.k[Math.round(s / STEP)];
      if (s % 30 === 0) { put('post', s, -8, 1, 1, 1); put('post', s, 8, 1, 1, 1); }
      if (s % 24 === 0 && Math.abs(k) > 0.0035) put('chev', s, k > 0 ? -10.5 : 10.5, k > 0 ? 1 : -1, 1, 1);
      if (z === 0) {
        if (rand() < 0.5) { const sz = 0.8 + rand() * 0.7; put('palm', s, 10 + rand() * rand() * 50, sz, sz, sz, rand() * 6); }
        if (rand() < 0.14) { const sz = 0.8 + rand() * 0.5; put('palm', s, -9.5 - rand() * 2, sz, sz, sz, rand() * 6); }
        if (rand() < 0.3) put('rockA', s, side() * (10 + rand() * 12), 0.6 + rand() * 1.6, 0.5 + rand(), 0.6 + rand() * 1.6, rand() * 6);
      } else if (z === 1) {
        for (let i = 0; i < 4; i++) { const sz = 0.8 + rand() * 1.1; put('pine', s + rand() * 6, side() * (10 + rand() * rand() * 75), sz, sz * (0.9 + rand() * 0.4), sz, rand() * 6); }
      } else if (z === 2) {
        if (rand() < 0.45) { const sz = 0.7 + rand() * 0.9; put('cactus', s, side() * (10 + rand() * 10), sz, sz, sz, rand() * 6); }
        for (let i = 0; i < 2; i++) if (rand() < 0.5) put('rockB', s, side() * (10 + rand() * rand() * 60), 1 + rand() * 4, 0.8 + rand() * 3.5, 1 + rand() * 4, rand() * 6);
      } else {
        if (s % 24 === 0) for (const sd of [-1, 1]) {
          put('tower', s, sd * (21 + rand() * 5), 14 + rand() * 6, 10 + rand() * rand() * 55, 15);
          put('tower', s + 6, sd * (48 + rand() * 12), 20, 40 + rand() * 70, 20);
        }
        if (s % 48 === 0) {
          const sd = (s / 48) % 2 ? 1 : -1;
          put('lamp', s, sd * 8.7, 1, 1, 1, sd > 0 ? 0 : Math.PI);
          toWorld(s, sd * 7.1, W); glow.push(W.x, W.y + 6.75, W.z);
        }
      }
    }
    const geos: Record<string, THREE.BufferGeometry> = {
      post: merge([part(box(0.18, 1, 0.18), CREAM, 0, 0.5, 0), part(box(0.2, 0.24, 0.2), RED, 0, 0.95, 0)]),
      chev: merge([part(box(2.8, 1.4, 0.1), RED, 0, 2.1, 0), part(box(1.1, 0.26, 0.14), CREAM, 0.1, 2.38, 0.05, 0, 0, -0.6), part(box(1.1, 0.26, 0.14), CREAM, 0.1, 1.82, 0.05, 0, 0, 0.6), part(cyl(0.07, 0.07, 1.5), INK, 0, 0.7, 0)]),
      pine: merge([part(cyl(0.22, 0.3, 1.6), 0x5b3b2a, 0, 0.8, 0), part(cone(2.3, 3.2), 0x1c5244, 0, 2.8, 0), part(cone(1.8, 2.8), 0x236351, 0, 4.6, 0), part(cone(1.2, 2.4), 0x2c7560, 0, 6.2, 0)]),
      palm: merge([part(cyl(0.17, 0.22, 2.3, 5), 0x9a6b45, 0, 1.1, 0), part(cyl(0.15, 0.17, 2.2, 5), 0x9a6b45, 0.14, 3.2, 0, 0, 0, -0.1), part(cyl(0.13, 0.15, 2.2, 5), 0x8a5d3a, 0.42, 5.2, 0, 0, 0, -0.18),
        ...[0, 1, 2, 3, 4, 5, 6].map((i) => { const a = i * 0.9; return part(cone(0.5, 3.4, 4), i % 2 ? 0x1f6b54 : 0x2a8266, 0.6 + Math.cos(a) * 1.5, 6 - (i % 2) * 0.3, -Math.sin(a) * 1.5, 0, a, -(HALF + 0.4), 1, 1, 0.3); })]),
      cactus: merge([part(cyl(0.35, 0.4, 3.4), 0x2f7a57, 0, 1.7, 0), part(cyl(0.2, 0.2, 1), 0x286b4c, 0.6, 1.8, 0, 0, 0, HALF), part(cyl(0.2, 0.2, 1.3), 0x2f7a57, 1, 2.4, 0),
        part(cyl(0.2, 0.2, 0.9), 0x286b4c, -0.55, 1.3, 0, 0, 0, HALF), part(cyl(0.2, 0.2, 1), 0x2f7a57, -0.9, 1.8, 0)]),
      rockA: part(new THREE.IcosahedronGeometry(1, 0), 0xc9b698),
      rockB: part(new THREE.IcosahedronGeometry(1, 0), 0xa3442e),
      lamp: merge([part(cyl(0.09, 0.13, 7, 5), INK, 0, 3.5, 0), part(box(1.8, 0.1, 0.1), INK, -0.85, 6.95, 0), part(box(0.55, 0.14, 0.3), CREAM, -1.6, 6.85, 0)]),
      tower: new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0),
    };
    const windows = canvasTex(64, 128, (c) => {
      c.fillStyle = '#141a33'; c.fillRect(0, 0, 64, 128);
      for (let y = 0; y < 16; y++) for (let x = 0; x < 6; x++) if (rand() < 0.45) { c.fillStyle = rand() < 0.75 ? '#f0b23a' : '#f4e9d0'; c.fillRect(4 + x * 10, 3 + y * 8, 6, 4); }
    });
    windows.magFilter = THREE.NearestFilter;
    windows.wrapS = windows.wrapT = THREE.RepeatWrapping; windows.repeat.set(2, 2);
    for (const key in mats) {
      const mat = key === 'tower' ? new THREE.MeshBasicMaterial({ map: windows }) : key === 'chev' ? new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide }) : lit;
      mats[key].forEach((list, c) => { // forEach skips the empty chunks
        const mesh = new THREE.InstancedMesh(geos[key], mat, list.length);
        list.forEach((m, i) => mesh.setMatrixAt(i, m));
        mesh.frustumCulled = false;
        scene.add(mesh);
        chunks.push({ mesh, s: c * CHUNK });
      });
    }
    // start and finish: a chequered gantry and a chequered strip on the road
    const gs = [part(box(0.8, 9, 0.8), INK, -9.4, 4.5, 0), part(box(0.8, 9, 0.8), INK, 9.4, 4.5, 0)];
    for (let i = 0; i < 24; i++) for (let j = 0; j < 2; j++) {
      gs.push(part(box(0.8, 0.8, 0.5), (i + j) % 2 ? INK : CREAM, -9.2 + i * 0.8, 7.6 + j * 0.8, 0));
      gs.push(part(box(0.61, 0.04, 1), (i + j) % 2 ? INK : CREAM, -6.71 + i * 0.583, 0.03, j - 0.5));
    }
    const gantry = merge(gs);
    for (const s of [START, FINISH]) {
      const g = new THREE.Mesh(gantry, lit);
      toWorld(s, 0, W); g.position.set(W.x, W.y, W.z); g.rotation.y = -W.h;
      scene.add(g);
    }
  }
  const dot = canvasTex(32, 32, (c) => { c.fillStyle = '#fff'; c.beginPath(); c.arc(16, 16, 14, 0, 7); c.fill(); });
  const lampGlow = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(glow, 3)), new THREE.PointsMaterial({ color: MUSTARD, size: 2.2, map: dot, transparent: true, alphaTest: 0.5, fog: false }));
  lampGlow.frustumCulled = false;
  scene.add(lampGlow);

  // traffic, shadows, pickups
  const MAXC = 160;
  const carMeshes = [carGeo(CREAM), carGeo(TEAL), carGeo(MUSTARD), truckGeo()].map((g) => { const m = new THREE.InstancedMesh(g, lit, MAXC); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = false; scene.add(m); return m; });
  const shadows = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 14).rotateX(-HALF), new THREE.MeshBasicMaterial({ color: 0x0c0d18, transparent: true, opacity: 0.32, depthWrite: false }), MAXC + 12);
  shadows.instanceMatrix.setUsage(THREE.DynamicDrawUsage); shadows.frustumCulled = false;
  scene.add(shadows);
  const ironGeo = merge([part(cyl(0.07, 0.07, 1.5), MUSTARD, 0, 0, 0, 0, 0, 0.7), part(box(0.3, 0.2, 0.2), MUSTARD, -0.5, 0.6, 0, 0, 0, 0.7), part(new THREE.TorusGeometry(1.1, 0.07, 5, 18), CREAM)]);
  const pickups = [0, 1, 2, 3].map(() => { const m = new THREE.Mesh(ironGeo, new THREE.MeshBasicMaterial({ vertexColors: true })); scene.add(m); return m; });

  // riders
  const bikes = [PLAYER, ...RIDERS].map((c) => { const b = makeBike(c); scene.add(b.root); return b; });
  const ghost = makeBike({ bike: CREAM, jacket: CREAM, helmet: CREAM, scale: 1 }, true);
  scene.add(ghost.root);
  const ghostBike = { ...({} as Bike) };

  // particles, impact star, speed lines
  const PN = 320, pPos = new Float32Array(PN * 3).fill(-9999), pCol = new Float32Array(PN * 3), pVel = new Float32Array(PN * 3), pLife = new Float32Array(PN);
  let pNext = 0;
  const pGeo = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(pPos, 3)).setAttribute('color', new THREE.BufferAttribute(pCol, 3));
  const pMat = new THREE.PointsMaterial({ size: 0.3, map: dot, vertexColors: true, transparent: true, alphaTest: 0.5 });
  // Cap the on-screen size, or a spark passing the camera fills half a phone.
  pMat.onBeforeCompile = (s) => { s.vertexShader = s.vertexShader.replace('#include <logdepthbuf_vertex>', 'gl_PointSize = min(gl_PointSize, scale * 0.045);\n#include <logdepthbuf_vertex>'); };
  const points = new THREE.Points(pGeo, pMat);
  points.frustumCulled = false;
  scene.add(points);
  function puff(x: number, y: number, z: number, vx: number, vy: number, vz: number, hex: number, life: number) {
    const i = pNext++ % PN;
    pPos.set([x, y, z], i * 3); pVel.set([vx, vy, vz], i * 3); col.setHex(hex).toArray(pCol, i * 3); pLife[i] = life;
  }
  /** n particles thrown from a bike, carried along at its speed so they stay in frame. */
  function burst(b: Bike, n: number, hex: number, spread = 7, y = 1.1, carry = 0.9) {
    toWorld(b.s, b.x, W);
    const fx = Math.sin(W.h) * b.v * carry, fz = -Math.cos(W.h) * b.v * carry;
    for (let i = 0; i < n; i++) puff(W.x, b.y + y, W.z, fx + (Math.random() - 0.5) * spread * 2, Math.random() * spread, fz + (Math.random() - 0.5) * spread * 2, hex, 0.35 + Math.random() * 0.4);
  }
  const starShape = new THREE.Shape();
  for (let i = 0; i < 18; i++) { const a = (i / 18) * Math.PI * 2, r = i % 2 ? 0.45 : 1; starShape[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); }
  const star = new THREE.Group(), starGeo = new THREE.ShapeGeometry(starShape);
  star.add(new THREE.Mesh(starGeo, new THREE.MeshBasicMaterial({ color: CREAM, ...far })), new THREE.Mesh(starGeo, new THREE.MeshBasicMaterial({ color: RED, ...far })));
  star.children[1].scale.setScalar(0.62); star.children[1].rotation.z = 0.17;
  star.children.forEach((c, i) => (c.renderOrder = 10 + i));
  star.visible = false;
  scene.add(star);
  let starT = 0, starSize = 1;
  const starVel = new THREE.Vector3();
  const LN = 80, lPos = new Float32Array(LN * 6), lSeed = Array.from({ length: LN }, () => [Math.random() * 6.28, 3 + Math.random() * 6, -8 - Math.random() * 50]);
  const lines = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(lPos, 3)), new THREE.LineBasicMaterial({ color: CREAM, transparent: true, opacity: 0, fog: false }));
  lines.frustumCulled = false;
  camera.add(lines);

  let trauma = 0, fov = 64, camY = 0, punch = 0, time = 0;
  const view = {
    calm: false, renderer,
    resize() {
      renderer.setSize(innerWidth, innerHeight, false);
      camera.aspect = innerWidth / innerHeight;
    },
    /** Fewer pixels for a machine that cannot keep up. Returns false at the floor. */
    soften() {
      const r = renderer.getPixelRatio();
      if (r <= 1) return false; // below one pixel per pixel it only looks broken
      renderer.setPixelRatio(Math.max(1, r * 0.8)); view.resize();
      return true;
    },
    /** camera kick 0..1 */
    kick(n: number) { trauma = Math.min(1, trauma + n); },
    punch(n: number) { punch = n; },
    burst,
    impact(b: Bike, big: boolean) {
            toWorld(b.s, b.x, W);
      star.position.set(W.x, b.y + 1.9, W.z);
      starVel.set(Math.sin(W.h) * b.v, 0, -Math.cos(W.h) * b.v);
      star.visible = !view.calm; starT = big ? 0.22 : 0.13; starSize = big ? 1.7 : 1;
      star.rotation.z = Math.random() * 6;
      for (const hex of [MUSTARD, CREAM, RED]) burst(b, big ? 12 : 5, hex, 9, 1.4);
    },
    reset() { pPos.fill(-9999); pLife.fill(0); star.visible = false; trauma = 0; camY = 0; },
    /** screen position of a racer's head; i === bikes.length is the ghost */
    label(i: number, o: { x: number; y: number; on: boolean }) {
      const root = i < bikes.length ? bikes[i].root : ghost.root;
      v3.copy(root.position); v3.y += 2.6;
      const d = v3.distanceTo(camera.position);
      v3.project(camera);
      o.on = root.visible && v3.z < 1 && d < 30 && d > 4 && Math.abs(v3.x) < 1;
      o.x = (v3.x * 0.5 + 0.5) * innerWidth; o.y = (-v3.y * 0.5 + 0.5) * innerHeight;
    },
    frame(r: Race, dt: number, mode: 'chase' | 'show') {
      const p = r.player;
      time += dt;
      r.bikes.forEach((b, i) => {
        bikes[i].update(b, dt, time);
        if (Math.abs(b.s - p.s) > 450) bikes[i].root.visible = false; // smaller than a pixel or two
        if (i > 0 && mode === 'chase' && b.s < p.s - 2.5 && b.s > p.s - 12 && Math.abs(b.x - p.x) < 2.2) bikes[i].root.visible = false; // a rival sitting on the camera would block the view
        // trail effects: dirt off the road, sparks from a sliding bike, boost flame
        if (b.crashT > 0 && b.v > 6 && Math.random() < 0.6) burst(b, 1, MUSTARD, 3, 0.2);
        else if (Math.abs(b.x) > ROAD_HALF && b.v > 12 && b.crashT <= 0 && Math.random() < 0.7) { zoneW(b.s); burst(b, 1, TINT[zi][0][1], 2.5, 0.2, 0.5); }
        else if (b.boosting && Math.random() < 0.8) burst(b, 1, Math.random() < 0.5 ? MUSTARD : RED, 1.5, 0.6, 0.75);
      });
      ghost.root.visible = !!r.ghost && r.ghostS < TOTAL - 20;
      if (r.ghost) {
        const ds = r.ghostS - (ghostBike.s || r.ghostS), dx = r.ghostX - (ghostBike.x ?? r.ghostX);
        Object.assign(ghostBike, { s: r.ghostS, x: r.ghostX, y: heightAt(r.ghostS), v: dt > 0 ? ds / dt : 0, vx: dt > 0 ? dx / dt : 0, vy: 0, airT: 0, lean: clamp(dt > 0 ? (dx / dt) * 0.04 : 0, -0.5, 0.5), safeT: 0, crashT: 0, stunT: 0, atk: null, weapon: 0, boosting: false });
        ghost.update(ghostBike, dt, time);
      }
      // traffic and blob shadows
      const counts = [0, 0, 0, 0];
      let sh = 0;
      const shadow = (s: number, x: number, h: number, w: number, l: number) => {
        toWorld(s, x, W2);
        shadows.setMatrixAt(sh++, m4.compose(v3.set(W2.x, W2.y + 0.05, W2.z), quat.setFromEuler(eul.set(Math.atan(slopeAt(s)), -h, 0, 'YXZ')), sc3.set(w, 1, l)));
      };
      for (const c of r.cars) {
        if (c.s < 3 || c.s > TOTAL - 5 || Math.abs(c.s - p.s) > 950) continue;
        toWorld(c.s, c.x, W);
        const m = carMeshes[c.kind], h = W.h + (c.v < 0 ? Math.PI : 0);
        m.setMatrixAt(counts[c.kind]++, m4.compose(v3.set(W.x, W.y, W.z), quat.setFromEuler(eul.set(Math.atan(slopeAt(c.s)) * (c.v < 0 ? -1 : 1), -h, 0, 'YXZ')), sc3.set(1, 1, 1)));
        shadow(c.s, c.x, W.h, c.kind === 3 ? 1.5 : 1.25, c.kind === 3 ? 4.2 : 2.6);
      }
      carMeshes.forEach((m, i) => { m.count = counts[i]; m.instanceMatrix.needsUpdate = true; });
      for (const b of r.bikes) shadow(b.s, b.x, W.h, 0.55, 1.35);
      shadows.count = sh; shadows.instanceMatrix.needsUpdate = true;
      r.pickups.forEach((pk, i) => {
        const m = pickups[i];
        m.visible = !pk.taken;
        toWorld(pk.s, pk.x, W);
        m.position.set(W.x, W.y + 1.5 + Math.sin(time * 4 + i) * 0.2, W.z);
        m.rotation.y = time * 3;
      });

      // camera
      const sp = clamp(p.v / VMAX, 0, 1.3), calm = view.calm;
      if (mode === 'chase') {
        const back = 6.6 - sp * 0.7;
        toWorld(p.s - back, p.x * 0.82, W);
        const ty = Math.max(heightAt(p.s - back), p.y - 0.6) + 2.45;
        camY = camY === 0 ? ty : camY + (ty - camY) * Math.min(1, 9 * dt);
        camera.position.set(W.x, camY, W.z);
        toWorld(p.s + 16, p.x * 0.55, W2);
        v3.set(W2.x, (W2.y + p.y) / 2 + 1.3, W2.z);
      } else { // slow orbit for the title and the results
        const a = time * 0.25;
        toWorld(p.s + 6 + Math.cos(a) * 5, p.x + Math.sin(a) * 5.5, W);
        camera.position.set(W.x, W.y + 1.6, W.z);
        toWorld(p.s, p.x, W2);
        v3.set(W2.x, p.y + 1.1, W2.z);
        camY = 0;
      }
      trauma = Math.max(0, trauma - dt * 2.2);
      if (!calm) {
        const sh2 = trauma * trauma * 0.9 + (p.boosting ? 0.035 : 0) + (sp > 0.9 ? 0.012 : 0);
        camera.position.x += (Math.random() - 0.5) * sh2; camera.position.y += (Math.random() - 0.5) * sh2;
      }
      camera.lookAt(v3);
      if (!calm && mode === 'chase') camera.rotateZ(-p.lean * 0.22 + (Math.random() - 0.5) * trauma * trauma * 0.08);
      punch = Math.max(0, punch - dt * 5);
      const wide = camera.aspect < 1 ? (2 * Math.atan(Math.tan(0.44) / camera.aspect) * 180) / Math.PI : 0; // keep the road in frame on a tall phone
      const want = Math.max(calm || mode === 'show' ? 62 : 60 + sp * sp * 22 + (p.boosting ? 9 : 0) + punch * 5, wide);
      fov += (want - fov) * Math.min(1, 5 * dt);
      camera.fov = fov;
      camera.updateProjectionMatrix();

      // environment for the zone the camera is in
      zoneW(p.s);
      const A = ENV[zi], B = ENV[zj];
      skyU.top.value.lerpColors(A.top, B.top, zt); skyU.hor.value.lerpColors(A.hor, B.hor, zt);
      const fog = scene.fog as THREE.Fog;
      fog.color.lerpColors(A.fog, B.fog, zt); fog.near = lerp(A.fogN, B.fogN, zt); fog.far = lerp(A.fogF, B.fogF, zt);
      (sun.material as THREE.MeshBasicMaterial).color.lerpColors(A.sun, B.sun, zt);
      (ridge.material as THREE.MeshBasicMaterial).color.lerpColors(A.sil, B.sil, zt);
      sunLight.color.lerpColors(A.light, B.light, zt); sunLight.intensity = lerp(A.li, B.li, zt);
      hemi.color.copy(sunLight.color); hemi.intensity = lerp(A.hemi, B.hemi, zt);
      cull(p.s - (mode === 'chase' ? 40 : fog.far), p.s + fog.far + 40);
      sky.position.copy(camera.position);
      ridge.position.set(camera.position.x, camera.position.y - 30, camera.position.z);
      sun.position.copy(camera.position).add(v3.set(0.3, lerp(A.sunY, B.sunY, zt), -0.95).normalize().multiplyScalar(1000));
      sun.lookAt(camera.position);

      // particles
      for (let i = 0; i < PN; i++) {
        if (pLife[i] <= 0) continue;
        const j = i * 3;
        if ((pLife[i] -= dt) <= 0) { pPos[j + 1] = -9999; continue; }
        pVel[j + 1] -= 14 * dt;
        pPos[j] += pVel[j] * dt; pPos[j + 1] += pVel[j + 1] * dt; pPos[j + 2] += pVel[j + 2] * dt;
      }
      pGeo.attributes.position.needsUpdate = true; pGeo.attributes.color.needsUpdate = true;
      if (star.visible) {
        starT -= dt;
        star.position.addScaledVector(starVel, dt);
        star.quaternion.copy(camera.quaternion);
        star.scale.setScalar(starSize * (1.2 - Math.max(starT, 0) * 2));
        if (starT <= 0) star.visible = false;
      }
      const lm = lines.material as THREE.LineBasicMaterial;
      lm.opacity = calm || mode === 'show' ? 0 : clamp((p.v - 48) / 30, 0, 0.75);
      lines.visible = lm.opacity > 0.01;
      if (lines.visible) {
        for (let i = 0; i < LN; i++) {
          const sd = lSeed[i];
          sd[2] += p.v * dt * 1.3;
          if (sd[2] > -8) sd[2] -= 50;
          const x = Math.cos(sd[0]) * sd[1], y = Math.sin(sd[0]) * sd[1] * 0.7;
          lPos.set([x, y, sd[2], x, y, sd[2] - 1 - p.v * 0.05], i * 6);
        }
        lines.geometry.attributes.position.needsUpdate = true;
      }
      renderer.render(scene, camera);
    },
  };
  view.resize();
  renderer.compile(scene, camera); // build every shader now, not when a new zone first comes into view
  return view;
}
export type View = ReturnType<typeof createView>;
