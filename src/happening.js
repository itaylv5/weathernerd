// Picks what is worth showing in the "Natural events" list. No DOM, no network.
import { km, ok } from './geo.js';

const HOUR = 36e5, utc = s => Date.parse(/Z|[+-]\d\d:\d\d$/.test(s) ? s : s + 'Z');
const TYPES = { TC: ['storm', 'Tropical cyclone'], FL: ['other', 'Flood'], VO: ['volcano', 'Volcano'], TS: ['tsunami', 'Tsunami'], EQ: ['quake', 'Earthquake'] };
// GDACS, the UN-backed disaster alert system. Wildfires and droughts are left to NASA's list, which has sizes.
export function parseGdacs(j, now = Date.now()) {
  return j.features.filter(f => f.geometry?.type === 'Point' && TYPES[f.properties.eventtype]).map(f => {
    const p = f.properties, [kind, cat] = TYPES[p.eventtype], s = p.severitydata || {};
    return { kind, cat, lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], title: String(p.name || cat).trim(), where: p.country || '', t: Math.min(...[p.todate, p.datemodified].filter(Boolean).map(utc)), // floods carry an end date that can lie ahead
      mag: s.severity > 0 && s.severityunit ? Math.round(s.severity * 10) / 10 : null, unit: s.severityunit || '', level: p.alertlevel, url: p.url?.report };
  }).filter(e => ok(e.lat) && ok(e.lon) && now - e.t < (e.kind === 'storm' ? 48 : 96) * HOUR);
}
// US National Weather Service alerts: tsunami alerts cover areas (no single point), the others come with a shape
const RANK = ['Tsunami Warning', 'Tsunami Watch', 'Tsunami Advisory', 'Tornado Warning', 'Extreme Wind Warning', 'Flash Flood Warning'];
export const ALERTS = RANK.join(',');
export function parseAlerts(j, now = Date.now()) {
  const G = new Map();
  for (const f of j.features) {
    const p = f.properties, r = RANK.indexOf(p.event); if (r < 0 || p.status !== 'Actual' || p.messageType === 'Cancel' || Date.parse(p.ends || p.expires) < now) continue;
    const g = G.get(p.event) || G.set(p.event, { event: p.event, rank: r, tsunami: r < 3, n: 0, areas: p.areaDesc, t: Date.parse(p.sent) }).get(p.event); g.n++;
    const ring = f.geometry?.type === 'Polygon' && f.geometry.coordinates[0]; if (ring && !ok(g.lat)) { g.lat = ring.reduce((s, c) => s + c[1], 0) / ring.length; g.lon = ring.reduce((s, c) => s + c[0], 0) / ring.length; g.areas = p.areaDesc; }
  }
  return [...G.values()].sort((a, b) => a.rank - b.rank);
}
const near = (a, b, d, h) => km(a.lat, a.lon, b.lat, b.lon) < d && Math.abs(a.t - b.t) < h * HOUR;
// NASA and GDACS both list cyclones and volcanoes: keep one of each
export const extra = (gdacs, eonet) => gdacs.filter(g => g.kind !== 'quake' && !eonet.some(e => e.kind === g.kind && near(e, g, g.kind === 'volcano' ? 60 : 700, 24 * 90)));
export function pickNatural(quakes, eonet, gdacs, max = 5, now = Date.now()) {
  const lift = e => e.level === 'Red' ? 60 : e.level === 'Orange' ? 30 : 0;
  const Q = quakes.map(q => { const g = gdacs.find(g => g.kind === 'quake' && near(q, g, 150, .3)); return { ...q, level: g?.level }; });
  const S = [...Q.map(e => [e.mag * 10 + lift(e) + (e.tsunami ? 15 : 0), e]), ...[...eonet, ...extra(gdacs, eonet)].map(e => [{ tsunami: 200, storm: 58, volcano: 45, fire: 34 }[e.kind] ?? (e.cat === 'Flood' || e.cat === 'Floods' ? 46 : 5), e]).map(([s, e]) => [s + lift(e) + (e.kind === 'fire' && ok(e.mag) ? Math.min(6, Math.log10(1 + e.mag)) : 0) + (e.kind === 'volcano' ? Math.max(0, 5 - (now - e.t) / (48 * HOUR)) : 0), e]).filter(([, e]) => now - e.t < (e.kind === 'volcano' ? 10 : 6) * 24 * HOUR)].filter(([s]) => s > 20).sort((a, b) => b[0] - a[0]);
  const n = {}, out = []; for (const [, e] of S) { const k = e.kind + (e.kind === 'other' ? e.cat : ''); if (out.length < max && (n[k] = (n[k] || 0) + 1) <= (e.kind === 'fire' || e.kind === 'volcano' ? 1 : 2)) out.push(e); }
  return out;
}
