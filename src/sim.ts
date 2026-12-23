// Race rules and physics for Kick Lane. No DOM and no three.js in here: this file runs under node for check.ts.
// Everything is in road space: s = metres along the road, x = metres right of the centre line.

export const STEP = 3, START = 150, FINISH = 5550, TOTAL = 6250, RACE = FINISH - START;
export const ROAD_HALF = 7, LANES = [-5.25, -1.75, 1.75, 5.25]; // x < 0 is the oncoming side
export const VMAX = 66, VBOOST = 84, GATES = 30, CRASH_T = 2.1, ATK_T = 0.34;
export const ZONES = [
  { name: 'SALTWATER MILE', from: 0 },
  { name: 'THE PINES', from: 1500 },
  { name: 'RED GULCH', from: 2850 },
  { name: 'LANTERN CITY', from: 4200 },
];
const G = 18, CENT = 1.2;
const PACE = 0.02, CHARGE = 0.02; // what each heat adds to rival speed and boost, tuned by simulated races

export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- track: [length m, curvature 1/km (+ = right), slope %] ----
const SEGS = [
  [300, 0, 0], [250, 3, 0], [200, 0, 1], [300, -4, 0], [150, 0, -1], [300, 5, 0.5],
  [200, -6, 4], [150, 0, -5], [250, 6, 5], [150, -3, -6], [200, -7, 4], [200, 5, -4], [200, 0, 5],
  [300, 3, -5], [200, -5, 0], [150, 0, 6], [100, 0, -7], [250, 6, -1], [200, -6, 2], [150, 0, -3],
  [300, 0, 0], [200, 7, 0], [250, 0, 0], [200, -7, 0], [400, 0, 0], [700, 0, 0],
];
const N = Math.floor(TOTAL / STEP) + 2;
function blur(a: Float32Array, r: number) {
  const o = a.slice();
  for (let i = 0; i < a.length; i++) {
    let t = 0;
    for (let j = -r; j <= r; j++) t += o[clamp(i + j, 0, a.length - 1)];
    a[i] = t / (2 * r + 1);
  }
}
export const track = (() => {
  const k = new Float32Array(N), sl = new Float32Array(N), y = new Float32Array(N);
  const px = new Float32Array(N), pz = new Float32Array(N), hd = new Float32Array(N);
  let i = 0;
  for (const [len, c, g] of SEGS) for (let n = Math.round(len / STEP); n > 0 && i < N; n--, i++) { k[i] = c / 1000; sl[i] = g / 100; }
  blur(k, 9); blur(k, 9); blur(sl, 5); blur(sl, 4);
  for (i = 1; i < N; i++) {
    hd[i] = hd[i - 1] + k[i - 1] * STEP;
    px[i] = px[i - 1] + Math.sin(hd[i - 1]) * STEP;
    pz[i] = pz[i - 1] - Math.cos(hd[i - 1]) * STEP;
    y[i] = y[i - 1] + sl[i - 1] * STEP;
  }
  return { k, sl, y, px, pz, hd, n: N };
})();
function at(a: Float32Array, s: number) {
  const f = clamp(s / STEP, 0, N - 1.001), i = Math.floor(f);
  return a[i] + (a[i + 1] - a[i]) * (f - i);
}
export const curveAt = (s: number) => at(track.k, s);
export const heightAt = (s: number) => at(track.y, s);
export const slopeAt = (s: number) => at(track.sl, s);
/** Road space to world space. Forward is (sin h, 0, -cos h), right is (cos h, 0, sin h). */
export function toWorld(s: number, x: number, o: { x: number; y: number; z: number; h: number }) {
  const h = at(track.hd, s);
  o.h = h; o.y = at(track.y, s);
  o.x = at(track.px, s) + Math.cos(h) * x;
  o.z = at(track.pz, s) + Math.sin(h) * x;
  return o;
}
export function zoneAt(s: number) {
  let z = 0;
  for (let i = 1; i < ZONES.length; i++) if (s >= ZONES[i].from) z = i;
  return z;
}

// ---- riders ----
export interface RiderDef { name: string; style: 'clean' | 'weaver' | 'brawler' | 'kicker' | 'blocker' | 'steady' | 'tank'; skill: number; aggro: number; stam: number; wrong: number; bike: number; jacket: number; helmet: number; scale: number }
// Fastest first: that is also the grid order. "wrong" is how much a rider dislikes the oncoming lanes.
export const RIDERS: RiderDef[] = [
  { name: 'Sister Rue', style: 'clean', skill: 0.985, aggro: 0.3, stam: 60, wrong: 1.5, bike: 0xf4e9d0, jacket: 0x7fb7c9, helmet: 0xf4e9d0, scale: 1 },
  { name: 'Pico', style: 'weaver', skill: 0.975, aggro: 0.5, stam: 55, wrong: -0.4, bike: 0xff8a6b, jacket: 0x2b2d42, helmet: 0xff8a6b, scale: 0.95 },
  { name: 'Vex Marlow', style: 'brawler', skill: 0.965, aggro: 2.4, stam: 85, wrong: 1, bike: 0xf0b23a, jacket: 0x1a1b2e, helmet: 0xf0b23a, scale: 1.05 },
  { name: 'Lady Brine', style: 'kicker', skill: 0.96, aggro: 1.8, stam: 70, wrong: 1, bike: 0x2c4a8f, jacket: 0xf4e9d0, helmet: 0x2c4a8f, scale: 1 },
  { name: 'Dutch', style: 'blocker', skill: 0.955, aggro: 1, stam: 80, wrong: 1.2, bike: 0x1f8a84, jacket: 0xf0b23a, helmet: 0x1f8a84, scale: 1.05 },
  { name: 'Old Tack', style: 'steady', skill: 0.945, aggro: 0.7, stam: 75, wrong: 2, bike: 0x6b7a5a, jacket: 0x8a5a3c, helmet: 0xc9c4b8, scale: 1 },
  { name: 'Ox', style: 'tank', skill: 0.93, aggro: 1.5, stam: 120, wrong: 1.5, bike: 0x4a2f2a, jacket: 0x7a2f22, helmet: 0x1a1b2e, scale: 1.2 },
];

export interface Input { steer: number; throttle: number; brake: number; boost: boolean; strike: number } // strike: -1 left, 1 right, 2 nearest
export interface Attack { side: number; kind: 'punch' | 'kick' | 'swing'; t: number; done: boolean }
export interface Brain { def: RiderDef; tx: number; thinkT: number; blocked: boolean; grudge: Bike | null; grudgeT: number; inp: Input }
export interface Bike {
  id: number; name: string; ai: Brain | null; pace: number;
  s: number; x: number; y: number; vy: number; v: number; vx: number; lean: number; airT: number;
  stam: number; maxStam: number; boost: number; boosting: boolean;
  crashT: number; safeT: number; stunT: number;
  atk: Attack | null; atkCd: number; weapon: number;
  kos: number; crashes: number; finishT: number; hitBy: Bike | null; hitByT: number;
}
export interface Car { s: number; x: number; v: number; kind: number; pd: number } // kind 3 is a truck
export interface Pickup { s: number; x: number; taken: boolean }
export interface Ghost { name: string; timeCs: number; ko: number; gates: number[][] | null } // gates: [seconds, x] per gate
export type Ev =
  | { type: 'count'; n: number } | { type: 'go' } | { type: 'finish' }
  | { type: 'hit'; a: Bike; b: Bike; kind: Attack['kind']; ko: boolean } | { type: 'whiff'; a: Bike }
  | { type: 'crash'; b: Bike; cause: 'ko' | 'traffic' | 'offroad'; by: Bike | null }
  | { type: 'near'; oncoming: boolean } | { type: 'pickup'; b: Bike } | { type: 'land'; b: Bike; air: number };
export interface Race {
  heat: number; t: number; phase: 'grid' | 'racing' | 'finished'; rand: () => number;
  bikes: Bike[]; player: Bike; cars: Car[]; pickups: Pickup[]; events: Ev[];
  ghost: Ghost | null; ghostS: number; ghostX: number; rec: number[][];
}

const newInput = (): Input => ({ steer: 0, throttle: 0, brake: 0, boost: false, strike: 0 });
export const newBrain = (def: RiderDef): Brain => ({ def, tx: 1.75, thinkT: 0, blocked: false, grudge: null, grudgeT: 0, inp: newInput() });

export const HEATS = 5;
/** heat 1..5: how fast, how angry and how boosted the pack is, and how thick the traffic is. */
export function createRace(seed: number, name: string, ghost: Ghost | null = null, heat = 1): Race {
  const rand = rng(seed);
  const mk = (id: number, nm: string, def: RiderDef | null, s: number, x: number): Bike => ({
    id, name: nm, ai: def && newBrain(def), pace: 1, s, x, y: heightAt(s), vy: 0, v: 0, vx: 0, lean: 0, airT: 0,
    stam: def ? def.stam : 100, maxStam: def ? def.stam : 100, boost: def ? 0 : 0.4, boosting: false,
    crashT: 0, safeT: 0, stunT: 0, atk: null, atkCd: 0, weapon: 0, kos: 0, crashes: 0, finishT: -1, hitBy: null, hitByT: 0,
  });
  const bikes = [mk(0, name, null, START - 5, 1.75)]; // the player starts last and fights through the pack
  RIDERS.forEach((d, i) => bikes.push(mk(i + 1, d.name, d, START + 80 - i * 12, [5.25, -1.75, 1.75, -5.25][i % 4])));
  const cars: Car[] = [];
  for (let s = START + 260; s < TOTAL - 30; s += (70 + rand() * 90) / (1 + 0.1 * heat)) {
    const inner = rand() < 0.5;
    cars.push({ s, x: inner ? 1.75 : 5.25, v: inner ? 31 : 25, kind: (rand() * 4) | 0, pd: 1 });
  }
  // Oncoming cars start far beyond the finish because they drive toward the start for the whole race.
  for (let s = START + 330; s < FINISH + 2700; s += (90 + rand() * 120) / (1 + 0.1 * heat)) {
    const inner = rand() < 0.5;
    cars.push({ s, x: inner ? -1.75 : -5.25, v: inner ? -30 : -25, kind: (rand() * 4) | 0, pd: 1 });
  }
  const pickups = [700, 2100, 3500, 4700].map((d) => ({ s: START + d, x: LANES[(rand() * 4) | 0], taken: false }));
  return { heat, t: -3, phase: 'grid', rand, bikes, player: bikes[0], cars, pickups, events: [], ghost, ghostS: START - 5, ghostX: -1.75, rec: [] };
}

// ponytail: a ghost is 30 time-and-lane gates, replayed in a straight line between them; it cannot be hit and shows no crashes. Record inputs instead if replays need to look exact.
export function ghostAt(g: Ghost, t: number, o: { ghostS: number; ghostX: number }) {
  const total = g.timeCs / 100;
  if (t >= total) { o.ghostS = FINISH + (t - total) * 20; return; }
  if (!g.gates) { o.ghostS = START + (RACE * Math.max(t, 0)) / total; o.ghostX = -1.75; return; }
  let pt = 0, px = 1.75;
  for (let i = 0; i < GATES; i++) {
    const [gt, gx] = g.gates[i];
    if (t < gt) { const f = clamp((t - pt) / (gt - pt), 0, 1); o.ghostS = START + (RACE * (i + f)) / GATES; o.ghostX = lerp(px, gx, f); return; }
    pt = gt; px = gx;
  }
}

function findTarget(r: Race, b: Bike, side: number, reach: number): Bike | null {
  let best: Bike | null = null, bd = reach;
  for (const o of r.bikes) {
    if (o === b || o.crashT > 0 || Math.abs(o.s - b.s) > 3.2) continue;
    const d = (o.x - b.x) * side;
    if (d > 0.15 && d < bd) { bd = d; best = o; }
  }
  return best;
}

function crash(r: Race, b: Bike, cause: 'ko' | 'traffic' | 'offroad') {
  if (b.crashT > 0) return;
  const by = b.hitByT > 0 ? b.hitBy : null; // shoved into traffic or off the road still counts for the shover
  if (by) by.kos++;
  b.crashT = CRASH_T; b.atk = null; b.weapon = 0; b.boosting = false; b.crashes++; b.hitByT = 0;
  r.events.push({ type: 'crash', b, cause, by });
}

function startAttack(r: Race, b: Bike, side: number) {
  if (side === 2) { // touch "hit" button: whichever side has the closer rival
    const l = findTarget(r, b, -1, 3.6), rt = findTarget(r, b, 1, 3.6);
    side = l && (!rt || b.x - l.x < rt.x - b.x) ? -1 : 1;
  }
  const tgt = findTarget(r, b, side, 3.6);
  const close = !!tgt && (tgt.x - b.x) * side < 1.9 && b.ai?.def.style !== 'kicker';
  b.atk = { side, kind: b.weapon > 0 ? 'swing' : close ? 'punch' : 'kick', t: 0, done: false };
  b.atkCd = 0.44;
}

const HIT = { punch: [2.1, 30, 5], kick: [3.6, 16, 12], swing: [3, 60, 8] }; // reach m, damage, sideways shove m/s
function resolveHit(r: Race, a: Bike) {
  const atk = a.atk!, [reach, dmg, shove] = HIT[atk.kind];
  const b = findTarget(r, a, atk.side, reach);
  if (atk.kind === 'swing') a.weapon--;
  if (!b || b.safeT > 0) { r.events.push({ type: 'whiff', a }); return; }
  b.stam -= dmg * (a.ai?.def.style === 'tank' ? 1.4 : 1);
  b.vx += atk.side * shove; b.v *= 0.97; b.stunT = 0.3; b.hitBy = a; b.hitByT = 2;
  if (b.ai) { b.ai.grudge = a; b.ai.grudgeT = 4; }
  a.boost = Math.min(1, a.boost + 0.07);
  const ko = b.stam <= 0;
  r.events.push({ type: 'hit', a, b, kind: atk.kind, ko });
  if (ko) crash(r, b, 'ko');
}

function pickX(r: Race, b: Bike): number {
  const ai = b.ai!, p = r.player, d = ai.def, gap = b.s - p.s;
  const cands = LANES.slice();
  // fighters pull alongside the player instead of holding a lane
  if (b !== p && d.aggro > 1.2 && Math.abs(gap) < 14 && p.crashT <= 0) cands.push(clamp(p.x + (b.x > p.x ? 1.5 : -1.5), -6, 6));
  let best = b.x, bestC = 1e9;
  cands.forEach((lx, ci) => {
    let c = Math.abs(lx - b.x) * 0.12 + (lx < 0 ? d.wrong : 0) - (ci === 4 ? 2.5 : 0);
    if (d.style === 'blocker' && gap > 0 && gap < 35) c += Math.abs(lx - p.x) * 0.6;
    for (const car of r.cars) {
      const rel = car.s - b.s;
      const closing = Math.max(0, b.v - car.v);
      if (rel > -5 && rel < closing * 1.6 + 7 && Math.abs(car.x - lx) < 2.3) c += 12;
      else if (rel > -5 && rel < closing * 0.7 + 7 && (car.x - b.x) * (car.x - lx) < 0) c += 6; // would have to cut across it
    }
    if (c < bestC) { bestC = c; best = lx; }
  });
  ai.blocked = bestC >= 12;
  return best;
}

function think(r: Race, b: Bike, dt: number): Input {
  const ai = b.ai!, d = ai.def, p = r.player, inp = ai.inp, gap = b.s - p.s;
  if ((ai.thinkT -= dt) <= 0) { ai.thinkT = 0.15 + r.rand() * 0.1; ai.tx = pickX(r, b); }
  ai.grudgeT -= dt;
  inp.steer = clamp((ai.tx - b.x) * 0.55 - b.vx * 0.1, -1, 1);
  inp.throttle = 1; inp.brake = ai.blocked && b.v > 28 ? 0.8 : 0; inp.strike = 0;
  inp.boost = !ai.blocked && Math.abs(curveAt(b.s)) < 0.0045 && b.boost > (b.boosting ? 0 : 0.5);
  // Rubber band: the pack stays within reach of the player whichever way the race is going.
  const skill = b === p ? 1 : d.skill + PACE * r.heat;
  b.pace = skill * (gap > 70 ? lerp(1, 0.92 + 0.012 * r.heat, clamp((gap - 70) / 200, 0, 1)) : gap < -40 ? lerp(1, 1.1, clamp((-gap - 40) / 200, 0, 1)) : 1);
  if (b !== p && d.aggro > 1.2 && Math.abs(gap) < 12 && p.v > 30 && p.crashT <= 0) b.pace = clamp(p.v / VMAX + (gap < 0 ? 0.06 : -0.04), Math.min(skill, 0.6 + 0.07 * r.heat), 1.1 + 0.02 * r.heat);
  if (b.atkCd <= 0 && r.phase !== 'grid') for (const side of [-1, 1]) {
    const tgt = findTarget(r, b, side, 3.4);
    if (!tgt || tgt.safeT > 0) continue;
    const rate = d.aggro * (1 + 0.25 * r.heat) * (tgt === p ? 1 : 0.2) * (ai.grudgeT > 0 && ai.grudge === tgt ? 2.5 : 1);
    if (r.rand() < rate * dt) inp.strike = side;
  }
  return inp;
}

function drive(r: Race, b: Bike, c: Input, dt: number) {
  b.safeT -= dt; b.stunT -= dt; b.atkCd -= dt; b.hitByT -= dt;
  const k = curveAt(b.s), gy0 = heightAt(b.s);
  if (b.crashT > 0) {
    b.crashT -= dt;
    b.v = Math.max(0, b.v - 38 * dt); b.vx *= Math.exp(-3 * dt); b.lean *= Math.exp(-6 * dt);
    b.x += b.vx * dt + (clamp(b.x, -ROAD_HALF + 1.5, ROAD_HALF - 1.5) - b.x) * 2 * dt; // slide back toward the road for the remount
    if (b.crashT <= 0) { b.stam = b.maxStam; b.safeT = 1.6; b.v = Math.max(b.v, 16); b.vx = 0; }
  } else {
    const off = Math.abs(b.x) > ROAD_HALF, air = b.y - gy0 > 0.2;
    if (c.strike && b.atkCd <= 0) startAttack(r, b, c.strike);
    if (b.atk) {
      b.atk.t += dt;
      if (!b.atk.done && b.atk.t >= 0.09) { b.atk.done = true; resolveHit(r, b); }
      if (b.atk && b.atk.t >= ATK_T) b.atk = null;
    }
    b.boosting = c.boost && !off && b.boost > (b.boosting ? 0 : 0.05);
    if (b.boosting) b.boost = Math.max(0, b.boost - dt / 3);
    else if (b !== r.player) b.boost = Math.min(1, b.boost + CHARGE * r.heat * dt); // rivals earn theirs just by racing
    else if (b.x < 0 && !off && b.v > 30) b.boost = Math.min(1, b.boost + 0.07 * dt); // riding into oncoming traffic charges boost
    const vmax = (off ? 26 : b.boosting ? VBOOST : VMAX) * b.pace;
    let a = (b.stunT > 0 ? 0.3 : c.throttle) * (b.boosting ? 30 : 16) * clamp((vmax - b.v) / 12, 0, 1) - c.brake * 42 - 2.5 - G * slopeAt(b.s) * 0.5;
    if (b.v > vmax) a -= (b.v - vmax) * 1.5 + (off ? 14 : 0);
    b.v = Math.max(0, b.v + a * dt);
    const want = c.steer * 14 * clamp(b.v / 25, 0.15, 1) * (b.stunT > 0 ? 0.4 : 1);
    b.vx += (want - b.vx) * Math.min(1, (air ? 0.5 : b.boosting ? 4.5 : 8) * dt); // boost trades grip for speed
    if (b === r.player && !air) b.vx -= k * b.v * b.v * CENT * dt; // ponytail: rivals skip centrifugal push; give them the same model if they ever look too tidy
    b.x += b.vx * dt;
    b.lean += (clamp(c.steer * 0.42 + k * b.v * 1.1, -0.75, 0.75) - b.lean) * Math.min(1, 8 * dt);
    b.stam = Math.min(b.maxStam, b.stam + (b.ai ? 3 : 5) * dt);
    if (Math.abs(b.x) > ROAD_HALF + 5) crash(r, b, 'offroad');
  }
  b.s += b.v * dt;
  // vertical: follow the ground, or fly when the road drops away faster than gravity
  const gy = heightAt(b.s), yb = b.y + b.vy * dt - 0.5 * G * dt * dt;
  if (yb > gy + 0.02) {
    b.y = yb; b.vy -= G * dt;
    if (yb > gy + 0.2) b.airT += dt;
  } else {
    if (b.airT > 0.3) { r.events.push({ type: 'land', b, air: b.airT }); if (b === r.player) b.boost = Math.min(1, b.boost + 0.12); }
    b.airT = 0; b.vy = slopeAt(b.s) * b.v; b.y = gy;
  }
}

const IDLE = newInput();
export function step(r: Race, inp: Input, dt: number) {
  const before = r.t;
  r.t += dt;
  if (before < 0) {
    if (r.t >= 0) { r.phase = 'racing'; r.events.push({ type: 'go' }); }
    else if (Math.ceil(-r.t) < Math.ceil(-before)) r.events.push({ type: 'count', n: Math.ceil(-r.t) });
    return;
  }
  const p = r.player;
  for (const c of r.cars) {
    // traffic brakes for a fallen, remounting or slower rider in its lane instead of driving through them
    const dir = Math.sign(c.v);
    let held = false;
    for (const b of r.bikes) {
      const gap = (b.s - c.s) * dir;
      if (Math.abs(b.x - c.x) < 1.7 && gap > 0 && gap < 9 && (b.crashT > 0 || (b.safeT > 0 && b.safeT < 100) || (dir > 0 && b.v < c.v))) held = true;
    }
    if (!held) c.s += c.v * dt;
  }
  for (const b of r.bikes) {
    let c = b.ai ? think(r, b, dt) : inp;
    if (b.finishT >= 0) { // roll out after the flag
      c = IDLE; IDLE.brake = b.v > 24 ? 0.5 : 0; IDLE.throttle = b.v < 20 ? 1 : 0; IDLE.steer = clamp((1.75 - b.x) * 0.3 - b.vx * 0.1, -1, 1);
    }
    const s0 = b.s;
    drive(r, b, c, dt);
    if (b.finishT < 0 && b.s >= FINISH) {
      b.finishT = r.t - (b.s - FINISH) / Math.max(b.v, 1); b.safeT = 1e9;
      if (b === p) { r.phase = 'finished'; r.events.push({ type: 'finish' }); }
    }
    if (b === p) { // record the ghost: time and lane at evenly spaced gates
      const gate = START + ((r.rec.length + 1) * RACE) / GATES;
      if (r.rec.length < GATES && s0 < gate && b.s >= gate) r.rec.push([r.t, b.x]);
    }
    if (b.crashT > 0 || b.safeT > 0) continue;
    for (const c2 of r.cars) {
      if (c2.s < b.s && c2.v > b.v) continue; // a rider is never rear-ended: cars brake (see the traffic loop)
      if (Math.abs(c2.s - b.s) < (c2.kind === 3 ? 4.4 : 2.9) && Math.abs(c2.x - b.x) < (c2.kind === 3 ? 1.45 : 1.2) && b.y - heightAt(b.s) < 1.3) { crash(r, b, 'traffic'); break; }
    }
    for (const pk of r.pickups) if (!pk.taken && b.weapon === 0 && Math.abs(pk.s - b.s) < 3 && Math.abs(pk.x - b.x) < 1.5) { pk.taken = true; b.weapon = 4; r.events.push({ type: 'pickup', b }); }
  }
  // riders shoulder each other apart
  for (let i = 0; i < r.bikes.length; i++) for (let j = i + 1; j < r.bikes.length; j++) {
    const a = r.bikes[i], b = r.bikes[j], dx = b.x - a.x;
    if (a.crashT > 0 || b.crashT > 0 || Math.abs(b.s - a.s) > 2 || Math.abs(dx) > 0.9) continue;
    const push = (dx >= 0 ? 1 : -1) * 14 * dt;
    a.vx -= push; b.vx += push;
  }
  // near misses: the player passing a car close enough to feel it
  for (const c of r.cars) {
    const d = c.s - p.s;
    if (c.pd > 0 && d <= 0 && Math.abs(c.x - p.x) < 2.7 && p.v > 35 && p.crashT <= 0 && r.phase === 'racing') {
      p.boost = Math.min(1, p.boost + (c.v < 0 ? 0.2 : 0.12));
      r.events.push({ type: 'near', oncoming: c.v < 0 });
    }
    c.pd = d;
  }
  if (r.ghost) ghostAt(r.ghost, r.t, r);
}

export interface Standing { name: string; time: number; kos: number; isPlayer: boolean; isGhost: boolean; done: boolean; s: number }
/** Finished racers by time, the rest by distance; unfinished times are estimates. */
export function standings(r: Race): Standing[] {
  const rows: Standing[] = r.bikes.map((b) => ({
    name: b.name, kos: b.kos, isPlayer: b === r.player, isGhost: false, done: b.finishT >= 0, s: b.s,
    time: b.finishT >= 0 ? b.finishT : r.t + (FINISH - b.s) / Math.max(b.v, 30),
  }));
  if (r.ghost) {
    const done = r.t >= r.ghost.timeCs / 100;
    rows.push({ name: r.ghost.name, kos: r.ghost.ko, isPlayer: false, isGhost: true, done, s: r.ghostS, time: r.ghost.timeCs / 100 });
  }
  rows.sort((a, b) => (a.done && b.done ? a.time - b.time : a.done !== b.done ? (a.done ? -1 : 1) : b.s - a.s));
  rows.forEach((row, i) => { if (i && !row.done) row.time = Math.max(row.time, rows[i - 1].time + 0.05); }); // keep estimates in finishing order
  return rows;
}
