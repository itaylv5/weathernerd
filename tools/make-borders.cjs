// Builds assets/borders-fix.json: accurate stretches that replace coarse ones in Natural Earth 50m.
// Source: OpenStreetMap contributors (ODbL), via the npm package @geo-maps/countries-land-250m (not a dependency: 80 MB).
//   npm i --prefix /some/folder @geo-maps/countries-land-250m && node tools/make-borders.cjs /some/folder
const fs = require('fs'), path = require('path'), w = require('world-atlas/countries-50m.json');
const M = JSON.parse(fs.readFileSync(path.join(process.argv[2], 'node_modules/@geo-maps/countries-land-250m/map.geo.json')));
const ring = a3 => { const g = M.features.find(f => f.properties.A3 === a3).geometry; return (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).map(p => p[0]).sort((a, b) => b.length - a.length)[0].slice(0, -1); };
const arc = i => { const { scale: [sx, sy], translate: [tx, ty] } = w.transform; let x = 0, y = 0; return w.arcs[i].map(d => [(x += d[0]) * sx + tx, (y += d[1]) * sy + ty]); };
const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), near = (r, p) => r.reduce((k, q, i) => d(q, p) < d(r[k], p) ? i : k, 0);
// the two ways round a ring; `side` picks the eastern (1) or the shorter one
function walk(r, a, b, side) { const go = s => { const o = []; for (let i = a; ; i = (i + s + r.length) % r.length) { o.push(r[i]); if (i === b) return o; } }, A = go(1), B = go(-1), west = l => Math.min(...l.map(p => p[0])); return side ? (west(A) > west(B) ? A : B) : A.length < B.length ? A : B; }
const round = l => l.map(p => p.map(v => +v.toFixed(4))), green = arc(1032), river = arc(985);
const fix = (r, old, from, to, side) => ({ via: old[old.indexOf(from) < old.indexOf(to) ? old.indexOf(from) + 1 : old.indexOf(to) + 1], path: [from, ...round(walk(r, near(r, from), near(r, to), side)), to] });
const mouth = river.reduce((k, p) => d(p, [35.553, 31.762]) < d(k, [35.553, 31.762]) ? p : k);
const out = [fix(ring('ISR'), green, green[0], green.at(-1)), fix(ring('PSE'), river, mouth, river.at(-1), 1)];
fs.writeFileSync(path.join(__dirname, '../assets/borders-fix.json'), JSON.stringify(out)); console.log(out.map(o => o.path.length), mouth);
