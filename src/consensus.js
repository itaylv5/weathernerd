// Blend many forecasts of one place into one. Everything in °C, m/s, mm and hPa.
//  - measured quantities: a weighted average, after leaving out any source far from the rest
//  - rain and snow amounts: the weighted average, nothing left out (one source seeing a storm is information, not an error)
//  - sky condition: the most common answer
//  - wind direction: the average direction, weighted by wind speed
import { D2R, R2D, hourIndex, lerp, ok } from './geo.js';

// Scored against 15,000 real readings from 235 stations (December 2026). Average temperature error: the best local model
// 1.00 °C, nine models counted equally 1.17, this weighting 0.97. Japan's and China's global models (1.96, 2.61) made it worse.
export const MODELS = { best_match: 'Best local model', ecmwf_ifs: 'ECMWF, Europe', gfs_seamless: 'NOAA GFS, US', icon_seamless: 'DWD ICON, Germany', gem_seamless: 'GEM, Canada', meteofrance_seamless: 'Météo-France', ukmo_seamless: 'Met Office, UK' };
export const LOCAL = 6; // the best local model counts as much as the six global ones together
export const BV = ['temperature_2m', 'apparent_temperature', 'relative_humidity_2m', 'dew_point_2m', 'precipitation', 'snowfall', 'weather_code', 'cloud_cover', 'pressure_msl', 'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m'];
const FAR = { temperature_2m: 3, apparent_temperature: 4, relative_humidity_2m: 15, dew_point_2m: 4, cloud_cover: 40, pressure_msl: 3, wind_speed_10m: 3, wind_gusts_10m: 6 }; // never drop a source closer than this

export const covers = (D, t) => t >= D.h.time[0] && t <= D.h.time.at(-1) + 3600;
export function valueAt(h, key, t) {
  const i = hourIndex(h, t), a = h[key]?.[i], b = h[key]?.[i + 1];
  return ok(a) && ok(b) ? lerp(a, b, Math.min(1, Math.max(0, (t - h.time[i]) / 3600))) : a;
}
const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
export function median(a) { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
export function center(vals, far = 0, ws = null) {
  const a = [], w = []; vals.forEach((v, i) => { if (ok(v)) { a.push(v); w.push(ws ? ws[i] : 1); } }); if (!a.length) return null;
  const avg = keep => { let s = 0, n = 0; a.forEach((v, i) => { if (keep(v, i)) { s += v * w[i]; n += w[i]; } }); return s / n; };
  if (a.length < 4 || far === Infinity) return avg(() => true);
  const m = median(a), lim = Math.max(far, 3 * 1.4826 * median(a.map(v => Math.abs(v - m)))); return avg((v, i) => w[i] > 1 || Math.abs(v - m) <= lim); // the local model sees valleys the others can't: keep it
}
export function direction(dirs, speeds) {
  let x = 0, y = 0, n = 0; dirs.forEach((d, i) => { if (!ok(d)) return; const w = Math.max(.1, speeds[i] ?? 1); x += w * Math.cos(d * D2R); y += w * Math.sin(d * D2R); n += w; });
  return n && Math.hypot(x, y) > n * .05 ? (Math.atan2(y, x) * R2D + 360) % 360 : null; // no direction when they cancel out
}
const family = c => c <= 1 ? 'clear' : c === 2 ? 'part' : c === 3 ? 'cloud' : c < 50 ? 'fog' : c >= 95 ? 'storm' : (c >= 71 && c <= 77) || c === 85 || c === 86 ? 'snow' : 'rain';
export function commonest(codes) {
  const G = {}; for (const c of codes) if (ok(c)) (G[family(c)] ??= []).push(c);
  const best = Object.values(G).sort((a, b) => b.length - a.length || Math.abs(median(a) - 3) - Math.abs(median(b) - 3))[0]; if (!best) return null;
  const s = best.sort((a, b) => a - b); return s[s.length - 1 >> 1];
}

// Split Open-Meteo's multi-model reply (fields end in the model's name) into one source per model.
export function splitModels(d) {
  const out = [];
  for (const [id, name] of Object.entries(MODELS)) {
    const T = d.hourly[`temperature_2m_${id}`]; if (!T || !T.some(ok)) continue;
    const h = { time: d.hourly.time }; for (const v of BV) h[v] = d.hourly[`${v}_${id}`] || T.map(() => null);
    for (const v of ['precipitation', 'snowfall']) h[v] = h[v].map(x => ok(x) ? Math.max(0, x) : null); // ECMWF's can dip just below zero
    out.push({ name, h, w: id === 'best_match' ? LOCAL : 1 });
  }
  return out;
}

// Put a blend of `sources` into the hourly and daily fields of `base`. With one source there is nothing to blend.
export function blend(base, sources) {
  if (sources.length < 2) return base;
  const ws = sources.map(s => s.w ?? 1);
  const H = base.h, n = H.time.length, h = { ...H, count: Array(n).fill(0) }, at = sources.map(s => new Map(s.h.time.map((t, i) => [t, i])));
  for (const v of BV) h[v] = Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    const idx = at.map(m => m.get(H.time[i])), get = v => sources.map((s, q) => idx[q] === undefined ? null : s.h[v][idx[q]] ?? null);
    h.count[i] = get('temperature_2m').filter(ok).length;
    for (const v of BV) { const a = get(v); h[v][i] = (v === 'weather_code' ? commonest(a) : v === 'wind_direction_10m' ? direction(a, get('wind_speed_10m').map((x, q) => ok(x) ? x * ws[q] : null)) : center(a, v === 'precipitation' || v === 'snowfall' ? Infinity : FAR[v], ws)) ?? H[v][i] ?? null; }
  }
  const d = { ...base.d, count: [] }; for (const k of ['temperature_2m_max', 'temperature_2m_min', 'precipitation_sum', 'snowfall_sum', 'wind_speed_10m_max', 'wind_gusts_10m_max', 'weather_code']) d[k] = [...base.d[k]];
  base.d.time.forEach((t0, k) => { // each source's own daily figure first, then blend: averaging hours would flatten the peaks
    const t1 = base.d.time[k + 1] ?? t0 + 86400, all = sources.map(s => span(s.h, t0, t1)), days = all.filter(Boolean), dw = ws.filter((_, q) => all[q]); d.count.push(days.length); if (days.length < 2) return;
    const g = f => days.map(x => x[f]);
    d.temperature_2m_max[k] = center(g('hi'), 3, dw); d.temperature_2m_min[k] = center(g('lo'), 3, dw); d.precipitation_sum[k] = center(g('wet'), Infinity, dw); d.snowfall_sum[k] = center(g('snow'), Infinity, dw); d.wind_speed_10m_max[k] = center(g('wind'), 3, dw); d.wind_gusts_10m_max[k] = center(g('gust'), 6, dw); d.weather_code[k] = commonest(g('code')) ?? d.weather_code[k];
  });
  return { ...base, h, d, cur: { is_day: base.cur.is_day }, src: `blend of ${sources.length} forecasts`, sources };
}
// One source's figures for t0..t1, or null unless it covers nearly all of it
export function span(h, t0, t1) {
  const I = [], E = []; h.time.forEach((t, i) => { if (t >= t0 && t < t1) I.push(i); if (t > t0 && t <= t1) E.push(i); });
  const need = (t1 - t0) / 3600 - 2, g = (k, X) => X.map(i => h[k]?.[i]).filter(ok), T = g('temperature_2m', I); if (T.length < need) return null;
  const top = a => a.length ? Math.max(...a) : null, sum = a => a.length >= need ? a.reduce((x, y) => x + y, 0) : null;
  const codes = g('weather_code', I); // the day's sky: its most significant weather if that lasts, else the commonest
  const wet = codes.filter(c => c >= 50); return { hi: Math.max(...T), lo: Math.min(...T), wet: sum(g('precipitation', E)), snow: sum(g('snowfall', E)), wind: top(g('wind_speed_10m', I)), gust: top(g('wind_gusts_10m', E)), code: wet.length >= 3 ? commonest(wet) : commonest(codes) };
}

// What each source says at time t, and how well they agree (0 close, 1 some spread, 2 wide spread)
export function opinions(sources, t) {
  const S = sources.map(s => { const D = { h: s.h }; if (!covers(D, t) || !ok(valueAt(s.h, 'temperature_2m', t))) return null; const d = span(s.h, t - 1, t + 86400 - 1) || {}; return { name: s.name, w: s.w ?? 1, temp: valueAt(s.h, 'temperature_2m', t), wind: valueAt(s.h, 'wind_speed_10m', t), hi: d.hi ?? null, lo: d.lo ?? null, wet: d.wet ?? null }; }).filter(Boolean);
  if (S.length < 2) return null;
  const far = { temp: 3, wind: 3, hi: 3, lo: 3, wet: Infinity }, mid = {}, level = {};
  const LIM = { temp: [1.2, 2.5], wind: [1.5, 3], hi: [1.2, 2.5], lo: [1.2, 2.5], wet: [2, 6] };
  for (const k in far) { const a = S.map(s => s[k]).filter(ok); mid[k] = center(S.map(s => s[k]), far[k], S.map(s => s.w)); const off = a.map(v => Math.abs(v - mid[k])), dev = a.length < 2 ? null : k === 'wet' ? mean(off) : median(off); // one or two odd sources don't make a disagreement
     level[k] = dev === null ? null : dev < LIM[k][0] ? 0 : dev < LIM[k][1] ? 1 : 2; }
  const wetN = S.filter(s => ok(s.wet)); return { S, mid, level, worst: Math.max(...Object.values(level).filter(ok)), wet: wetN.filter(s => s.wet >= .2).length, of: wetN.length };
}
