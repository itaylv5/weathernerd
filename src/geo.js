import * as THREE from 'three';
export const D2R = Math.PI / 180, R2D = 180 / Math.PI;
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const wrap = l => ((l + 540) % 360 + 360) % 360 - 180;
export const pos = (lat, lon, r = 1, v = new THREE.Vector3()) => {
  const c = Math.cos(lat * D2R) * r;
  return v.set(c * Math.cos(lon * D2R), Math.sin(lat * D2R) * r, -c * Math.sin(lon * D2R));
};
export const toLL = v => [Math.asin(clamp(v.y / v.length(), -1, 1)) * R2D, Math.atan2(-v.z, v.x) * R2D];
export const km = (a, b, c, d) => {
  const s = Math.sin((c - a) * D2R / 2) ** 2 + Math.cos(a * D2R) * Math.cos(c * D2R) * Math.sin((d - b) * D2R / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(s)));
};
export const bearing = (a, b, c, d) => {
  const y = Math.sin((d - b) * D2R) * Math.cos(c * D2R);
  const x = Math.cos(a * D2R) * Math.sin(c * D2R) - Math.sin(a * D2R) * Math.cos(c * D2R) * Math.cos((d - b) * D2R);
  return (Math.atan2(y, x) * R2D + 360) % 360;
};
export const compass = d => ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'][Math.round(d / 22.5) % 16];
export const ok = v => v !== null && v !== undefined && Number.isFinite(v);
export const chill = (t, w) => t <= 10 && w * 3.6 > 4.8 ? 13.12 + .6215 * t - 11.37 * (w * 3.6) ** .16 + .3965 * t * (w * 3.6) ** .16 : t;
export const feels = (t, w, rh) => t <= 10 ? chill(t, w) : t + .33 * (rh / 100 * 6.105 * Math.exp(17.27 * t / (237.7 + t))) - .7 * w - 4;
export const coord = (a, o) => `${Math.abs(a).toFixed(2)}°${a >= 0 ? 'N' : 'S'} ${Math.abs(o).toFixed(2)}°${o >= 0 ? 'E' : 'W'}`;
// index of the hour that contains t (first/last hour when t is outside the series)
export function hourIndex(h, t) {
  const T = h.time, n = T.length, g = Math.floor((t - T[0]) / 3600); // hourly series: jump straight there, then check
  if (g >= 0 && g < n && T[g] <= t && (g === n - 1 || T[g + 1] > t)) return g;
  const i = T.findIndex(x => x > t) - 1; return i < 0 ? (T[0] > t ? 0 : n - 1) : i;
}
export function sunAt(ms) {
  const n = ms / 864e5 - 10957.5, g = (357.529 + .98560028 * n) * D2R, q = 280.459 + .98564736 * n, L = (q + 1.915 * Math.sin(g) + .02 * Math.sin(2 * g)) * D2R, e = 23.439 * D2R;
  const dec = Math.asin(Math.sin(e) * Math.sin(L)) * R2D, ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)) * R2D, gmst = (18.697374558 + 24.06570982441908 * n) * 15; return pos(dec, wrap((ra - gmst) % 360));
}
export function moon(ms = Date.now()) { const p = ((ms / 864e5 - 10962.76) / 29.530588853 % 1 + 1) % 1; return `${['New moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous', 'Full moon', 'Waning gibbous', 'Last quarter', 'Waning crescent'][Math.round(p * 8) % 8]}, ${Math.round((1 - Math.cos(p * 2 * Math.PI)) * 50)}% lit`; }
