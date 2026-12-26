// The coarse global forecast grid: layout, batching, gap filling and interpolation. No DOM, no network.
import { D2R, clamp, lerp } from './geo.js';

export const NX = 48, NY = 21, HRS = 72, BATCH = 96;
export const GV = ['temperature_2m', 'precipitation', 'snowfall', 'wind_speed_10m', 'wind_direction_10m', 'cloud_cover', 'pressure_msl', 'relative_humidity_2m'];
export const KEYS = ['t', 'p', 's', 'u', 'v', 'c', 'm', 'h', 'w'];
export const rowStep = j => { const a = Math.abs(-80 + 8 * j); return a <= 48 ? 1 : a <= 64 ? 2 : 4; };
const phase = ph => { const o = []; for (let j = 0; j < NY; j++) { const s = rowStep(j); for (let i = 0; i < NX; i += s) if ((i / s) % 2 === ph) o.push([j, i]); } return o; };

// Every other point first (enough to draw the whole globe), then the rest.
export const JOBS = [], HALF = (() => {
  let half = 0;
  for (const ph of [0, 1]) { const p = phase(ph); for (let k = 0; k < p.length; k += BATCH) JOBS.push(p.slice(k, k + BATCH)); if (!ph) half = JOBS.length; }
  return half;
})();
export const newRaw = (at = Date.now()) => ({ v: 2, t0: 0, at, done: JOBS.map(() => false), full: false, f: Object.fromEntries(KEYS.map(k => [k, new Float32Array(HRS * NY * NX).fill(NaN)])) });
export const halfDone = r => r.done.slice(0, HALF).every(Boolean);
export const utcDay = ms => Math.floor(ms / 864e5) * 86400;
// A partly loaded grid can be continued only while it is young and from the same UTC day.
export const canResume = (r, now = Date.now()) => !!r && r.v === 2 && !r.full && now - r.at < 3 * 36e5 && (!r.t0 || r.t0 === utcDay(now));

// Returns false when the reply belongs to another forecast day (midnight passed while loading).
export function applyBatch(raw, n, list) {
  const pts = JOBS[n]; if (list.length !== pts.length) throw new Error('unexpected reply');
  const t0 = list[0].hourly.time[0]; if (raw.t0 && raw.t0 !== t0) return false; raw.t0 = t0;
  const F = raw.f;
  list.forEach((d, q) => {
    const [j, i] = pts[q], H = d.hourly;
    for (let h = 0; h < HRS; h++) {
      const k = (h * NY + j) * NX + i, w = H.wind_speed_10m[h] ?? NaN, a = (H.wind_direction_10m[h] ?? NaN) * D2R;
      F.t[k] = H.temperature_2m[h] ?? NaN; F.p[k] = H.precipitation[h] ?? NaN; F.s[k] = H.snowfall[h] ?? NaN; F.c[k] = H.cloud_cover[h] ?? NaN; F.m[k] = H.pressure_msl[h] ?? NaN; F.h[k] = H.relative_humidity_2m[h] ?? NaN;
      F.u[k] = -w * Math.sin(a); F.v[k] = -w * Math.cos(a); F.w[k] = w;
    }
  });
  raw.done[n] = true; raw.full = raw.done.every(Boolean); return true;
}

// Fill gaps along each row by linear interpolation; a row with no data at all copies its neighbour.
export function fillGrid(raw) {
  const f = {};
  for (const k of KEYS) {
    const s = raw.f[k], o = f[k] = new Float32Array(s);
    for (let h = 0; h < HRS; h++) {
      const empty = [];
      for (let j = 0; j < NY; j++) {
        const b = (h * NY + j) * NX; let first = -1, prev = -1;
        const fill = (a, c) => { for (let i = a + 1; i < c; i++) o[b + i % NX] = lerp(s[b + a], s[b + c % NX], (i - a) / (c - a)); };
        for (let i = 0; i < NX; i++) if (!Number.isNaN(s[b + i])) { if (first < 0) first = i; else fill(prev, i); prev = i; }
        if (first < 0) empty.push(j); else fill(prev, first + NX);
      }
      for (const j of empty) { let d = 1, src = -1; for (; d < NY && src < 0; d++) for (const q of [j - d, j + d]) if (q >= 0 && q < NY && !empty.includes(q)) { src = q; break; } const b = (h * NY + j) * NX; if (src < 0) o.fill(NaN, b, b + NX); else o.copyWithin(b, (h * NY + src) * NX, (h * NY + src + 1) * NX); }
    }
  }
  return { t0: raw.t0, at: raw.at, full: raw.full, f };
}

export const hoursIn = (g, ms = Date.now()) => (ms / 1e3 - g.t0) / 3600;
export const LAST = HRS - 1;                                  // last hour the grid really has
export const hoursLeft = (g, ms) => LAST - hoursIn(g, ms);     // how far ahead of now it reaches
export function slice(g, key, hour) {
  // rain and snow are totals for the hour that ENDS at each timestamp, so their midpoint is half an hour earlier
  const h = clamp(hour + (key === 'p' || key === 's' ? .5 : 0), 0, LAST), a = Math.min(h | 0, LAST - 1), f = h - a, s = g.f[key], n = NX * NY, o = new Float32Array(n);
  for (let i = 0; i < n; i++) o[i] = lerp(s[a * n + i], s[(a + 1) * n + i], f); return o;
}
// Fast bilinear lookup for the wind particles (the colour layer does the smooth version on the GPU).
export function sample(s, lat, lon) {
  const y = clamp((lat + 80) / 8, 0, NY - 1), x = ((lon + 180) / 7.5 + NX) % NX, j = Math.min(y | 0, NY - 2), i = x | 0, fy = y - j, fx = x - i, i1 = (i + 1) % NX, b = j * NX, d = b + NX;
  return lerp(lerp(s[b + i], s[b + i1], fx), lerp(s[d + i], s[d + i1], fx), fy);
}
