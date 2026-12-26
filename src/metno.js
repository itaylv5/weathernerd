// MET Norway's forecast, reshaped into Open-Meteo's field names so one panel can show either.
import { feels, hourIndex, lerp, ok, pos } from './geo.js';
import { sunAt } from './geo.js';

export const HV = 'temperature_2m,apparent_temperature,relative_humidity_2m,dew_point_2m,precipitation,precipitation_probability,snowfall,weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m,visibility,cape,freezing_level_height,snow_depth,uv_index,is_day,soil_temperature_0cm,wind_speed_180m,shortwave_radiation'.split(',');
export const DV = 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,snowfall_sum,wind_speed_10m_max,wind_gusts_10m_max,wind_direction_10m_dominant,sunrise,sunset,uv_index_max'.split(',');

export function symbolCode(y = '') {
  const lvl = (a, b, c) => /heavy/.test(y) ? c : /light/.test(y) ? a : b;
  if (/thunder/.test(y)) return 95;
  if (/snow|sleet/.test(y)) return /showers/.test(y) ? lvl(85, 85, 86) : lvl(71, 73, 75);
  if (/rain/.test(y)) return /showers/.test(y) ? lvl(80, 81, 82) : lvl(61, 63, 65);
  return /fog/.test(y) ? 45 : /partly/.test(y) ? 2 : /cloudy/.test(y) ? 3 : /fair/.test(y) ? 1 : 0;
}
const mix = (a, b, f) => ok(a) && ok(b) ? lerp(a, b, f) : a;
const turn = (a, b, f) => ok(a) && ok(b) ? (a + ((b - a + 540) % 360 - 180) * f + 360) % 360 : a;

export function reshapeMet(j, s, nowMs = Date.now(), zone = null) {
  const ts = j.properties.timeseries, known = ok(zone?.utc_offset_seconds), off = known ? zone.utc_offset_seconds : Math.round(s.lon / 15) * 3600, up = pos(s.lat, s.lon);
  const h = { time: [] }; for (const v of HV) h[v] = [];
  let mm = null, pp = null, sn = null; // totals for the hour just finished: Open-Meteo stamps rain at the END of its hour
  for (let n = 0; n < ts.length; n++) {
    const p = ts[n], t = Date.parse(p.time) / 1e3, a = p.data.instant.details, hourly = p.data.next_1_hours, nx = hourly || p.data.next_6_hours; if (!nx) break;
    const gap = ts[n + 1] ? Math.round((Date.parse(ts[n + 1].time) / 1e3 - t) / 3600) : 1, span = Math.max(1, Math.min(gap, 6)), b = ts[n + 1]?.data.instant.details || a, code = symbolCode(nx.summary?.symbol_code);
    for (let k = 0; k < span; k++) {
      const f = k / Math.max(1, gap), tt = t + k * 3600, T = mix(a.air_temperature, b.air_temperature, f), w = mix(a.wind_speed, b.wind_speed, f), rh = mix(a.relative_humidity, b.relative_humidity, f);
      const row = { temperature_2m: T, apparent_temperature: ok(T) && ok(w) && ok(rh) ? feels(T, w, rh) : null, relative_humidity_2m: rh, dew_point_2m: mix(a.dew_point_temperature, b.dew_point_temperature, f), precipitation: mm, precipitation_probability: pp, snowfall: sn, weather_code: code, cloud_cover: mix(a.cloud_area_fraction, b.cloud_area_fraction, f), pressure_msl: mix(a.air_pressure_at_sea_level, b.air_pressure_at_sea_level, f), wind_speed_10m: w, wind_direction_10m: turn(a.wind_from_direction, b.wind_from_direction, f), wind_gusts_10m: a.wind_speed_of_gust, uv_index: a.ultraviolet_index_clear_sky, is_day: up.dot(sunAt(tt * 1e3)) > -.0145 ? 1 : 0 };
      h.time.push(tt); for (const v of HV) h[v].push(row[v] ?? null);
      mm = (nx.details?.precipitation_amount ?? 0) / (hourly ? 1 : 6); pp = nx.details?.probability_of_precipitation ?? null; sn = (code >= 71 && code <= 77) || code === 85 || code === 86 ? mm * .7 : 0;
    }
  }
  if (!h.time.length) throw new Error('empty forecast');
  const G = new Map(); h.time.forEach((t, i) => { const k = Math.floor((t + off) / 86400); (G.get(k) || G.set(k, []).get(k)).push(i); });
  const d = { time: [], partial: [] }; for (const v of DV) d[v] = [];
  const last = [...G.keys()].at(-1);
  for (const [k, I] of G) {
    if (k === last && I.length < 18 && G.size > 1) break; // a few hours can't give a real daily high and low
    const g = v => I.map(i => h[v][i]).filter(ok), mx = v => g(v).length ? Math.max(...g(v)) : null, sm = v => g(v).reduce((a, b) => a + b, 0);
    d.time.push(k * 86400 - off); d.partial.push(I.length < 23); d.weather_code.push(mx('weather_code')); d.temperature_2m_max.push(mx('temperature_2m')); d.temperature_2m_min.push(g('temperature_2m').length ? Math.min(...g('temperature_2m')) : null);
    d.precipitation_sum.push(sm('precipitation')); d.precipitation_probability_max.push(mx('precipitation_probability')); d.snowfall_sum.push(sm('snowfall')); d.wind_speed_10m_max.push(mx('wind_speed_10m')); d.wind_gusts_10m_max.push(mx('wind_gusts_10m')); d.wind_direction_10m_dominant.push(null); d.sunrise.push(null); d.sunset.push(null); d.uv_index_max.push(mx('uv_index'));
  }
  const c = hourIndex(h, nowMs / 1e3), cur = {}; for (const v of HV) cur[v] = h[v][c]; cur.time = h.time[c];
  return { src: 'MET Norway', off, tz: known ? zone.timezone_abbreviation : 'approx. local time', elev: j.geometry?.coordinates?.[2], cur, h, d, at: nowMs };
}
