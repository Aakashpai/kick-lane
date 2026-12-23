// Glue: input, HUD, screens, sharing. Rules live in sim.ts, drawing in render.ts.
import { createRace, step, standings, newBrain, HEATS, zoneAt, clamp, RIDERS, START, RACE, ZONES, type Race, type Input, type Ev, type Bike } from './sim.ts';
import { cleanName, encodeChallenge, decodeChallenge } from './share.ts';
import { createView, type View, CREAM, MUSTARD } from './render.ts';
import * as sfx from './audio.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
// localStorage can be blocked (private mode, embedded frames): the game just forgets.
const store = {
  get(k: string) { try { return localStorage.getItem('kicklane.' + k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem('kicklane.' + k, v); } catch { /* blocked */ } },
};
const fmt = (t: number) => Math.floor(t / 60) + ':' + (t % 60).toFixed(2).padStart(5, '0');
const ord = (n: number) => n + (['TH', 'ST', 'ND', 'RD'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] ?? 'TH');

let view: View;
try { view = createView($<HTMLCanvasElement>('c')); } catch (e) {
  $('title').hidden = true; $('nogl').hidden = false;
  throw e;
}
const motion = matchMedia('(prefers-reduced-motion: reduce)');
view.calm = motion.matches;
motion.addEventListener('change', () => (view.calm = motion.matches));

let mode: 'title' | 'race' | 'results' = 'title', paused = false, hitStop = 0, resultsIn = 0, lastZone = 0;
let challenge = decodeChallenge(location.hash), link = '';
let playerName = cleanName(store.get('name')) || 'Rider', muted = store.get('mute') === '1';
let best = Number(store.get('best'));
if (!(best > 30 && best < 3600)) best = 0;
// Win a race to unlock the next heat; the title button steps through the unlocked ones.
const heatOf = (v: unknown) => clamp(Math.floor(Number(v)) || 1, 1, HEATS);
let topHeat = heatOf(store.get('topHeat')), heat = Math.min(heatOf(store.get('heat')), topHeat);
function setHeat(h: number) {
  heat = h; store.set('heat', String(h));
  $('heat').textContent = 'HEAT ' + h + (topHeat > 1 ? ' · CHANGE' : ' · WIN TO UNLOCK ' + (h + 1));
  $<HTMLButtonElement>('heat').disabled = topHeat === 1;
}
let race: Race;
const input: Input = { steer: 0, throttle: 0, brake: 0, boost: false, strike: 0 }, idle: Input = { ...input };
const down = new Set<string>();
let touchMode = false;

// ---- screens ----
function attract() { // the title screen is a real race with a rival brain in the player's seat
  race = createRace((Math.random() * 1e9) | 0, playerName);
  race.player.ai = newBrain(RIDERS[2]);
  race.t = -0.01;
  view.reset();
}
function showTitle() {
  mode = 'title'; paused = false;
  $('title').hidden = false; $('hud').hidden = $('results').hidden = $('pause').hidden = $('touch').hidden = true;
  $('labels').replaceChildren();
  const dare = $('dare');
  dare.hidden = !challenge;
  if (challenge) dare.textContent = challenge.name + ' dares you: beat ' + fmt(challenge.timeCs / 100) + ' with ' + challenge.ko + ' knockout' + (challenge.ko === 1 ? '' : 's');
  $('title-best').hidden = !best;
  $('title-best').textContent = 'YOUR BEST ' + fmt(best);
  setHeat(heat);
  attract();
}
function startRace() {
  playerName = cleanName($<HTMLInputElement>('name').value) || 'Rider';
  store.set('name', playerName);
  sfx.initAudio(); sfx.setMuted(muted);
  race = createRace((Math.random() * 1e9) | 0, playerName, challenge, heat);
  view.reset();
  mode = 'race'; paused = false; hitStop = 0; lastZone = -1; resultsIn = 1.1;
  $('title').hidden = $('results').hidden = $('pause').hidden = true;
  $('hud').hidden = false; $('touch').hidden = !touchMode;
  $('best').textContent = challenge ? 'BEAT ' + challenge.name.toUpperCase() + ' ' + fmt(challenge.timeCs / 100) : best ? 'BEST ' + fmt(best) : '';
  $('best').hidden = !$('best').textContent;
  buildMarkers();
  count('3', 'HEAT ' + heat + ' · ' + (touchMode ? 'STEER, HIT, BOOST' : 'HOLD ↑ TO RIDE'));
  sfx.tone(440, 0.12);
  ($('name') as HTMLInputElement).blur();
}
function setPaused(p: boolean) {
  if (mode !== 'race' || race.phase === 'finished') return;
  paused = p;
  $('pause').hidden = !p;
}
function showResults() {
  mode = 'results';
  const p = race.player, t = p.finishT, st = standings(race), pos = st.findIndex((x) => x.isPlayer) + 1;
  const isBest = !best || t < best;
  if (isBest) { best = t; store.set('best', String(t)); }
  link = location.href.split('#')[0] + '#' + encodeChallenge(playerName, t, p.kos, race.rec);
  $('hud').hidden = $('touch').hidden = true; $('results').hidden = false;
  $('labels').replaceChildren();
  $('res-pos').textContent = ord(pos);
  $('res-time').textContent = fmt(t);
  let note = p.kos + ' knockout' + (p.kos === 1 ? '' : 's') + (isBest ? ' · NEW BEST' : ' · best ' + fmt(best));
  if (race.ghost) {
    const d = race.ghost.timeCs / 100 - t;
    note = (d > 0 ? 'You beat ' + race.ghost.name + ' by ' : race.ghost.name + ' beat you by ') + Math.abs(d).toFixed(2) + 's · ' + note;
  }
  const raced = race.heat, won = st.find((x) => !x.isGhost)!.isPlayer; // beating the pack counts, ghost or not
  if (won && raced === topHeat && topHeat < HEATS) {
    topHeat++; store.set('topHeat', String(topHeat)); setHeat(topHeat);
    note = 'HEAT ' + topHeat + ' UNLOCKED · ' + note;
  } else note = 'HEAT ' + raced + ' · ' + note;
  $('res-note').textContent = note;
  $('res-list').replaceChildren(...st.map((row, i) => {
    const li = document.createElement('li');
    li.className = row.isPlayer ? 'me' : row.isGhost ? 'gh' : '';
    for (const txt of [String(i + 1), row.name, row.kos ? row.kos + ' KO' : '', fmt(row.time)]) li.appendChild(document.createElement('span')).textContent = txt;
    return li;
  }));
  $<HTMLInputElement>('link').value = link;
  const text = 'I finished ' + ord(pos).toLowerCase() + ' in ' + fmt(t) + ' with ' + p.kos + ' knockout' + (p.kos === 1 ? '' : 's') + ' on Heat ' + raced + ' of Kick Lane. Race my ghost:';
  $<HTMLAnchorElement>('post').href = 'https://x.com/intent/post?text=' + encodeURIComponent(text) + '&url=' + encodeURIComponent(link);
  $('copy').textContent = 'COPY CHALLENGE LINK';
  cardData = { pos, t, kos: p.kos };
}

// ---- result card ----
let cardData = { pos: 1, t: 0, kos: 0 };
function saveCard() {
  const c = document.createElement('canvas'), g = c.getContext('2d')!, font = (px: number) => 'italic 900 ' + px + 'px Impact, "Arial Narrow Bold", "Roboto Condensed", "DejaVu Sans Condensed", sans-serif';
  c.width = 1200; c.height = 630;
  g.fillStyle = '#f4e9d0'; g.fillRect(0, 0, 1200, 630);
  g.fillStyle = '#f0b23a'; g.beginPath(); g.arc(940, 300, 250, 0, 7); g.fill();
  g.fillStyle = '#e2452f'; g.beginPath(); g.moveTo(0, 630); g.lineTo(0, 430); g.lineTo(1200, 250); g.lineTo(1200, 630); g.fill();
  g.fillStyle = '#1a1b2e'; g.beginPath(); g.moveTo(0, 630); g.lineTo(0, 520); g.lineTo(1200, 400); g.lineTo(1200, 630); g.fill();
  g.fillStyle = 'rgba(26,27,46,0.12)';
  for (let y = 0; y < 630; y += 9) for (let x = (y / 9) % 2 ? 4.5 : 0; x < 1200; x += 9) g.fillRect(x, y, 2.4, 2.4);
  g.save(); g.rotate(-0.06);
  g.font = font(150); g.fillStyle = '#e2452f'; g.fillText('KICK LANE', 44, 196); g.fillStyle = '#1a1b2e'; g.fillText('KICK LANE', 36, 188);
  g.font = font(44); g.fillText(playerName.toUpperCase() + ' FINISHED', 46, 262);
  g.font = font(190); g.fillStyle = '#f4e9d0'; g.strokeStyle = '#1a1b2e'; g.lineWidth = 14; g.lineJoin = 'round';
  g.strokeText(ord(cardData.pos), 30, 450); g.fillText(ord(cardData.pos), 30, 450);
  g.font = font(120); g.strokeText(fmt(cardData.t), 420, 440); g.fillText(fmt(cardData.t), 420, 440);
  g.restore();
  g.fillStyle = '#f0b23a'; g.font = font(46); g.fillText(cardData.kos + ' KNOCKOUT' + (cardData.kos === 1 ? '' : 'S') + '  ·  CAN YOU BEAT MY GHOST?', 40, 590);
  c.toBlob((blob) => {
    if (!blob) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'kick-lane-' + fmt(cardData.t).replace(/[:.]/g, '-') + '.png';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });
}

// ---- HUD ----
const shown = new Map<HTMLElement, string>();
function text(el: HTMLElement, s: string) { if (shown.get(el) !== s) { shown.set(el, s); el.textContent = s; } }
function replay(el: HTMLElement, cls = '') { el.className = cls; void el.offsetWidth; el.className = cls + ' on'; }
function toast(msg: string, cls = '') { $('toast').textContent = msg; replay($('toast'), cls); }
function count(msg: string, sub = '') {
  const el = $('count');
  el.textContent = msg;
  if (sub) el.appendChild(document.createElement('small')).textContent = sub;
  replay(el);
}
let dots: HTMLElement[] = [], tags: HTMLElement[] = [];
function buildMarkers() {
  const n = race.bikes.length + (race.ghost ? 1 : 0);
  $('prog').querySelectorAll('b').forEach((b) => b.remove());
  dots = []; tags = [];
  $('labels').replaceChildren();
  for (let i = 0; i < n; i++) {
    const d = document.createElement('b');
    d.className = i === 0 ? 'me' : i === race.bikes.length ? 'gh' : '';
    dots.push($('prog').appendChild(d));
    const t = document.createElement('span');
    t.textContent = i < race.bikes.length ? race.bikes[i].name : race.ghost!.name + ' (ghost)';
    t.className = i === race.bikes.length ? 'gh' : '';
    t.hidden = true;
    tags.push(i === 0 ? t : $('labels').appendChild(t));
  }
}
const lab = { x: 0, y: 0, on: false };
function hud() {
  const p = race.player;
  let pos = 1;
  for (const b of race.bikes) if (b.s > p.s) pos++;
  if (race.ghost && race.ghostS > p.s) pos++;
  text($('pos').firstElementChild as HTMLElement, String(pos));
  text($('pos').lastElementChild as HTMLElement, '/' + dots.length);
  text($('time'), fmt(race.phase === 'finished' ? p.finishT : Math.max(0, race.t)));
  text($('kos'), 'KO ' + p.kos);
  text($('speed').firstElementChild as HTMLElement, String(Math.round(p.v * 3.6)));
  $('stam').style.transform = 'scaleX(' + clamp(p.stam / p.maxStam, 0, 1).toFixed(3) + ')';
  $('boost').style.transform = 'scaleX(' + p.boost.toFixed(3) + ')';
  $('boost').parentElement!.classList.toggle('live', p.boosting);
  $('iron').hidden = p.weapon <= 0;
  text($('iron'), 'TIRE IRON ×' + p.weapon);
  let foe: Bike | null = null;
  race.bikes.forEach((b, i) => {
    dots[i].style.left = (clamp((b.s - START) / RACE, 0, 1) * 100).toFixed(2) + '%';
    if (i === 0) return;
    if (b.crashT <= 0 && Math.abs(b.s - p.s) < 9 && Math.abs(b.x - p.x) < 4.5 && (!foe || Math.abs(b.s - p.s) < Math.abs(foe.s - p.s))) foe = b;
    view.label(i, lab);
    tags[i].hidden = !lab.on;
    if (lab.on) tags[i].style.transform = 'translate(' + lab.x.toFixed(0) + 'px,' + lab.y.toFixed(0) + 'px) translate(-50%,-100%)';
  });
  if (race.ghost) {
    const i = race.bikes.length;
    dots[i].style.left = (clamp((race.ghostS - START) / RACE, 0, 1) * 100).toFixed(2) + '%';
    view.label(i, lab);
    tags[i].hidden = !lab.on;
    if (lab.on) tags[i].style.transform = 'translate(' + lab.x.toFixed(0) + 'px,' + lab.y.toFixed(0) + 'px) translate(-50%,-100%)';
  }
  const f = foe as Bike | null;
  $('foe').hidden = !f;
  if (f) { text($('foe').firstElementChild as HTMLElement, f.name.toUpperCase()); ($('foe').querySelector('i') as HTMLElement).style.transform = 'scaleX(' + clamp(f.stam / f.maxStam, 0, 1).toFixed(3) + ')'; }
  const z = zoneAt(p.s);
  if (z !== lastZone && race.t > 1.4 && race.phase === 'racing') {
    lastZone = z;
    $('zone').replaceChildren(Object.assign(document.createElement('span'), { textContent: ZONES[z].name }));
    replay($('zone'));
  }
}

// ---- race events to sound, toasts and camera ----
function handle(evs: Ev[]) {
  const p = race.player, live = mode === 'race';
  for (const e of evs) {
    if (e.type === 'hit') {
      const mine = e.a === p, near = Math.abs(e.b.s - p.s) < 60;
      if (near) view.impact(e.b, e.ko);
      if (!live || !(mine || e.b === p)) continue;
      hitStop = e.ko ? 0.08 : 0.04; // longer than this starts to read as lag
      view.kick(e.ko ? 0.85 : 0.5); view.punch(1);
      sfx.hitSound(e.ko || e.kind === 'swing');
      if (mine && e.ko) toast('KNOCKOUT! ' + e.b.name.toUpperCase(), 'hot');
      if (e.b === p && !view.calm) replay($('flash'));
    } else if (e.type === 'whiff') { if (live && e.a === p) sfx.whoosh(); }
    else if (e.type === 'crash') {
      const near = Math.abs(e.b.s - p.s) < 80;
      if (near) { view.burst(e.b, 16, CREAM, 8); view.burst(e.b, 10, MUSTARD, 10); }
      if (!live) continue;
      if (e.b === p) {
        view.kick(1); sfx.crashSound();
        toast(e.cause === 'traffic' ? 'WRECKED' : e.cause === 'offroad' ? 'OFF THE ROAD' : 'KNOCKED OFF BY ' + (e.by?.name.toUpperCase() ?? 'A RIVAL'), 'bad');
      } else if (near) {
        sfx.crashSound(0.5);
        if (e.by === p && e.cause !== 'ko') { toast((e.cause === 'traffic' ? 'INTO TRAFFIC! ' : 'OFF THE ROAD! ') + e.b.name.toUpperCase(), 'hot'); view.kick(0.4); }
      }
    } else if (!live) continue;
    else if (e.type === 'count') { count(String(e.n)); sfx.tone(440, 0.12); }
    else if (e.type === 'go') { count('GO!'); sfx.tone(880, 0.4); }
    else if (e.type === 'near') { toast(e.oncoming ? 'HEAD-ON NEAR MISS' : 'NEAR MISS', 'hot'); sfx.tone(e.oncoming ? 990 : 740, 0.12, 0.12, 'triangle', 1.5); sfx.whoosh(); view.punch(0.8); }
    else if (e.type === 'pickup') { if (e.b === p) { toast('TIRE IRON!', 'hot'); sfx.tone(520, 0.25, 0.2, 'square', 2); } }
    else if (e.type === 'land') { if (e.b === p) { toast('AIR ' + e.air.toFixed(1) + 's', 'hot'); view.kick(0.35); sfx.tone(120, 0.2, 0.4, 'sine', 0.4); } }
    else if (e.type === 'finish') { toast('FINISH!'); sfx.tone(660, 0.6, 0.2, 'square', 1.5); }
  }
}

// ---- input ----
const KEYS: Record<string, string> = { ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowUp: 'gas', KeyW: 'gas', ArrowDown: 'brake', KeyS: 'brake', ShiftLeft: 'boost', ShiftRight: 'boost', Space: 'boost', KeyX: 'boost' };
const STRIKE: Record<string, number> = { KeyQ: -1, KeyZ: -1, KeyE: 1, KeyC: 1 };
function toggleMute() { muted = !muted; store.set('mute', muted ? '1' : '0'); sfx.setMuted(muted); $('btn-mute').classList.toggle('off', muted); }
addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) { if (e.code === 'Enter' && e.target.id === 'name') startRace(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (KEYS[e.code]) { down.add(KEYS[e.code]); e.preventDefault(); }
  if (e.repeat) return;
  if (STRIKE[e.code] && mode === 'race') input.strike = STRIKE[e.code];
  else if (e.code === 'KeyM') toggleMute();
  else if (e.code === 'KeyP' || e.code === 'Escape') setPaused(!paused);
  else if (e.code === 'KeyR' && mode !== 'title') startRace();
  else if (e.code === 'Enter') { if (paused) setPaused(false); else if (mode !== 'race') startRace(); }
});
addEventListener('keyup', (e) => { if (KEYS[e.code]) down.delete(KEYS[e.code]); });
addEventListener('blur', () => { down.clear(); setPaused(true); });
document.addEventListener('visibilitychange', () => { if (document.hidden) setPaused(true); });
addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch' && !touchMode) { touchMode = true; document.body.classList.add('touch'); if (mode === 'race') $('touch').hidden = false; } }, true);
for (const b of $('touch').querySelectorAll('button')) {
  const k = b.dataset.k!;
  const set = (on: boolean) => (e: PointerEvent) => {
    e.preventDefault();
    b.classList.toggle('down', on);
    if (k === 'hit') { if (on) input.strike = 2; } else if (on) down.add(k); else down.delete(k);
  };
  b.addEventListener('pointerdown', set(true));
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave'] as const) b.addEventListener(ev, set(false));
}
addEventListener('contextmenu', (e) => { if (touchMode) e.preventDefault(); });
$('go').onclick = $('again').onclick = startRace;
$('resume').onclick = () => setPaused(false);
$('quit').onclick = showTitle;
$('heat').onclick = () => { setHeat((heat % topHeat) + 1); $('heat').blur(); };
$('btn-pause').onclick = () => setPaused(true);
$('btn-mute').onclick = toggleMute;
$('card').onclick = saveCard;
$('copy').onclick = () => {
  const done = (ok: boolean) => { $('copy').textContent = ok ? 'COPIED' : 'COPY IT FROM THE BOX BELOW'; if (!ok) $<HTMLInputElement>('link').select(); };
  if (navigator.clipboard) navigator.clipboard.writeText(link).then(() => done(true), () => done(false)); else done(false);
};
$('link').onfocus = () => $<HTMLInputElement>('link').select();
addEventListener('hashchange', () => { challenge = decodeChallenge(location.hash); if (mode === 'title') showTitle(); });
addEventListener('resize', () => view.resize());
$<HTMLInputElement>('name').value = playerName === 'Rider' ? '' : playerName;
$('btn-mute').classList.toggle('off', muted);

// ---- main loop ----
const perf = { fps: 60, worst: 0, frames: 0 };
let last = performance.now(), slowN = 0, slowT = 0;
function frame(now: number) {
  requestAnimationFrame(frame);
  const raw = (now - last) / 1000, dt = Math.min(raw, 0.05);
  last = now;
  perf.fps += (1 / Math.max(raw, 1e-4) - perf.fps) * 0.05; perf.worst = Math.max(perf.worst, raw * 1000); perf.frames++;
  if (mode === 'race' && !paused && raw < 0.25) { // a second and a half under 48 fps: trade sharpness for speed
    slowT += raw;
    if (++slowN === 72) { if (slowT > 1.5) view.soften(); slowN = slowT = 0; }
  }
  let sim = paused ? 0 : dt;
  if (!paused && hitStop > 0) { hitStop -= dt; sim = dt * 0.04; } // hit-stop: the world holds its breath
  else if (!paused) {
    input.steer = (down.has('right') ? 1 : 0) - (down.has('left') ? 1 : 0);
    input.brake = down.has('brake') ? 1 : 0;
    input.throttle = down.has('gas') || (touchMode && !input.brake) ? 1 : 0;
    input.boost = down.has('boost');
    // ponytail: variable step capped at 1/90 s, so two machines do not simulate identically; go fixed-step with interpolation if ghosts ever need to be verified
    const n = Math.max(1, Math.ceil(dt * 90));
    for (let i = 0; i < n && hitStop <= 0; i++) {
      step(race, mode === 'race' ? input : idle, dt / n);
      input.strike = 0;
      handle(race.events);
      race.events.length = 0;
    }
  }
  if (mode === 'title' && (race.phase === 'finished' || race.t > 80)) attract();
  if (mode === 'race' && race.phase === 'finished' && (resultsIn -= dt) <= 0) showResults();
  view.frame(race, sim, mode === 'race' && race.phase !== 'finished' ? 'chase' : 'show');
  if (mode === 'race') hud();
  const p = race.player;
  sfx.engine(p.v, mode === 'race' && p.crashT <= 0 ? input.throttle : 0, p.boosting, mode === 'race' && !paused);
  sfx.music(mode !== 'title' && !paused, zoneAt(p.s), p.boosting);
}
showTitle();
requestAnimationFrame(frame);
// dev-only handle for poking at a race from the console
if (import.meta.env.DEV) Object.assign(window, { kick: { get race() { return race; }, view, perf, input, start: startRace } });
