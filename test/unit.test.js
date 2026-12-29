import test from 'node:test';
import assert from 'node:assert/strict';
import { sunAt, toLL, km, chill, hourIndex } from '../src/geo.js';
import { T, W, P, Pr, setImperial } from '../src/units.js';
import { JOBS, HALF, HRS, NX, NY, LAST, newRaw, applyBatch, fillGrid, halfDone, canResume, slice, sample, hoursLeft, utcDay } from '../src/grid.js';
import { reshapeMet, symbolCode } from '../src/metno.js';
import { center, direction, commonest, blend, opinions, splitModels, BV, MODELS } from '../src/consensus.js';
import { makeBudget, retryDelay } from '../src/budget.js';
import { makeBox, report } from '../src/blackbox.js';
import { parseAlerts, parseGdacs, pickNatural, extra } from '../src/happening.js';
import { nearby, nice, reading, correction, applyShift } from '../src/stations.js';

const near = (a, b, e = .01) => assert.ok(Math.abs(a - b) <= e, `${a} is not within ${e} of ${b}`);
const DAY = Date.UTC(2026, 11, 26), t0 = DAY / 1e3;

test('units', () => {
  setImperial(true); assert.equal(T(-40), '−40°F'); assert.equal(T(-.2, false), '32°'); assert.equal(W(10), '22 mph'); assert.equal(Pr(1013.25), '29.92 inHg'); assert.equal(P(25.4), '1.00 in');
  setImperial(false); assert.equal(T(-.3), '0°C'); assert.equal(W(10), '36 km/h'); assert.equal(T(null), '–');
});
test('sun position', () => {
  let [lat, lon] = toLL(sunAt(Date.UTC(2026, 5, 21, 12))); near(lat, 23.43, .05); near(lon, 0, 1);
  [lat, lon] = toLL(sunAt(Date.UTC(2026, 11, 21, 0))); near(lat, -23.43, .05); near(Math.abs(lon), 180, 1.5);
});
test('distance and wind chill', () => { near(km(51.5, -.12, 40.71, -74), 5567, 15); near(chill(-20, 30 / 3.6), -32.6, .2); });

const reply = (n, f = () => 5, start = t0) => JOBS[n].map(([j, i]) => ({ hourly: { time: Array.from({ length: HRS }, (_, h) => start + h * 3600), temperature_2m: Array.from({ length: HRS }, (_, h) => f(j, i, h)), precipitation: Array(HRS).fill(0), snowfall: Array(HRS).fill(0), wind_speed_10m: Array(HRS).fill(10), wind_direction_10m: Array(HRS).fill(270), cloud_cover: Array(HRS).fill(1), pressure_msl: Array(HRS).fill(1000), relative_humidity_2m: Array(HRS).fill(50) } }));
test('grid: batches cover 768 points once', () => { const s = new Set(JOBS.flat().map(String)); assert.equal(JOBS.flat().length, 768); assert.equal(s.size, 768); });
test('grid: half load fills gaps, full load is exact, wind points the right way', () => {
  const raw = newRaw(DAY), f = (j, i, h) => j + h; for (let n = 0; n < HALF; n++) applyBatch(raw, n, reply(n, f));
  assert.ok(halfDone(raw) && !raw.full); let g = fillGrid(raw); assert.ok(!g.f.t.some(Number.isNaN));
  for (let n = HALF; n < JOBS.length; n++) applyBatch(raw, n, reply(n, f)); assert.ok(raw.full); g = fillGrid(raw);
  const s = slice(g, 't', 10.5); near(sample(s, -80 + 8 * 7, 33), 7 + 10.5); near(sample(slice(g, 'u', 0), 0, 0), 10); near(sample(slice(g, 'v', 0), 0, 0), 0);
  near(sample(slice(g, 't', 500), 0, 0), 10 + LAST); near(hoursLeft(g, DAY + 24 * 36e5), 47); assert.ok(hoursLeft(g, DAY + 80 * 36e5) < 0);
});
test('grid: resume rules', () => {
  const r = newRaw(DAY + 1000); assert.ok(applyBatch(r, 0, reply(0))); assert.equal(utcDay(DAY + 5), t0);
  assert.ok(canResume(r, DAY + 36e5)); assert.ok(!canResume(r, DAY + 4 * 36e5)); assert.ok(!canResume(r, DAY - 1000));
  assert.equal(applyBatch(r, 1, reply(1, undefined, t0 + 86400)), false); assert.equal(r.done[1], false);
});

const met = () => ({ geometry: { coordinates: [0, 0, 700] }, properties: { timeseries: [0, 1, 2, 3, 9, 15].map((h, n) => ({ time: new Date(DAY + h * 36e5).toISOString(), data: { instant: { details: { air_temperature: h, wind_speed: 2, wind_from_direction: h < 9 ? 350 : 10, relative_humidity: 50 } }, ...(h < 3 ? { next_1_hours: { summary: { symbol_code: 'rain' }, details: { precipitation_amount: n + 1 } } } : h < 15 ? { next_6_hours: { summary: { symbol_code: 'lightsnow' }, details: { precipitation_amount: 6 } } } : {}) } })) } });
test('MET Norway: rain is stamped at the end of its hour, gaps are interpolated, last hour is the real end', () => {
  const D = reshapeMet(met(), { lat: 0, lon: 0 }, DAY + 1.5 * 36e5), h = D.h;
  assert.equal(h.time.length, 15); h.time.forEach((t, i) => assert.equal(t, t0 + i * 3600)); assert.deepEqual(h.precipitation.slice(0, 6), [null, 1, 2, 3, 1, 1]);
  h.temperature_2m.forEach((v, i) => near(v, i)); near(h.wind_direction_10m[6], 0); assert.equal(D.cur.time, t0 + 3600); assert.equal(D.off, 0); assert.equal(reshapeMet(met(), { lat: 38.7, lon: -9.1 }, DAY, { utc_offset_seconds: 0, timezone_abbreviation: 'GMT' }).tz, 'GMT'); assert.equal(symbolCode('heavyrainshowers_day'), 82); assert.equal(symbolCode('partlycloudy_night'), 2);
});

test('blend: average, outliers, most common sky, circular wind', () => {
  near(center([1, 2, 3]), 2); near(center([1, 2, 3, 2, 30], 3), 2); near(center([0, 0, 0, 0, 10], Infinity), 2); assert.equal(center([null, undefined]), null);
  near(center([-10, -8, -9, -5.9], 3), -8.225, .001); near(direction([350, 10], [5, 5]) % 360, 0, 1e-6); assert.equal(direction([0, 180], [5, 5]), null);
  assert.equal(commonest([61, 63, 3, 0, 61]), 61); assert.equal(commonest([0, 1, 1, 3]), 1); assert.equal(commonest([null]), null);
});
const series = (name, T, wet = 0, n = 72) => { const h = { time: Array.from({ length: n }, (_, i) => t0 + i * 3600) }; for (const v of BV) h[v] = Array(n).fill(v === 'temperature_2m' ? T : v === 'precipitation' ? wet : v === 'weather_code' ? (wet ? 61 : 0) : 1); return { name, h }; };
const base = () => ({ h: { ...series('b', 99).h, uv_index: Array(72).fill(2) }, cur: { is_day: 1, temperature_2m: 99 }, d: { time: [t0, t0 + 86400, t0 + 172800], temperature_2m_max: [99, 99, 99], temperature_2m_min: [99, 99, 99], precipitation_sum: [9, 9, 9], snowfall_sum: [0, 0, 0], wind_speed_10m_max: [1, 1, 1], wind_gusts_10m_max: [1, 1, 1], weather_code: [3, 3, 3] } });
test('blend: replaces the base numbers hourly and daily, and copes with short forecasts', () => {
  const B = blend(base(), [series('a', 1), series('b', 3, 1), series('c', 2, 0, 30)]);
  near(B.h.temperature_2m[5], 2); near(B.h.temperature_2m[50], 2); assert.equal(B.h.count[5], 3); assert.equal(B.h.count[50], 2); assert.equal(B.h.uv_index[5], 2);
  near(B.d.temperature_2m_max[0], 2); assert.deepEqual(B.d.count, [3, 2, 2]); near(B.d.precipitation_sum[1], 12, .6); assert.equal(B.d.weather_code[0], 0); assert.equal(B.cur.temperature_2m, undefined);
  assert.equal(blend(base(), [series('a', 1)]).h.temperature_2m[0], 99);
});
test('opinions: agreement levels and coverage', () => {
  const ok = opinions([series('a', 1), series('b', 1.5)], t0 + 3600); assert.equal(ok.worst, 0); assert.equal(ok.of, 2); assert.equal(ok.wet, 0); assert.equal(opinions([1, 1, 1.5, 1.2, 1, 9, 17].map(v => series('s', v)), t0).worst, 0);
  assert.equal(opinions([series('a', 1), series('b', 9)], t0).worst, 2); assert.equal(opinions([series('a', 1), series('b', 9)], t0 + 90 * 3600), null); assert.equal(opinions([series('a', 1)], t0), null);
});
test('split a multi-model reply, skipping empty models', () => {
  const [x, y] = Object.keys(MODELS), l = splitModels({ hourly: { time: [1, 2], [`temperature_2m_${x}`]: [1, 2], [`temperature_2m_${y}`]: [null, null] } }); assert.equal(l.length, 1); assert.deepEqual(splitModels({ hourly: { time: [1, 2], [`temperature_2m_${x}`]: [1, 2], [`precipitation_${x}`]: [-.1, .3] } })[0].h.precipitation, [0, .3]); assert.deepEqual(l[0].h.precipitation, [null, null]);
});
test('call budget and back-off', () => {
  let now = DAY; const m = {}, b = makeBudget({ get: (k, d) => m[k] ?? d, set: (k, v) => { m[k] = v; } }, () => now);
  for (let i = 0; i < 4; i++) { assert.equal(b.wait(96), 0); b.spend(96); } assert.ok(b.wait(96) > 59000); now += 61000; assert.equal(b.wait(96), 0); assert.equal(b.today(), 384); now += 864e5; assert.equal(b.today(), 0);
  assert.equal(retryDelay({ message: 'Daily API request limit exceeded' }, 0), 36e5); assert.equal(retryDelay({ status: 429, message: '' }, 0), 65000); assert.equal(retryDelay({ message: 'x' }, 1), 30000); assert.equal(retryDelay({ message: 'x' }, 50), 6e5);
});
test('hour lookup', () => { const h = { time: [10, 20, 30] }; assert.equal(hourIndex(h, 25), 1); assert.equal(hourIndex(h, 5), 0); assert.equal(hourIndex(h, 99), 2); const H = { time: [0, 1, 2, 3].map(x => 1e9 + x * 3600) }; for (const [t, i] of [[-5, 0], [0, 0], [3599, 0], [3600, 1], [9000, 2], [10800, 3], [1e6, 3]]) assert.equal(hourIndex(H, 1e9 + t), i); });

test('borders: Israel includes Jerusalem, neighbouring towns stay where they were', async () => {
  const { createRequire } = await import('node:module'), R = createRequire(import.meta.url), { feature, mesh } = R('topojson-client'), w = R('world-atlas/countries-50m.json'), { redraw } = await import('../src/borders.js');
  const before = mesh(w, w.objects.countries).coordinates, after = redraw(before); assert.ok(after.filter((l, i) => l !== before[i]).length <= 2, 'only the lines around the West Bank change'); const F = R('../assets/borders-fix.json'), jump = Math.max(...F.flatMap(({ path: l }) => l.slice(1).map((p, k) => Math.hypot(p[0] - l[k][0], p[1] - l[k][1])))); assert.ok(Math.min(...F[1].path.map(p => p[0])) > 35.4, 'the river stretch stays on the river'); assert.ok(jump < .22, `no long straight jumps: ${jump}`);
  const ring = n => { const g = feature(w, w.objects.countries.geometries.find(x => x.properties.name === n)).geometry; return g.type === 'Polygon' ? [g.coordinates[0]] : g.coordinates.map(p => p[0]); };
  const inside = ([x, y], r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < (r[j][0] - r[i][0]) * (y - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };
  const has = (n, p) => redraw(ring(n)).some(r => inside(p, r));
  for (const [k, p] of Object.entries({ Jerusalem: [35.2163, 31.769], 'West Jerusalem': [35.2196, 31.782], 'Old City': [35.2342, 31.7767], 'East Jerusalem': [35.2339, 31.7834], 'Mevasseret Zion': [35.1507, 31.8019], 'Tel Aviv': [34.79, 32.08], Afula: [35.29, 32.61], 'Bet Shemesh': [34.99, 31.75], Arad: [35.21, 31.26] })) { assert.ok(has('Israel', p), k); assert.ok(!has('Palestine', p), k); }
  for (const [k, p] of Object.entries({ Bethlehem: [35.2038, 31.7049], 'Beit Jala': [35.1879, 31.7155], 'Abu Dis': [35.2617, 31.7622], 'Al Eizariya': [35.2692, 31.7708], Anata: [35.259, 31.8092], 'Ar Ram': [35.2342, 31.8495], 'Bir Nabala': [35.2036, 31.8508], Ramallah: [35.2042, 31.8996], Nablus: [35.26, 32.22], Hebron: [35.10, 31.53], Jenin: [35.30, 32.46], Qalqilya: [34.975, 32.19], Tulkarm: [35.03, 32.31], Jericho: [35.45, 31.86] })) { assert.ok(has('Palestine', p), k); assert.ok(!has('Israel', p), k); }
});

test('blend: the best local model counts as much as the global six, and is never dropped', () => {
  near(center([10, 0, 0, 0, 0, 0, 0], 3, [6, 1, 1, 1, 1, 1, 1]), 5); near(center([1, 1, 1, 1, 1, 1, 20], 3, [6, 1, 1, 1, 1, 1, 1]), 1);
  const s = [{ ...series('local', 10), w: 6 }, ...[0, 0, 0, 0, 0, 0].map((t, i) => series('g' + i, t))]; const B = blend(base(), s); near(B.h.temperature_2m[4], 5); near(B.d.temperature_2m_max[0], 5); near(opinions(s, t0).mid.temp, 5);
});
test('stations: which ones count, reading them, and the nudge', () => {
  const L = [['A', 'N', 'near', 31.8, 35.2, 700], ['B', 'N', 'low', 31.8, 35.21, 40], ['C', 'N', 'far', 32.6, 35.2, 700], ['D', 'N', 'next', 31.9, 35.2, 760], ['E', 'N', 'dateline', 0, -179.9, 0]];
  assert.deepEqual(nearby(L, 31.78, 35.21, 750).map(s => s.id), ['A', 'D']); assert.deepEqual(nearby(L, 0, 179.9, 0).map(s => s.id), ['E']); assert.equal(nice('BEN GURION/TEL-AVIV'), 'Ben Gurion/Tel-Aviv'); assert.equal(nice('McCall'), 'McCall');
  const ob = (f, m) => ({ last_ob: { utc_valid: new Date((t0 - m * 60) * 1e3).toISOString(), 'airtemp[F]': f, 'windspeed[kt]': 10 } }); near(reading(ob(50, 20), t0).temp, 10); near(reading(ob(50, 20), t0).wind, 5.144); assert.equal(reading(ob(50, 200), t0), null); assert.equal(reading(ob(null, 5), t0), null); assert.equal(reading(null, t0), null);
  assert.equal(correction([{ km: 10, temp: 30, model: 5, t: t0 }]), null); const c = correction([{ km: 10, temp: 13, model: 10, t: t0 }, { km: 20, temp: 13, model: 10, t: t0 - 60 }]); assert.ok(c.shift > 1.5 && c.shift < 3); assert.equal(c.t, t0);
  const D = { h: { time: Array.from({ length: 30 }, (_, i) => t0 + i * 3600), temperature_2m: Array(30).fill(10), apparent_temperature: Array(30).fill(8), dew_point_2m: Array(30).fill(9), relative_humidity_2m: Array(30).fill(93) } };
  const X = applyShift(D, { shift: -2, t: t0 }).h; near(X.temperature_2m[0], 8); near(X.apparent_temperature[0], 6); near(X.dew_point_2m[0], 8); near(X.relative_humidity_2m[0], 100); near(X.temperature_2m[5], 10 - 2 / Math.E); assert.equal(X.temperature_2m[13], 10); assert.equal(D.h.temperature_2m[0], 10);
});

test('natural events: merge, rank and cap', () => {
  const now = Date.now(), iso = h => new Date(now - h * 36e5).toISOString().slice(0, 19), f = (t, l, n, xy, h = 1) => ({ geometry: { type: 'Point', coordinates: xy }, properties: { eventtype: t, alertlevel: l, name: n, country: 'X', todate: iso(h), severitydata: { severity: 0, severityunit: '' } } });
  const g = parseGdacs({ features: [f('EQ', 'Red', 'q', [100, 0]), f('FL', 'Orange', 'Flood', [20, 5]), f('TC', 'Green', 'Cyclone', [130, 10]), f('TC', 'Green', 'old', [0, 10], 60), f('DR', 'Red', 'Drought', [0, 0])] }, now); assert.deepEqual(g.map(e => e.kind), ['quake', 'other', 'storm']); assert.ok(Math.abs(now - 36e5 - g[0].t) < 2000, 'times are UTC'); const fl = f('FL', 'Green', 'F', [1, 1], -20); fl.properties.datemodified = iso(5); near((now - parseGdacs({ features: [fl] }, now)[0].t) / 36e5, 5);
  const q = (mag, lon, h = 1) => ({ kind: 'quake', mag, lat: 0, lon, t: now - h * 36e5, title: 'M' + mag }), eo = [{ kind: 'storm', title: 'Same cyclone', lat: 11, lon: 131, t: now }, ...[1, 5000, 90].map(m => ({ kind: 'fire', title: 'fire' + m, mag: m, lat: 40, lon: -100, t: now })), { kind: 'other', cat: 'Sea and Lake Ice', lat: -60, lon: 0, t: now }];
  assert.equal(extra(g, eo).length, 1, 'the cyclone NASA already lists is not repeated'); const p = pickNatural([q(5, 100), q(6, 10), q(4.6, 50), q(3, 60)], eo, g, 6); assert.deepEqual(p.map(e => e.title), ['M5', 'Flood', 'M6', 'Same cyclone', 'fire5000']); assert.equal(p[0].level, 'Red');
  assert.equal(pickNatural([{ ...q(5, 0), tsunami: 0 }], [], [{ kind: 'tsunami', cat: 'Tsunami', title: 'T', lat: 0, lon: 50, t: now, level: 'Green' }]).map(e => e.title)[0], 'T');
});
test('US alerts: group, order, ignore ended and test messages', () => {
  const now = Date.now(), t = h => new Date(now + h * 36e5).toISOString(), a = (event, o = {}, geometry = null) => ({ geometry, properties: { event, areaDesc: 'A', status: 'Actual', messageType: 'Alert', expires: t(1), ends: null, sent: t(0), ...o } });
  const box = { type: 'Polygon', coordinates: [[[-90, 30], [-88, 30], [-88, 32], [-90, 32]]] }, r = parseAlerts({ features: [a('Tornado Warning', {}, box), a('Tornado Warning', {}, box), a('Tsunami Warning'), a('Tsunami Watch', { status: 'Test' }), a('Tsunami Advisory', { expires: t(-1) }), a('Flood Watch')] }, now);
  assert.deepEqual(r.map(x => [x.event, x.n, x.tsunami]), [['Tsunami Warning', 1, true], ['Tornado Warning', 2, false]]); near(r[1].lat, 31); near(r[1].lon, -89);
});

test('flight recorder: tells a crash from a goodbye', () => {
  let t = 1e12; const D = new Map(), disk = { put: (id, b) => D.set(id, JSON.parse(JSON.stringify(b))), del: id => D.delete(id) }, tab = () => { let v = null; return { get: () => v, set: x => { v = x; } }; };
  const start = (s, reload = false) => { const b = makeBox(s, disk, () => t); b.dead = b.recover([...D.values()], reload); return b; };
  const s = tab(), a = start(s); assert.equal(a.dead, null); a.note('x'); a.note('x'); t += 5000; a.note('y'); a.error('boom'); a.me.info = { zoom: 1 }; a.save();
  const b = start(s, true); assert.deepEqual(b.dead.log, [[0, 'x', 2], [5, 'y']]); const r = report(b.dead, { version: '1' }); assert.match(r, /boom/); assert.match(r, /ran for: 5 s/); assert.match(r, /x x2/);
  b.bye(); b.hide(true); assert.equal(D.size, 0, 'nothing is written after a goodbye'); const c = start(s, true); assert.equal(c.dead, null, 'a normal reload'); c.bye();
  const d = start(tab()); t += 60000; const e = start(tab()); assert.equal(e.dead, null, 'another open tab'); e.bye(); t += 200000; const f = start(tab()); assert.ok(f.dead, 'the whole browser went'); f.bye(); assert.equal(start(tab()).dead, null, 'reported once'); D.clear();
  const g = start(tab()); g.hide(true); t += 9e6; assert.equal(start(tab()).dead, null, 'asleep in the background');
});
