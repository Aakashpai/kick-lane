// Synthesised sound only: no samples, no files.
let ctx: AudioContext | null = null, master: GainNode, noise: AudioBuffer;
let o1: OscillatorNode, o2: OscillatorNode, engFilter: BiquadFilterNode, engGain: GainNode, windGain: GainNode;
let muted = false, band: GainNode, beatT = 0, beat = 0;
const GEARS = [0, 16, 30, 44, 58, 95];

export function initAudio() {
  if (ctx) { void ctx.resume(); return; }
  try { ctx = new AudioContext(); } catch { return; } // no audio: the game stays silent
  master = ctx.createGain(); master.gain.value = muted ? 0 : 0.8; 
  const limit = ctx.createDynamicsCompressor(); // music, engine and a crash together would clip without it
  limit.threshold.value = -10; limit.ratio.value = 12;
  master.connect(limit); limit.connect(ctx.destination);
  band = ctx.createGain(); band.gain.value = 0; band.connect(master);
  noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  engFilter = ctx.createBiquadFilter(); engFilter.type = 'lowpass'; engFilter.Q.value = 4;
  engGain = ctx.createGain(); engGain.gain.value = 0;
  o1 = ctx.createOscillator(); o1.type = 'sawtooth';
  o2 = ctx.createOscillator(); o2.type = 'square';
  o1.connect(engFilter); o2.connect(engFilter); engFilter.connect(engGain); engGain.connect(master);
  o1.start(); o2.start();
  const wind = ctx.createBufferSource(); wind.buffer = noise; wind.loop = true;
  const wf = ctx.createBiquadFilter(); wf.type = 'bandpass'; wf.frequency.value = 900; wf.Q.value = 0.4;
  windGain = ctx.createGain(); windGain.gain.value = 0;
  wind.connect(wf); wf.connect(windGain); windGain.connect(master);
  wind.start();
}
export function setMuted(m: boolean) { muted = m; if (ctx) master.gain.value = m ? 0 : 0.8; }

/** Call every frame. on=false fades the engine out (pause, menus). */
export function engine(v: number, throttle: number, boosting: boolean, on: boolean) {
  if (!ctx) return;
  const t = ctx.currentTime;
  let g = 0;
  while (g < GEARS.length - 2 && v > GEARS[g + 1]) g++;
  const rpm = 0.35 + (0.65 * (v - GEARS[g])) / (GEARS[g + 1] - GEARS[g]), f = 42 + rpm * 105 + g * 6 + (boosting ? 25 : 0);
  o1.frequency.setTargetAtTime(f, t, 0.04); o2.frequency.setTargetAtTime(f / 2, t, 0.04);
  engFilter.frequency.setTargetAtTime(350 + rpm * 900 + throttle * 700, t, 0.05);
  engGain.gain.setTargetAtTime(on ? 0.07 + throttle * 0.06 : 0, t, 0.08);
  windGain.gain.setTargetAtTime(on ? Math.min(0.3, (v / 84) ** 2 * 0.28) : 0, t, 0.1);
}
function burst(dur: number, freq: number, vol: number, type: BiquadFilterType = 'lowpass') {
  if (!ctx) return;
  const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(), t = ctx.currentTime;
  src.buffer = noise; f.type = type; f.frequency.value = freq;
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  src.connect(f); f.connect(g); g.connect(master);
  src.start(t, Math.random() * 0.5, dur);
}
export function tone(freq: number, dur: number, vol = 0.2, type: OscillatorType = 'square', drop = 1) {
  if (!ctx) return;
  const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime;
  o.type = type; o.frequency.setValueAtTime(freq, t); o.frequency.exponentialRampToValueAtTime(freq * drop, t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g); g.connect(master);
  o.start(t); o.stop(t + dur);
}
export const hitSound = (big: boolean) => { burst(big ? 0.28 : 0.14, 1800, big ? 0.9 : 0.6); tone(big ? 150 : 190, big ? 0.3 : 0.16, 0.6, 'sine', 0.35); };
export const crashSound = (vol = 1) => { burst(0.7, 900, 0.8 * vol); burst(0.25, 4000, 0.4 * vol, 'highpass'); tone(90, 0.5, 0.5 * vol, 'sawtooth', 0.3); };
export const whoosh = () => burst(0.16, 2500, 0.18, 'bandpass');

// ---- music: a surf-garage loop played live, eight bars, new chords in every zone ----
const SIXTEENTH = 60 / 156 / 4;
const ROOTS = [[40, 40, 43, 45], [45, 41, 43, 40], [40, 41, 40, 38], [36, 43, 41, 38]]; // one bass note per bar (MIDI)
const BASS = [0, 0, 12, 0, 0, 7, 12, 10]; // eighths, semitones above the root
const RIFFS = [[24, -1, -1, 27, -1, -1, 29, -1, 27, -1, 24, -1, 22, -1, 24, -1], [31, -1, 29, -1, 27, -1, 29, 27, -1, 24, -1, 22, 24, -1, -1, -1]];
const hz = (n: number) => 440 * 2 ** ((n - 69) / 12);
function pluck(t: number, n: number, dur: number, vol: number, type: OscillatorType, cut: number) {
  const o = ctx!.createOscillator(), f = ctx!.createBiquadFilter(), g = ctx!.createGain();
  o.type = type; o.frequency.value = hz(n);
  f.type = 'lowpass'; f.frequency.setValueAtTime(cut, t); f.frequency.exponentialRampToValueAtTime(cut * 0.25, t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(f); f.connect(g); g.connect(band);
  o.start(t); o.stop(t + dur);
}
function drum(t: number, dur: number, freq: number, vol: number, type: BiquadFilterType) {
  const s = ctx!.createBufferSource(), f = ctx!.createBiquadFilter(), g = ctx!.createGain();
  s.buffer = noise; f.type = type; f.frequency.value = freq;
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  s.connect(f); f.connect(g); g.connect(band);
  s.start(t, Math.random() * 0.5, dur);
}
/** Call every frame: queues the next few notes. hot adds driving hats while boosting. */
export function music(on: boolean, zone: number, hot: boolean) {
  if (!ctx) return;
  const now = ctx.currentTime;
  band.gain.setTargetAtTime(on ? 0.5 : 0, now, 0.12);
  if (!on) return;
  if (beatT < now) beatT = now + 0.05; // first note, or back from a pause
  for (; beatT < now + 0.2; beatT += SIXTEENTH, beat++) {
    const i = beat % 16, bar = Math.floor(beat / 16) % 8, root = ROOTS[zone][bar % 4], t = beatT;
    if (i % 2 === 0) pluck(t, root + BASS[i / 2], 0.17, 0.5, 'sawtooth', 900);
    if (i === 0 || i === 6 || i === 8) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
      g.gain.setValueAtTime(0.9, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      o.connect(g); g.connect(band); o.start(t); o.stop(t + 0.16);
    }
    if (i === 4 || i === 12 || (bar === 7 && i > 11)) drum(t, 0.13, 1900, 0.55, 'bandpass');
    if (hot || i % 2 === 0) drum(t, 0.04, 7500, i % 4 === 2 ? 0.2 : 0.11, 'highpass');
    const n = RIFFS[bar % 2][i];
    if (bar > 1 && n >= 0) pluck(t, ROOTS[zone][0] + n, 0.24, 0.24, 'square', 3200); // bass and drums get two bars alone
  }
}
