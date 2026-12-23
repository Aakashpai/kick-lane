// Challenge links: the whole "server" is the URL hash. Everything read from a URL is untrusted.
import { GATES, ROAD_HALF, clamp, type Ghost } from './sim.ts';

// c=1.<name>.<time cs b36>.<knockouts b36>[.<ghost: per gate 2 chars of split time + 1 char of lane>]
const RE = new RegExp('^c=1\\.([A-Za-z0-9_-]{1,12})\\.([0-9a-z]{1,4})\\.([0-9a-z]{1,2})(?:\\.([0-9a-z]{' + GATES * 3 + '}))?$');
const MIN_CS = 6000, MAX_CS = 60000; // nobody finishes under a minute; ten minutes is the cap

export const cleanName = (v: unknown) => String(v ?? '').replace(/[^A-Za-z0-9 -]/g, '').replace(/\s+/g, ' ').trim().slice(0, 12);

/** rec is [seconds, x] per gate as recorded by the sim. */
export function encodeChallenge(name: string, timeS: number, ko: number, rec: number[][]): string {
  const timeCs = clamp(Math.round(timeS * 100), MIN_CS, MAX_CS);
  let out = 'c=1.' + (cleanName(name).replace(/ /g, '_') || 'Rider') + '.' + timeCs.toString(36) + '.' + clamp(ko | 0, 0, 99).toString(36);
  if (rec.length !== GATES) return out;
  let ghost = '', prev = 0;
  for (const [t, x] of rec) {
    const d = Math.round(t * 100) - prev;
    if (d < 0 || d > 1295) return out; // a split that does not fit in two chars: share the time without the ghost
    prev += d;
    ghost += d.toString(36).padStart(2, '0') + Math.round(clamp((x + ROAD_HALF) / (2 * ROAD_HALF), 0, 1) * 35).toString(36);
  }
  return out + '.' + ghost;
}

/** Returns null for anything that is not a well formed challenge. Never throws. */
export function decodeChallenge(hash: unknown): Ghost | null {
  if (typeof hash !== 'string' || hash.length > 200) return null;
  const m = RE.exec(hash.replace(/^#/, ''));
  if (!m) return null;
  const name = cleanName(m[1].replace(/_/g, ' ')), timeCs = parseInt(m[2], 36), ko = clamp(parseInt(m[3], 36), 0, 99);
  if (!name || !(timeCs >= MIN_CS && timeCs <= MAX_CS)) return null;
  let gates: number[][] | null = null;
  if (m[4]) {
    gates = [];
    let t = 0;
    for (let i = 0; i < GATES; i++) {
      const d = parseInt(m[4].slice(i * 3, i * 3 + 2), 36);
      if (d < 150) { gates = null; break; } // faster than any bike can cover a gate
      t += d;
      gates.push([t / 100, (parseInt(m[4][i * 3 + 2], 36) / 35) * 2 * ROAD_HALF - ROAD_HALF]);
    }
    if (gates && Math.abs(t - timeCs) > 100) gates = null; // splits must add up to the claimed time
  }
  return { name, timeCs, ko, gates };
}
