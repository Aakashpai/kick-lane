// Runnable check for the rules layer: yarn test
import { createRace, step, newBrain, standings, RIDERS, FINISH, GATES, type Input } from './sim.ts';
import { encodeChallenge, decodeChallenge } from './share.ts';

function assert(ok: unknown, msg: string): asserts ok { if (!ok) throw new Error('FAIL: ' + msg); }
const idle = (): Input => ({ steer: 0, throttle: 0, brake: 0, boost: false, strike: 0 });

// 1. a race can be finished (the player slot driven by a rival brain)
{
  const r = createRace(7, 'Bot');
  r.player.ai = newBrain(RIDERS[0]);
  let n = 0;
  while (r.phase !== 'finished' && n++ < 60 * 240) { step(r, idle(), 1 / 60); r.events.length = 0; }
  assert(r.phase === 'finished' && r.player.s >= FINISH, 'race finishes');
  assert(r.player.finishT > 60 && r.player.finishT < 200, 'finish time is sane: ' + r.player.finishT);
  assert(r.rec.length === GATES, 'ghost has every gate');
  const st = standings(r);
  assert(st.length === 8 && st.filter((x) => x.isPlayer).length === 1, 'standings list everyone once');
  console.log('finish ok: ' + r.player.finishT.toFixed(2) + 's, standings ' + st.map((x) => x.name + ' ' + x.time.toFixed(1)).join(', '));
  console.log('crashes: ' + r.bikes.map((b) => b.name + ' ' + b.crashes).join(', '));

  // 3a. a real result round-trips through a link
  const link = encodeChallenge('Ada Lane', r.player.finishT, 3, r.rec);
  const g = decodeChallenge('#' + link);
  assert(g && g.name === 'Ada Lane' && g.ko === 3 && g.gates?.length === GATES, 'challenge round-trips: ' + link);
  assert(Math.abs(g.timeCs / 100 - r.player.finishT) < 0.01, 'time survives');
  assert(link.length < 140, 'link stays short: ' + link.length);
  const r2 = createRace(8, 'Me', g);
  for (let i = 0; i < 60 * 30; i++) { step(r2, idle(), 1 / 60); r2.events.length = 0; }
  assert(r2.ghostS > 400 && Number.isFinite(r2.ghostX), 'ghost moves');
}

// 2. a knockout works
{
  const r = createRace(1, 'P');
  while (r.phase === 'grid') step(r, idle(), 1 / 60);
  const p = r.player, foe = r.bikes[1];
  p.v = foe.v = 40; foe.s = p.s; foe.x = p.x + 1.2; foe.stam = 10;
  const inp = idle(); inp.strike = 1;
  step(r, inp, 1 / 60); inp.strike = 0;
  for (let i = 0; i < 20; i++) step(r, inp, 1 / 60);
  assert(foe.crashT > 0, 'rival is knocked off');
  assert(p.kos === 1, 'knockout is credited');
  assert(r.events.some((e) => e.type === 'hit' && e.ko), 'hit event says KO');
  for (let i = 0; i < 60 * 3; i++) step(r, inp, 1 / 60);
  assert(foe.crashT <= 0 && foe.stam === foe.maxStam, 'rival remounts');
}

// 3b. malformed challenge links are rejected safely
{
  const bad: unknown[] = [null, undefined, 42, {}, '', '#', 'c=', 'c=1', 'c=1...', 'c=2.Bob.aaa.1', 'c=1.<img src=x onerror=alert(1)>.aaa.1',
    'c=1.Bob%3Cb%3E.aaa.1', 'c=1.Bob.zzzz.1', 'c=1.Bob.1.1', 'c=1.Bob.-5.1', 'c=1.Bob.aaa.1.short', 'c=1.' + 'A'.repeat(13) + '.aaa.1',
    'c=1.Bob.aaa.1.' + '!'.repeat(GATES * 3), 'c=1.Bob.aaa.1&x=<script>', 'c=1.Bob.aaa.1.' + 'z'.repeat(5000), '__proto__', 'c=1.Bob.NaN.1'];
  for (const b of bad) assert(decodeChallenge(b) === null, 'rejected: ' + String(b).slice(0, 40));
  const ok = decodeChallenge('c=1.Bob.aaa.zz'); // knockouts clamp instead of failing
  assert(ok && ok.ko === 99 && ok.gates === null, 'clamps knockouts');
  const lies = decodeChallenge('c=1.Bob.aaa.1.' + '0a0'.repeat(GATES)); // splits far too fast
  assert(lies && lies.gates === null, 'impossible ghost is dropped, time is kept');
}
console.log('all checks passed');
