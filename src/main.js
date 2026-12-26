import * as THREE from 'three';
import { mesh as topoMesh } from 'topojson-client';
import world from 'world-atlas/countries-50m.json';

THREE.ColorManagement.enabled = false;
/* ───────── helpers ───────── */
const $ = id => document.getElementById(id);
const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const wrap = l => ((l + 540) % 360 + 360) % 360 - 180;
const pos = (lat, lon, r = 1, v = new THREE.Vector3()) => {
  const c = Math.cos(lat * D2R) * r;
  return v.set(c * Math.cos(lon * D2R), Math.sin(lat * D2R) * r, -c * Math.sin(lon * D2R));
};
const toLL = v => [Math.asin(clamp(v.y / v.length(), -1, 1)) * R2D, Math.atan2(-v.z, v.x) * R2D];
const km = (a, b, c, d) => {
  const s = Math.sin((c - a) * D2R / 2) ** 2 + Math.cos(a * D2R) * Math.cos(c * D2R) * Math.sin((d - b) * D2R / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(s)));
};
const bearing = (a, b, c, d) => {
  const y = Math.sin((d - b) * D2R) * Math.cos(c * D2R);
  const x = Math.cos(a * D2R) * Math.sin(c * D2R) - Math.sin(a * D2R) * Math.cos(c * D2R) * Math.cos((d - b) * D2R);
  return (Math.atan2(y, x) * R2D + 360) % 360;
};
const compass = d => ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'][Math.round(d / 22.5) % 16];
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('wn.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('wn.' + k, JSON.stringify(v)); } catch { } }
};
const reduced = matchMedia('(prefers-reduced-motion:reduce)').matches;
const small = () => innerWidth < 760;

/* ───────── units ───────── */
let imperial = store.get('imperial', /^(en-US|en-LR|my)/.test(navigator.language));
const ok = v => v !== null && v !== undefined && Number.isFinite(v);
const T = (c, u = true) => !ok(c) ? '–' : `${Math.round(imperial ? c * 1.8 + 32 : c)}°`.replace('-0°', '0°').replace('-', '−') + (u ? (imperial ? 'F' : 'C') : '');
const W = (ms, u = true) => !ok(ms) ? '–' : `${Math.round(imperial ? ms * 2.23694 : ms * 3.6)}${u ? (imperial ? ' mph' : ' km/h') : ''}`;
const P = mm => !ok(mm) ? '–' : imperial ? `${(mm / 25.4).toFixed(mm >= 254 ? 1 : 2)} in` : `${mm.toFixed(mm < 10 ? 1 : 0)} mm`;
const Sn = cm => !ok(cm) ? '–' : imperial ? `${(cm / 2.54).toFixed(1)} in` : `${cm.toFixed(cm < 10 ? 1 : 0)} cm`;
const Hg = m => !ok(m) ? '–' : imperial ? `${Math.round(m * 3.28084).toLocaleString()} ft` : `${Math.round(m).toLocaleString()} m`;
const Dist = k => imperial ? `${Math.round(k * .621371).toLocaleString()} mi` : `${Math.round(k).toLocaleString()} km`;
const Pr = h => !ok(h) ? '–' : imperial ? `${(h * .02953).toFixed(2)} inHg` : `${Math.round(h)} hPa`;

const WMO = { 0: 'Clear sky', 1: 'Mostly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Freezing fog', 51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle', 56: 'Freezing drizzle', 57: 'Heavy freezing drizzle', 61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 66: 'Freezing rain', 67: 'Heavy freezing rain', 71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 77: 'Snow grains', 80: 'Light showers', 81: 'Showers', 82: 'Violent showers', 85: 'Snow showers', 86: 'Heavy snow showers', 95: 'Thunderstorm', 96: 'Thunderstorm with hail', 99: 'Severe thunderstorm with hail' };
function icon(code, day = 1, s = 24) {
  const sun = '<circle cx="12" cy="12" r="4.6" fill="#ffd34d"/><g stroke="#ffd34d" stroke-width="1.8" stroke-linecap="round"><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/></g>';
  const moon = '<path d="M16.5 14.8A7 7 0 0 1 9.2 5.5a7 7 0 1 0 7.3 9.3z" fill="#e6e2c4"/>';
  const cl = (c = '#dcebea') => `<path d="M7 17.5a4 4 0 0 1-.3-8 5.4 5.4 0 0 1 10.3 1.2 3.5 3.5 0 0 1 .2 6.8z" fill="${c}"/>`;
  const up = g => `<g transform="translate(0 -4)">${g}</g>`;
  const drops = '<g stroke="#5cc4ff" stroke-width="1.8" stroke-linecap="round"><path d="M8.5 16.5l-1 3.5M12.5 16.5l-1 3.5M16.5 16.5l-1 3.5"/></g>';
  const flakes = '<g fill="#fff"><circle cx="8" cy="17" r="1.3"/><circle cx="12" cy="20" r="1.3"/><circle cx="16" cy="17" r="1.3"/></g>';
  let g;
  if (code <= 1) g = day ? sun : moon;
  else if (code === 2) g = `<g transform="translate(5 -3) scale(.8)">${day ? sun : moon}</g>${cl()}`;
  else if (code === 3) g = cl('#b9cfce');
  else if (code < 50) g = '<g stroke="#c9dcdb" stroke-width="2" stroke-linecap="round"><path d="M4 8h16M6 12h12M4 16h16"/></g>';
  else if (code >= 95) g = up(cl('#9fb8b9')) + '<path d="M12.5 12.5l-3.5 5h3l-1.2 4 4.4-5.6h-3l1.6-3.4z" fill="#ffd34d"/>';
  else if ((code >= 71 && code <= 77) || code === 85 || code === 86) g = up(cl()) + flakes;
  else g = up(cl('#b9cfce')) + drops;
  return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" aria-hidden="true">${g}</svg>`;
}

/* ───────── embedded assets ───────── */
const b64 = id => { const s = atob($(id).textContent.trim()); const a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a; };
let C = { n: 0 };
async function loadCities() {
  const st = new Blob([b64('cities')]).stream().pipeThrough(new DecompressionStream('gzip'));
  const rows = (await new Response(st).text()).split('\n'), n = rows.length;
  const o = { n, name: Array(n), lat: new Float32Array(n), lon: new Float32Array(n), cc: Array(n), pop: new Uint32Array(n), v: new Float32Array(n * 3) };
  const v = new THREE.Vector3();
  rows.forEach((r, i) => { const p = r.split('|'); o.name[i] = p[0]; o.lat[i] = p[1] / 100; o.lon[i] = p[2] / 100; o.cc[i] = p[3]; o.pop[i] = +p[4]; pos(o.lat[i], o.lon[i], 1, v).toArray(o.v, i * 3); });
  C = o;
}
const regionNames = (() => { try { return new Intl.DisplayNames(['en'], { type: 'region' }); } catch { return null; } })();
const country = cc => { try { return regionNames?.of(cc) || cc; } catch { return cc; } };
function nearestCity(lat, lon) {
  const p = pos(lat, lon); let b = -2, k = -1; const v = C.v;
  if (!C.n) return null;
  for (let i = 0; i < C.n; i++) { const d = v[i * 3] * p.x + v[i * 3 + 1] * p.y + v[i * 3 + 2] * p.z; if (d > b) { b = d; k = i; } }
  return { i: k, km: km(lat, lon, C.lat[k], C.lon[k]), dir: compass(bearing(C.lat[k], C.lon[k], lat, lon)) };
}
function placeName(lat, lon) {
  const n = nearestCity(lat, lon);
  if (!n) return { title: coord(lat, lon), sub: '' };
  if (n.km < 6) return { title: C.name[n.i], sub: country(C.cc[n.i]) };
  return { title: `${Dist(n.km)} ${n.dir} of ${C.name[n.i]}`, sub: n.km < 400 ? country(C.cc[n.i]) : 'Remote location' };
}
const coord = (a, o) => `${Math.abs(a).toFixed(2)}°${a >= 0 ? 'N' : 'S'} ${Math.abs(o).toFixed(2)}°${o >= 0 ? 'E' : 'W'}`;

/* ───────── network ───────── */
const feeds = {};
function feed(name, state, msg = '') { feeds[name] = { state, msg, t: Date.now() }; renderFeeds(); }
function renderFeeds() {
  $('feeds').innerHTML = Object.entries(feeds).map(([k, f]) => `<li class="${f.state}"><b>${esc(k)}</b><span>${f.state === 'ok' ? 'updated ' + new Date(f.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : esc(f.msg || 'loading')}</span></li>`).join('');
  const v = Object.values(feeds), bad = v.filter(f => f.state === 'bad');
  $('live').className = bad.length ? (bad.length === v.length ? 'bad' : 'part') : 'ok';
  $('live').textContent = bad.length ? `${v.filter(f => f.state === 'ok').length} of ${v.length} feeds live` : 'All feeds live';
  $('blocked').hidden = !(v.length >= 5 && bad.length === v.length);
}
async function getJSON(url, ms = 25000) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), ms);
  try {
    const r = await fetch(url, { signal: c.signal });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j || j.error) { const e = new Error(j?.reason || `HTTP ${r.status}`); e.status = r.status; throw e; }
    return j;
  } finally { clearTimeout(t); }
}
const day = () => new Date().toISOString().slice(0, 10);
const spent = () => { const b = store.get('budget', {}); return b.d === day() ? b.n : 0; };
const spend = n => store.set('budget', { d: day(), n: spent() + n });
const FC = 'https://api.open-meteo.com/v1/forecast?';

/* ───────── scene ───────── */
const canvas = $('globe');
let renderer;
try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }); }
catch (e) { $('nogl').hidden = false; throw e; }
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setClearColor(0x05232a);
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
const scene = new THREE.Scene();
const cam = new THREE.PerspectiveCamera(40, 1, .01, 20);
const maxAni = renderer.capabilities.getMaxAnisotropy();
const sun = { value: new THREE.Vector3(1, 0, 0) };
const tex = t => { t.colorSpace = THREE.NoColorSpace; t.anisotropy = maxAni; t.wrapS = THREE.RepeatWrapping; return t; };
const blank = () => { const c = document.createElement('canvas'); c.width = 2; c.height = 1; return tex(new THREE.CanvasTexture(c)); };
const VS = 'varying vec2 vUv;varying vec3 vP;void main(){vUv=uv;vP=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}';
const DAYF = 'float dayf(vec3 p){return smoothstep(-.12,.16,dot(p,sun));}';

const baseU = { day: { value: blank() }, night: { value: blank() }, sat: { value: blank() }, satOn: { value: 0 }, sun };
const globe = new THREE.Mesh(new THREE.SphereGeometry(1, 256, 128), new THREE.ShaderMaterial({
  uniforms: baseU, vertexShader: VS,
  fragmentShader: `uniform sampler2D day,night,sat;uniform float satOn;uniform vec3 sun;varying vec2 vUv;varying vec3 vP;${DAYF}
  void main(){vec3 d=texture2D(day,vUv).rgb*1.12;vec3 s=texture2D(sat,vUv).rgb;
  float have=step(.03,s.r+s.g+s.b);d=mix(d,mix(d*.55,s,have),satOn);
  float k=dayf(vP);vec3 n=texture2D(night,vUv).rgb;vec3 dark=d*vec3(.16,.23,.29)+n*n*vec3(1.9,1.6,1.1);
  gl_FragColor=vec4(mix(dark,d,k),1.);}` }));
scene.add(globe);
const halo = new THREE.Mesh(new THREE.SphereGeometry(1.022, 96, 48), new THREE.ShaderMaterial({
  side: THREE.BackSide, transparent: true, depthWrite: false, uniforms: { sun },
  vertexShader: 'varying vec3 n;varying vec3 w;void main(){n=normalize(normalMatrix*normal);w=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader: `varying vec3 n;varying vec3 w;uniform vec3 sun;${DAYF}void main(){float a=pow(clamp(-n.z*4.2,0.,1.),1.6);gl_FragColor=vec4(.55,.86,.92,a*(.12+.55*dayf(w)));}`
}));
scene.add(halo);

function overlay(r, order, extra = 'c.a*op') {
  const u = { map: { value: blank() }, op: { value: 1 }, sun };
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 256, 128), new THREE.ShaderMaterial({
    uniforms: u, transparent: true, depthWrite: false, vertexShader: VS,
    fragmentShader: `uniform sampler2D map;uniform float op;uniform vec3 sun;varying vec2 vUv;varying vec3 vP;${DAYF}void main(){vec4 c=texture2D(map,vUv);float a=${extra};if(a<.004)discard;gl_FragColor=vec4(c.rgb/max(c.a,.001),a);}`
  }));
  m.renderOrder = order; scene.add(m); m.u = u; return m;
}
const setTex = (m, cv) => { m.u.map.value.dispose(); const t = tex(new THREE.CanvasTexture(cv)); t.premultiplyAlpha = true; t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; m.u.map.value = t; };
const fieldM = overlay(1.0006, 50), radarM = overlay(1.0007, 52), auroraM = overlay(1.004, 54, 'c.a*op*(1.-dayf(vP)*.92)');
radarM.visible = auroraM.visible = false;

{ // borders
  const m = topoMesh(world, world.objects.countries), a = [], v = new THREE.Vector3();
  for (const l of m.coordinates) for (let i = 1; i < l.length; i++) { a.push(...pos(l[i - 1][1], l[i - 1][0], 1.0009, v).toArray(), ...pos(l[i][1], l[i][0], 1.0009, v).toArray()); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(a, 3));
  const s = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: .42, depthWrite: false })); s.renderOrder = 56; scene.add(s);
}
{ // stars
  const a = []; for (let i = 0; i < 900; i++) { const v = new THREE.Vector3().randomDirection().multiplyScalar(12); a.push(v.x, v.y, v.z); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(a, 3));
  scene.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0xbfe0dc, size: 1.3, sizeAttenuation: false, transparent: true, opacity: .55 })));
}
async function loadBase(id, u) {
  const bmp = await createImageBitmap(new Blob([b64(id)], { type: 'image/jpeg' }), { imageOrientation: 'flipY' });
  const t = tex(new THREE.Texture(bmp)); t.flipY = false; t.needsUpdate = true; u.value = t;
}

/* ───────── camera ───────── */
const view = { lat: 48, lon: 95, alt: 2.45 };
{ const s = store.get('view'); if (s && ok(s.lat) && ok(s.lon) && ok(s.alt)) Object.assign(view, s, { alt: Math.max(s.alt, .6) }); }
let fly = null, spin = [0, 0], shift = 0, viewDirty = 0;
const MINA = .006, MAXA = 6; if (innerWidth < innerHeight && view.alt === 2.45) view.alt = 4.6;
function place() {
  const r = 1 + view.alt;
  pos(view.lat, view.lon, r, cam.position); cam.up.set(0, 1, 0); cam.lookAt(0, 0, 0);
  cam.near = Math.max(view.alt * .3, .0015); cam.far = r + 13;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  cam.aspect = w / h;
  const s = Math.round(shift);
  small() ? cam.setViewOffset(w, h, 0, s, w, h) : cam.setViewOffset(w, h, s, Math.round(h * .055), w, h);
  cam.updateProjectionMatrix(); cam.updateMatrixWorld();
}
function flyTo(lat, lon, alt) {
  spin = [0, 0];
  const f = { a: { ...view }, lat, dlon: wrap(lon - view.lon), alt: alt ?? view.alt, t: 0 };
  const d = km(view.lat, view.lon, lat, lon) / 6371; f.hop = d * .55; f.dur = reduced ? .01 : clamp(.8 + d * .9, .8, 2.6); fly = f;
}
const ray = new THREE.Raycaster(), ball = new THREE.Sphere(new THREE.Vector3(), 1.0004), hitV = new THREE.Vector3(), ndc = new THREE.Vector2();
function pick(x, y) { ndc.set(x / canvas.clientWidth * 2 - 1, 1 - y / canvas.clientHeight * 2); ray.setFromCamera(ndc, cam); return ray.ray.intersectSphere(ball, hitV) ? toLL(hitV) : null; }
const prj = new THREE.Vector3();
function project(lat, lon, r = 1.001) {
  pos(lat, lon, r, prj); if (prj.dot(cam.position) < 1.0) return null;
  prj.project(cam); return [(prj.x + 1) / 2 * canvas.clientWidth, (1 - prj.y) / 2 * canvas.clientHeight];
}

const ptrs = new Map(); let moved = 0, pinch = 0;
const degPerPx = () => 2 * view.alt * Math.tan(20 * D2R) / canvas.clientHeight * R2D;
canvas.addEventListener('pointerdown', e => { canvas.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.offsetX, e.offsetY]); if (ptrs.size === 1) moved = 0; spin = [0, 0]; fly = null; pinch = 0; });
canvas.addEventListener('pointermove', e => {
  const p = ptrs.get(e.pointerId); if (!p) { hover(e); return; }
  const dx = e.offsetX - p[0], dy = e.offsetY - p[1]; p[0] = e.offsetX; p[1] = e.offsetY; moved += Math.abs(dx) + Math.abs(dy);
  if (ptrs.size === 2) { const [a, b] = [...ptrs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) view.alt = clamp(view.alt * pinch / d, MINA, MAXA); pinch = d; moved += 9; return; }
  const k = degPerPx(), l = dx * k / Math.max(.2, Math.cos(view.lat * D2R));
  view.lon = wrap(view.lon - l); view.lat = clamp(view.lat + dy * k, -88, 88); spin = [-l, dy * k];
});
const up = e => { if (!ptrs.delete(e.pointerId)) return; pinch = 0; if (e.type === 'pointerup' && moved < 6) click(e.offsetX, e.offsetY); else if (reduced) spin = [0, 0]; };
canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
canvas.addEventListener('wheel', e => { e.preventDefault(); fly = null; view.alt = clamp(view.alt * Math.exp(clamp(e.deltaY, -120, 120) * .0016), MINA, MAXA); }, { passive: false });
canvas.addEventListener('keydown', e => {
  const s = clamp(view.alt * 9, .05, 12), k = { ArrowLeft: [0, -s], ArrowRight: [0, s], ArrowUp: [s, 0], ArrowDown: [-s, 0] }[e.key];
  if (k) { view.lat = clamp(view.lat + k[0], -88, 88); view.lon = wrap(view.lon + k[1]); e.preventDefault(); }
  else if (e.key === '+' || e.key === '=') zoom(.7); else if (e.key === '-') zoom(1.4); else if (e.key === 'Enter') openPoint(view.lat, view.lon);
});
const zoom = f => { fly = null; flyTo(view.lat, view.lon, clamp(view.alt * f, MINA, MAXA)); };
$('zin').onclick = () => zoom(.5); $('zout').onclick = () => zoom(2);

/* ───────── satellite ground tiles when you zoom in ───────── */
const tiles = new Map(); let tileFail = 0;
const tileGroup = new THREE.Group(); scene.add(tileGroup);
const merc = y => Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * R2D;
const tileOp = { value: 0 };
function makeTile(z, x, y) {
  const n = 2 ** z, seg = z < 6 ? 24 : z < 9 ? 8 : 4, P3 = [], U = [], I = [], v = new THREE.Vector3();
  for (let j = 0; j <= seg; j++) for (let i = 0; i <= seg; i++) { pos(merc((y + j / seg) / n), (x + i / seg) / n * 360 - 180, 1.0003, v); P3.push(v.x, v.y, v.z); U.push(i / seg, 1 - j / seg); }
  for (let j = 0; j < seg; j++) for (let i = 0; i < seg; i++) { const a = j * (seg + 1) + i, b = a + seg + 1; I.push(a, b, a + 1, b, b + 1, a + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P3, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.setIndex(I);
  const o = { z, seen: 0, ok: false, mesh: null };
  const img = new Image(); img.crossOrigin = 'anonymous';
  img.onload = () => {
    if (!tiles.has(o.key)) return g.dispose();
    const t = new THREE.Texture(img); t.colorSpace = THREE.NoColorSpace; t.anisotropy = maxAni; t.needsUpdate = true;
    o.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { map: { value: t }, op: tileOp, sun }, vertexShader: VS, fragmentShader: `uniform sampler2D map;uniform float op;uniform vec3 sun;varying vec2 vUv;varying vec3 vP;${DAYF}void main(){vec3 c=texture2D(map,vUv).rgb*1.08;gl_FragColor=vec4(mix(c*vec3(.42,.5,.58),c,dayf(vP)),op);}` }));
    o.mesh.renderOrder = z; tileGroup.add(o.mesh); o.ok = true;
  };
  img.onerror = () => { tileFail++; o.ok = true; };
  img.src = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
  return o;
}
let tileTick = 0;
function updateTiles(now) {
  tileOp.value = clamp((1.15 - view.alt) / .3, 0, 1) * (baseU.satOn.value ? clamp((.3 - view.alt) / .1, 0, 1) : 1);
  tileGroup.visible = tileOp.value > 0;
  if (now - tileTick < 220 || tileFail > 40) return; tileTick = now;
  if (!tileGroup.visible) { if (tiles.size) { for (const [k, t] of tiles) dropTile(k, t); } return; }
  const px = 2 * view.alt * Math.tan(20 * D2R) / canvas.clientHeight;
  const z = clamp(Math.round(Math.log2(2 * Math.PI * Math.cos(clamp(view.lat, -80, 80) * D2R) / (256 * px))), 3, 13), n = 2 ** z;
  let pend = 0, need = 0;
  for (let j = 0; j <= 9; j++) for (let i = 0; i <= 14; i++) {
    const p = pick(i / 14 * canvas.clientWidth, j / 9 * canvas.clientHeight); if (!p || Math.abs(p[0]) > 85) continue;
    const x = Math.min(n - 1, Math.floor((p[1] + 180) / 360 * n)), s = Math.sin(p[0] * D2R), y = clamp(Math.floor((.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n), 0, n - 1), k = `${z}/${y}/${x}`;
    let t = tiles.get(k); if (!t) { t = makeTile(z, x, y); t.key = k; tiles.set(k, t); }
    if (t.seen !== now) { need++; if (!t.ok) pend++; } t.seen = now;
  }
  if (!pend) for (const [k, t] of tiles) if (t.seen !== now && (t.z !== z || tiles.size > 160)) dropTile(k, t);
}
function dropTile(k, t) { tiles.delete(k); if (t.mesh) { tileGroup.remove(t.mesh); t.mesh.geometry.dispose(); t.mesh.material.uniforms.map.value.dispose(); t.mesh.material.dispose(); } }

/* ───────── global forecast grid: 768 points, 72 hours ───────── */
const NX = 48, NY = 21, HRS = 72;
const GV = ['temperature_2m', 'precipitation', 'snowfall', 'wind_speed_10m', 'wind_direction_10m', 'cloud_cover', 'pressure_msl', 'relative_humidity_2m'];
const KEYS = ['t', 'p', 's', 'u', 'v', 'c', 'm', 'h', 'w'];
let grid = null; // {t0, at, f:{key:Float32Array(HRS*NY*NX)}}
const rowStep = j => { const a = Math.abs(-80 + 8 * j); return a <= 48 ? 1 : a <= 64 ? 2 : 4; };
function gridPts(ph) { const o = []; for (let j = 0; j < NY; j++) { const s = rowStep(j); for (let i = 0; i < NX; i += s) if ((i / s) % 2 === ph) o.push([j, i]); } return o; }
const idb = () => new Promise((r, x) => { const q = indexedDB.open('weathernerd', 1); q.onupgradeneeded = () => q.result.createObjectStore('k'); q.onsuccess = () => r(q.result); q.onerror = x; });
async function cacheGrid(g) { try { const d = await idb(); d.transaction('k', 'readwrite').objectStore('k').put(g, 'grid'); } catch { } }
async function readGrid() { try { const d = await idb(); return await new Promise((r, x) => { const q = d.transaction('k').objectStore('k').get('grid'); q.onsuccess = () => r(q.result); q.onerror = x; }); } catch { return null; } }
function fillGrid(raw) {
  const f = {}; for (const k of KEYS) {
    const s = raw.f[k], o = f[k] = new Float32Array(s);
    for (let h = 0; h < HRS; h++) for (let j = 0; j < NY; j++) {
      const b = (h * NY + j) * NX, have = []; for (let i = 0; i < NX; i++) if (!Number.isNaN(s[b + i])) have.push(i);
      if (!have.length) { for (let i = 0; i < NX; i++) o[b + i] = 0; continue; }
      for (let q = 0; q < have.length; q++) { const a = have[q], c = q + 1 < have.length ? have[q + 1] : have[0] + NX; for (let i = a + 1; i < c; i++) o[b + i % NX] = lerp(s[b + a], s[b + c % NX], (i - a) / (c - a)); }
    }
  } return { t0: raw.t0, at: raw.at, f };
}
async function fetchPhase(ph, raw) {
  const pts = gridPts(ph), B = 96, jobs = [];
  for (let k = 0; k < pts.length; k += B) jobs.push(pts.slice(k, k + B));
  await Promise.all(jobs.map(async b => {
    const r = await getJSON(FC + `latitude=${b.map(p => -80 + 8 * p[0])}&longitude=${b.map(p => -180 + 7.5 * p[1])}&hourly=${GV}&forecast_days=3&timeformat=unixtime&wind_speed_unit=ms`, 45000);
    spend(b.length); const L = Array.isArray(r) ? r : [r];
    L.forEach((d, q) => {
      const [j, i] = b[q], H = d.hourly; raw.t0 = H.time[0];
      for (let h = 0; h < HRS; h++) {
        const k = (h * NY + j) * NX + i, w = H.wind_speed_10m[h] ?? 0, a = (H.wind_direction_10m[h] ?? 0) * D2R, F = raw.f;
        F.t[k] = H.temperature_2m[h] ?? NaN; F.p[k] = H.precipitation[h] ?? 0; F.s[k] = H.snowfall[h] ?? 0; F.c[k] = H.cloud_cover[h] ?? 0; F.m[k] = H.pressure_msl[h] ?? 1013; F.h[k] = H.relative_humidity_2m[h] ?? 0;
        F.u[k] = -w * Math.sin(a); F.v[k] = -w * Math.cos(a); F.w[k] = w;
      }
    });
  }));
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
let gridBusy = false;
async function loadGrid() {
  if (gridBusy) return; gridBusy = true;
  try {
    if (!grid) { const c = await readGrid(); if (c?.f && Date.now() / 1e3 - c.t0 < 60 * 3600) { grid = fillGrid(c); feed('Global forecast', 'ok'); feeds['Global forecast'].t = c.at; renderFeeds(); drawField(); extremes(); if (Date.now() - c.at < 3 * 36e5 && c.full) return; } }
    if (!grid) feed('Global forecast', 'wait', 'loading 768 points');
    const raw = { t0: 0, at: Date.now(), full: false, f: {} }; for (const k of KEYS) raw.f[k] = new Float32Array(HRS * NY * NX).fill(NaN);
    await fetchPhase(0, raw); if (!grid || grid.t0 !== raw.t0 || Date.now() - grid.at > 3 * 36e5) { grid = fillGrid(raw); drawField(); extremes(); }
    feed('Global forecast', 'ok'); cacheGrid(raw);
    await sleep(62000); // stay inside the free per-minute allowance
    await fetchPhase(1, raw); raw.full = true; grid = fillGrid(raw); cacheGrid(raw); drawField(); extremes(); feed('Global forecast', 'ok');
  } catch (e) {
    if (!grid) { feed('Global forecast', 'bad', /limit/i.test(e.message) ? 'daily or minute limit reached, retrying' : 'not reachable, retrying'); $('extremes').innerHTML = '<p class="mute">Waiting for the global forecast. Clicking a place still works.</p>'; }
    setTimeout(loadGrid, /Daily/i.test(e.message) ? 36e5 : 70000);
  } finally { gridBusy = false; }
}
const nowH = () => clamp((Date.now() / 1e3 - grid.t0) / 3600 + offset, 0, HRS - 1.001);
const cr = (a, b, c, d, t) => b + .5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
function slice(key) { const h = nowH(), a = h | 0, f = h - a, s = grid.f[key], n = NX * NY, o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = lerp(s[a * n + i], s[(a + 1) * n + i], f); return o; }
function sample(s, lat, lon, smooth = true) {
  const y = clamp((lat + 80) / 8, 0, NY - 1), x = ((lon + 180) / 7.5 + NX) % NX, j = Math.min(y | 0, NY - 2), i = x | 0, fy = y - j, fx = x - i, m = k => (k + NX) % NX;
  if (!smooth) { const b = j * NX, d = b + NX, i1 = m(i + 1); return lerp(lerp(s[b + i], s[b + i1], fx), lerp(s[d + i], s[d + i1], fx), fy); }
  const r = q => { const b = clamp(q, 0, NY - 1) * NX; return cr(s[b + m(i - 1)], s[b + i], s[b + m(i + 1)], s[b + m(i + 2)], fx); };
  return cr(r(j - 1), r(j), r(j + 1), r(j + 2), fy);
}

/* ───────── colour layers ───────── */
const hex = h => [1, 3, 5].map(i => parseInt(h.substr(i, 2), 16));
const LAYERS = {
  temp: { name: 'Temperature', key: 't', f: v => T(v, false), unit: () => imperial ? '°F' : '°C', ticks: [-40, -20, 0, 20, 40], stops: [[-55, '#f5d9ff', .86], [-40, '#b57be0', .84], [-28, '#5a4fc4', .8], [-15, '#2f86d6', .74], [-4, '#58c5dc', .68], [0, '#d9f3ea', .6], [8, '#7ccf86', .6], [18, '#f2df5c', .64], [27, '#f59a3a', .7], [36, '#dc3f3c', .76], [46, '#7d1230', .84]] },
  rain: { name: 'Rain and snow', key: 'p', min: 0, f: v => imperial ? (v / 25.4).toFixed(2) : v, unit: () => imperial ? 'in/h' : 'mm/h', ticks: [.2, 1, 3, 8], stops: [[0, '#3aa7ff', 0], [.05, '#3aa7ff', 0], [.2, '#5cc4ff', .42], [1, '#2577f0', .72], [3, '#ffe04d', .84], [8, '#ff5a3c', .9], [20, '#c21d8a', .95]], scale: v => Math.sqrt(v) },
  wind: { name: 'Wind', key: 'w', min: 0, f: v => W(v, false), unit: () => imperial ? 'mph' : 'km/h', ticks: [5, 10, 17, 25], stops: [[0, '#0b4a5e', .25], [4, '#1c93a0', .5], [8, '#6fd08c', .62], [13, '#f4e05a', .72], [18, '#f58b3c', .8], [25, '#d8336a', .86], [35, '#f7d7ff', .92]] },
  cloud: { name: 'Cloud', key: 'c', min: 0, max: 100, f: v => v, unit: () => '%', ticks: [25, 50, 75, 100], stops: [[0, '#ffffff', 0], [30, '#ffffff', .12], [70, '#f4fbfb', .55], [100, '#ffffff', .86]] },
  press: { name: 'Pressure', key: 'm', f: v => imperial ? (v * .02953).toFixed(1) : v, unit: () => imperial ? 'inHg' : 'hPa', ticks: [970, 990, 1013, 1035], stops: [[955, '#7a1fa0', .85], [980, '#4668d8', .75], [1000, '#54b9cf', .6], [1013, '#eef3d6', .5], [1025, '#f3b54a', .66], [1050, '#c33b2d', .82]] },
  humid: { name: 'Humidity', key: 'h', min: 0, max: 100, f: v => v, unit: () => '%', ticks: [20, 40, 60, 80], stops: [[0, '#a8541c', .8], [30, '#e7b45a', .7], [55, '#eff0cf', .52], [75, '#5cc0b8', .64], [100, '#12578f', .82]] },
  none: { name: 'No color', key: null }
};
let layer = store.get('layer', 'temp'); if (!LAYERS[layer]) layer = 'temp';
function lut(L) {
  if (L.lut) return L.lut; const S = L.stops, a = S[0][0], b = S.at(-1)[0], g = L.scale || (v => v), A = g(a), B = g(b), n = 512, o = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) { const q = A + (B - A) * i / (n - 1); let k = 1; while (k < S.length - 1 && g(S[k][0]) < q) k++; const [v0, c0, a0] = S[k - 1], [v1, c1, a1] = S[k], t = clamp((q - g(v0)) / (g(v1) - g(v0)), 0, 1), x = hex(c0), y = hex(c1); for (let c = 0; c < 3; c++) o[i * 4 + c] = lerp(x[c], y[c], t); o[i * 4 + 3] = lerp(a0, a1, t) * 255; }
  return L.lut = { o, A, B, g, n };
}
const FW = 480, FH = 240, fcv = document.createElement('canvas'); fcv.width = FW; fcv.height = FH; const fctx = fcv.getContext('2d');
let windU = null, windV = null;
function drawField() {
  if (!grid) return; windU = slice('u'); windV = slice('v');
  const L = LAYERS[layer]; fieldM.visible = !!L.key; if (!L.key) return;
  const s = slice(L.key), l = lut(L), img = fctx.createImageData(FW, FH), D = img.data;
  for (let y = 0, q = 0; y < FH; y++) { const lat = 90 - (y + .5) / FH * 180; for (let x = 0; x < FW; x++, q += 4) { let v = sample(s, lat, -180 + (x + .5) / FW * 360); if (L.min !== undefined && v < L.min) v = L.min; if (L.max && v > L.max) v = L.max; const i = clamp(((l.g(v) - l.A) / (l.B - l.A) * (l.n - 1)) | 0, 0, l.n - 1) * 4; D[q] = l.o[i]; D[q + 1] = l.o[i + 1]; D[q + 2] = l.o[i + 2]; D[q + 3] = l.o[i + 3]; } }
  fctx.putImageData(img, 0, 0); setTex(fieldM, fcv);
}
function renderLegend() {
  const L = LAYERS[layer]; $('legend').hidden = !L.key; if (!L.key) return; const l = lut(L), st = [];
  for (let i = 0; i <= 24; i++) { const k = Math.round(i / 24 * (l.n - 1)) * 4; st.push(`rgba(${l.o[k]},${l.o[k + 1]},${l.o[k + 2]},${Math.max(.15, l.o[k + 3] / 255)}) ${(i / 24 * 100).toFixed(1)}%`); }
  $('legend').innerHTML = `<i style="background:linear-gradient(90deg,${st})"></i>` + L.ticks.map(t => `<span style="left:${(l.g(t) - l.A) / (l.B - l.A) * 100}%">${L.f(t)}</span>`).join('') + `<em>${L.unit()}</em>`;
}
$('layers').innerHTML = Object.entries(LAYERS).map(([k, l]) => `<button data-k="${k}" aria-pressed="${k === layer}">${l.name}</button>`).join('');
$('layers').onclick = e => { const k = e.target.dataset?.k; if (!k) return; layer = k; store.set('layer', k); for (const b of $('layers').children) b.setAttribute('aria-pressed', b.dataset.k === k); drawField(); renderLegend(); };

/* ───────── wind particles ───────── */
const NP = small() ? 1300 : 2800, TL = 9, pl = new Float32Array(NP * TL * 3), pa = new Float32Array(NP), lat_ = new Float32Array(NP), lon_ = new Float32Array(NP), pc = new Float32Array(NP);
const segN = NP * (TL - 1), wp = new Float32Array(segN * 6), wc = new Float32Array(segN * 2), wg = new THREE.BufferGeometry();
wg.setAttribute('position', new THREE.BufferAttribute(wp, 3).setUsage(THREE.DynamicDrawUsage)); wg.setAttribute('a', new THREE.BufferAttribute(wc, 1).setUsage(THREE.DynamicDrawUsage));
const windM = new THREE.LineSegments(wg, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, vertexShader: 'attribute float a;varying float A;void main(){A=a;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: 'varying float A;void main(){gl_FragColor=vec4(1.,1.,1.,A);}' }));
windM.frustumCulled = false; windM.renderOrder = 58; scene.add(windM);
const tv = new THREE.Vector3();
function spawn(i) {
  const r = Math.min(Math.acos(1 / (1 + view.alt)), view.alt * .9) * Math.sqrt(Math.random()) * R2D, a = Math.random() * 6.283, c0 = view.lat * D2R, d = r * D2R;
  const la = Math.asin(Math.sin(c0) * Math.cos(d) + Math.cos(c0) * Math.sin(d) * Math.cos(a));
  lat_[i] = la * R2D; lon_[i] = wrap(view.lon + Math.atan2(Math.sin(a) * Math.sin(d) * Math.cos(c0), Math.cos(d) - Math.sin(c0) * Math.sin(la)) * R2D);
  pa[i] = 40 + Math.random() * 70; pos(lat_[i], lon_[i], 1.0016, tv); for (let k = 0; k < TL; k++) tv.toArray(pl, (i * TL + k) * 3); pc[i] = 0;
}
let windOn = store.get('windOn', !reduced), partInit = false;
function stepWind(dt) {
  windM.visible = windOn && !!windU; if (!windM.visible) return;
  if (!partInit) { for (let i = 0; i < NP; i++) { spawn(i); pa[i] *= Math.random(); } partInit = true; }
  const k = .014 * Math.min(view.alt, 2.2) * dt * 60, cx = cam.position, lim = Math.cos(Math.min(Math.acos(1 / (1 + view.alt)), view.alt * 1.15 + .002)) * cx.length();
  const op = lerp(.28, .8, clamp((view.alt - .05) / .4, 0, 1));
  for (let i = 0, q = 0; i < NP; i++) {
    const u = sample(windU, lat_[i], lon_[i], false), v = sample(windV, lat_[i], lon_[i], false), sp = Math.hypot(u, v);
    lat_[i] += v * k; lon_[i] = wrap(lon_[i] + u * k / Math.max(.12, Math.cos(lat_[i] * D2R))); pa[i] -= dt * 60; pc[i] = Math.min(1, pc[i] + dt * 3);
    const b = i * TL * 3; pl.copyWithin(b + 3, b, b + (TL - 1) * 3); pos(lat_[i], lon_[i], 1.0016, tv);
    if (pa[i] < 0 || Math.abs(lat_[i]) > 87 || tv.x * cx.x + tv.y * cx.y + tv.z * cx.z < lim) { spawn(i); } else tv.toArray(pl, b);
    const A = op * clamp(.18 + sp / 15, 0, 1) * pc[i] * Math.min(1, pa[i] / 15);
    for (let s = 0; s < TL - 1; s++, q++) { const c = b + s * 3, w = q * 6; for (let m = 0; m < 6; m++) wp[w + m] = pl[c + m]; wc[q * 2] = A * (1 - s / (TL - 1)); wc[q * 2 + 1] = A * (1 - (s + 1) / (TL - 1)); }
  }
  wg.attributes.position.needsUpdate = wg.attributes.a.needsUpdate = true;
}

/* ───────── radar (measured rain, last 10 minutes) ───────── */
let radarOn = store.get('radar', true), radarT = 0;
async function loadRadar() {
  try {
    const j = await getJSON('https://api.rainviewer.com/public/weather-maps.json'), f = j.radar.past.at(-1); if (f.time === radarT) { feed('Rain radar', 'ok'); return; }
    const Z = 3, n = 8, S = 512, cv = document.createElement('canvas'); cv.width = cv.height = 4096; const x = cv.getContext('2d'); let good = 0;
    await Promise.all([...Array(64)].map((_, k) => new Promise(r => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => { x.drawImage(i, (k % n) * S, (k / n | 0) * S); good++; r(); }; i.onerror = r; i.src = `${j.host}${f.path}/512/${Z}/${k % n}/${k / n | 0}/2/1_1.png`; })));
    if (!good) throw 0;
    const eq = document.createElement('canvas'); eq.width = 4096; eq.height = 2048; const e = eq.getContext('2d'), my = la => { const s = Math.sin(la * D2R); return (.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 4096; };
    for (let y = 0; y < 2048; y++) { const a = 90 - y / 2048 * 180, b = 90 - (y + 1) / 2048 * 180; if (a > 85 || b < -85) continue; const p = my(a), q = my(b); e.drawImage(cv, 0, p, 4096, q - p, 0, y, 4096, 1); }
    setTex(radarM, eq); radarM.ready = true; radarT = f.time; feed('Rain radar', 'ok');
  } catch { feed('Rain radar', 'bad', 'not reachable'); }
}

/* ───────── aurora ───────── */
let kp = null, aur = null;
async function loadAurora() {
  try {
    const j = await getJSON('https://services.swpc.noaa.gov/json/ovation_aurora_latest.json');
    const cv = document.createElement('canvas'); cv.width = 360; cv.height = 181; const x = cv.getContext('2d'), im = x.createImageData(360, 181); aur = new Float32Array(360 * 181);
    for (const [lo, la, v] of j.coordinates) { const X = (lo + 180) % 360, Y = 90 - la, q = Y * 360 + X; aur[q] = v; const a = clamp((v - 3) / 40, 0, 1); im.data.set([lerp(60, 190, a), 255, lerp(150, 190, a), Math.sqrt(a) * 215], q * 4); }
    x.putImageData(im, 0, 0); setTex(auroraM, cv); auroraM.ready = true;
    const k = await getJSON('https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json'), l = k.at(-1); kp = +(l.Kp ?? l[1]); feed('Aurora', 'ok'); renderKinds();
  } catch { feed('Aurora', auroraM.ready ? 'ok' : 'bad', 'not reachable'); }
}

/* ───────── natural events ───────── */
const KIND = { quake: ['Earthquakes, 24 h', '#ff6fae'], storm: ['Tropical and severe storms', '#ffffff'], volcano: ['Volcanoes', '#ff4b33'], fire: ['Wildfires', '#ffa53d'], other: ['Floods, ice, dust and more', '#7ddcff'] };
const on = Object.assign({ quake: true, storm: true, volcano: true, fire: true, other: true, aurora: true }, store.get('on', {}));
let events = { quake: [], eonet: [] };
async function loadQuakes() {
  try {
    const j = await getJSON('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson');
    events.quake = j.features.filter(f => f.properties.type === 'earthquake').map(f => ({ kind: 'quake', lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], depth: f.geometry.coordinates[2], mag: f.properties.mag, title: `M${(+f.properties.mag).toFixed(1)} earthquake`, where: f.properties.place, t: f.properties.time, tsunami: f.properties.tsunami, felt: f.properties.felt, url: f.properties.url }));
    feed('Earthquakes', 'ok'); drawEvents();
  } catch { feed('Earthquakes', events.quake.length ? 'ok' : 'bad', 'not reachable'); }
}
async function loadEonet() {
  try {
    const q = u => getJSON('https://eonet.gsfc.nasa.gov/api/v3/events?status=open&' + u, 40000).then(j => j.events);
    const [a, b] = await Promise.all([q('category=severeStorms,volcanoes,floods,landslides,dustHaze,drought,snow,tempExtremes,seaLakeIce,waterColor&days=60&limit=300'), q('category=wildfires&days=14&limit=500')]);
    const cut = Date.now() - 6 * 864e5;
    events.eonet = [...a, ...b].map(e => {
      const c = e.categories[0]?.id, g = e.geometry.at(-1); let p = g.coordinates; if (g.type === 'Polygon') { const r = p[0]; p = [r.reduce((s, x) => s + x[0], 0) / r.length, r.reduce((s, x) => s + x[1], 0) / r.length]; }
      return { kind: { severeStorms: 'storm', volcanoes: 'volcano', wildfires: 'fire' }[c] || 'other', cat: e.categories[0]?.title, lat: p[1], lon: p[0], title: e.title, t: +new Date(g.date), mag: g.magnitudeValue, unit: g.magnitudeUnit, url: e.sources[0]?.url || e.link, track: e.geometry.filter(x => x.type === 'Point').map(x => x.coordinates) };
    }).filter(e => ok(e.lat) && ok(e.lon) && (e.kind !== 'storm' || e.t > cut));
    feed('NASA natural events', 'ok'); drawEvents();
  } catch { feed('NASA natural events', events.eonet.length ? 'ok' : 'bad', 'not reachable'); }
}
let evGroup = new THREE.Group(), evTime = { value: 0 }, shown = []; scene.add(evGroup);
const evMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, depthTest: false, uniforms: { time: evTime, dpr: { value: Math.min(devicePixelRatio, 2) } },
  vertexShader: 'attribute float size;attribute float pulse;attribute vec3 color;uniform float dpr;varying vec3 c;varying float p;varying float s;void main(){c=color;p=pulse;s=size;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_PointSize=size*(pulse>0.?3.:1.)*dpr;if(dot(position,cameraPosition)<1.)gl_Position=vec4(2.,2.,2.,1.);}',
  fragmentShader: 'uniform float time;varying vec3 c;varying float p;varying float s;void main(){float d=length(gl_PointCoord-.5)*2.;float core=p>0.?1./3.:1.;float a=smoothstep(core,core*.82,d);float rim=smoothstep(core*.62,core*.8,d)*a;vec3 k=mix(c,vec3(.02,.1,.12),rim*.75);if(p>0.){float t=fract(time*.45+p);float r=smoothstep(.09,0.,abs(d-mix(.3,1.,t)))*(1.-t);a=max(a,r*.9);if(d>core)k=c;}if(a<.02)discard;gl_FragColor=vec4(k,a);}'
});
function drawEvents() {
  evGroup.traverse(o => o.geometry?.dispose()); evGroup.clear();
  shown = [...events.eonet.filter(e => e.kind === 'fire'), ...events.eonet.filter(e => e.kind !== 'fire'), ...events.quake].filter(e => on[e.kind]);
  const P3 = [], S = [], K = [], Q = [], v = new THREE.Vector3();
  shown.forEach((e, i) => { pos(e.lat, e.lon, 1.0022, v); P3.push(v.x, v.y, v.z); K.push(...hex(KIND[e.kind][1]).map(x => x / 255)); e.size = e.kind === 'quake' ? 6 + Math.max(0, e.mag - 2.5) * 4 : { storm: 15, volcano: 11, fire: 6, other: 9 }[e.kind]; S.push(e.size); Q.push(!reduced && (e.kind === 'storm' || (e.kind === 'quake' && e.mag >= 4.5)) ? .01 + (i * .37) % 1 : 0); });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P3, 3)); g.setAttribute('size', new THREE.Float32BufferAttribute(S, 1)); g.setAttribute('color', new THREE.Float32BufferAttribute(K, 3)); g.setAttribute('pulse', new THREE.Float32BufferAttribute(Q, 1));
  const p = new THREE.Points(g, evMat); p.renderOrder = 62; evGroup.add(p);
  const L = []; for (const e of shown) if (e.kind === 'storm' && e.track.length > 1) for (let i = 1; i < e.track.length; i++) L.push(...pos(e.track[i - 1][1], e.track[i - 1][0], 1.002, v).toArray(), ...pos(e.track[i][1], e.track[i][0], 1.002, v).toArray());
  if (L.length) { const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(L, 3)); const l = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: .9 })); l.renderOrder = 61; evGroup.add(l); }
  renderKinds(); labelsDirty = true;
}
function renderKinds() {
  const n = k => k === 'quake' ? events.quake.length : events.eonet.filter(e => e.kind === k).length;
  $('kinds').innerHTML = Object.entries(KIND).map(([k, [name, col]]) => `<label><input type="checkbox" data-k="${k}" ${on[k] ? 'checked' : ''}><i style="background:${col}"></i>${name}<b>${n(k) || '–'}</b></label>`).join('')
    + `<label><input type="checkbox" data-k="aurora" ${on.aurora ? 'checked' : ''}><i style="background:#5cffa5"></i>Aurora<b>${ok(kp) ? 'Kp ' + kp.toFixed(1) : '–'}</b></label>`
    + `<label><input type="checkbox" data-k="radar" ${radarOn ? 'checked' : ''}><i style="background:#3aa7ff"></i>Rain radar<b>${radarT ? new Date(radarT * 1e3).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '–'}</b></label>`
    + `<label><input type="checkbox" data-k="wind" ${windOn ? 'checked' : ''}><i style="background:#dff"></i>Moving wind<b></b></label>`
    + `<label><input type="checkbox" data-k="sat" ${baseU.satOn.value ? 'checked' : ''}><i style="background:#c9a36a"></i>Yesterday from orbit<b></b></label>`;
}
$('kinds').onchange = e => {
  const k = e.target.dataset.k, v = e.target.checked;
  if (k === 'radar') store.set('radar', radarOn = v); else if (k === 'wind') store.set('windOn', windOn = v); else if (k === 'sat') satellite(v); else { on[k] = v; store.set('on', on); if (k !== 'aurora') drawEvents(); }
};
async function satellite(v) {
  if (!v) { baseU.satOn.value = 0; return; }
  if (!baseU.sat.ready) {
    toast('Loading yesterday’s satellite picture');
    const d = new Date(Date.now() - 864e5).toISOString().slice(0, 10), i = new Image(); i.crossOrigin = 'anonymous';
    i.src = `https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.1.1&LAYERS=VIIRS_NOAA20_CorrectedReflectance_TrueColor&SRS=EPSG:4326&BBOX=-180,-90,180,90&WIDTH=4096&HEIGHT=2048&FORMAT=image/jpeg&TIME=${d}`;
    try { await i.decode(); } catch { toast('NASA’s satellite picture is not reachable right now'); renderKinds(); return; }
    const t = tex(new THREE.Texture(i)); t.needsUpdate = true; baseU.sat.value = t; baseU.sat.ready = true;
  }
  baseU.satOn.value = 1; if (layer !== 'none') $('layers').querySelector('[data-k=none]').click(); renderKinds(); toast('Real picture from the NOAA-20 satellite. The dark cap near the pole is polar night.');
}
function eventAt(x, y) { let b = null, bd = 1e9; for (const e of shown) { const p = project(e.lat, e.lon, 1.0022); if (!p) continue; const d = Math.hypot(p[0] - x, p[1] - y); if (d < Math.max(10, e.size * .8) && d < bd) { b = e; bd = d; } } return b; }
let hv = 0;
function hover(e) { const n = performance.now(); if (n - hv < 50 || e.pointerType === 'touch') return; hv = n; const ev = eventAt(e.offsetX, e.offsetY), t = $('tip'); canvas.style.cursor = ev ? 'pointer' : 'crosshair'; t.hidden = !ev; if (ev) { t.textContent = `${ev.title}${ev.where ? ', ' + ev.where : ''}`; t.style.transform = `translate(${Math.min(e.offsetX + 14, innerWidth - 270)}px,${e.offsetY + 14}px)`; } }
function click(x, y) { const ev = eventAt(x, y); if (ev) return openPoint(ev.lat, ev.lon, { event: ev }); const p = pick(x, y); if (p) openPoint(p[0], p[1]); }

/* ───────── world extremes ───────── */
function extremes() {
  if (!grid) return; const X = {}; const S = { t: slice('t'), w: slice('w'), p: slice('p') };
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i += rowStep(j)) { const k = j * NX + i, L = [-80 + 8 * j, -180 + 7.5 * i]; const c = (n, v, d) => { if (!X[n] || v * d > X[n].v * d) X[n] = { v, L }; }; c('Hottest', S.t[k], 1); c('Coldest', S.t[k], -1); c('Windiest', S.w[k], 1); c('Wettest', S.p[k], 1); }
  const fm = { Hottest: T, Coldest: T, Windiest: W, Wettest: v => P(v) + '/h' };
  $('extremes').innerHTML = Object.entries(X).map(([n, x]) => { const p = placeName(...x.L); return `<button data-l="${x.L}"><span>${n}</span><b>${fm[n](x.v)}</b><small>${esc(p.title)}</small></button>`; }).join('');
}
$('extremes').onclick = e => { const b = e.target.closest('button'); if (b) { const [a, o] = b.dataset.l.split(',').map(Number); flyTo(a, o, .7); openPoint(a, o); } };

/* ───────── city labels with live temperatures ───────── */
let labelsDirty = true, lastLab = 0, labs = []; const tempC = new Map(); let tBusy = false;
function updateLabels(now) {
  if (labelsDirty && now - lastLab > 260) { labelsDirty = false; lastLab = now; layoutLabels(); }
  for (const l of labs) { const p = project(l.lat, l.lon); if (!p) { l.el.style.opacity = 0; l.el.style.pointerEvents = 'none'; continue; } l.el.style.opacity = 1; l.el.style.pointerEvents = ''; l.el.style.transform = `translate(${p[0].toFixed(1)}px,${p[1].toFixed(1)}px)`; }
}
function layoutLabels() {
  const w = canvas.clientWidth, h = canvas.clientHeight, max = small() ? 12 : 30, boxes = [], out = [];
  const add = (l, W2) => { const p = project(l.lat, l.lon); if (!p || p[0] < 8 || p[1] < 8 || p[0] > w - 20 || p[1] > h - 20) return false; const b = [p[0] - 8, p[1] - 14, p[0] + W2, p[1] + 14]; for (const q of boxes) if (b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1]) return false; boxes.push(b); out.push(l); return true; };
  if (sel) add({ ...sel, id: 'sel', cls: 'sel', html: '<i></i>' }, 12);
  for (const e of shown) if (e.kind === 'storm' || (e.kind === 'volcano' && view.alt < 1.2)) add({ lat: e.lat, lon: e.lon, id: 'e' + e.title, cls: 'ev', ev: e, html: `<span>${esc(e.title)}</span>` }, 20 + e.title.length * 7);
  const c = cam.position.clone().normalize(), R = Math.min(Math.acos(1 / (1 + view.alt)) * .93, view.alt * 1.3 * Math.max(1, cam.aspect)), lim = Math.cos(R); let n = 0; const lim2 = view.alt > 1.2 ? 700 : view.alt > .3 ? 9000 : C.n;
  for (let i = 0; i < lim2 && i < C.n && n < max; i++) { if (C.v[i * 3] * c.x + C.v[i * 3 + 1] * c.y + C.v[i * 3 + 2] * c.z < lim) continue; const t = tempC.get(i); if (add({ lat: C.lat[i], lon: C.lon[i], id: 'c' + i, i, cls: 'city', html: `<i></i><span>${esc(C.name[i])}${t ? ` <b>${T(t.v, false)}</b>` : ''}</span>` }, 62 + C.name[i].length * 7)) n++; }
  const old = new Map(labs.map(l => [l.id, l]));
  labs = out.map(l => { const o = old.get(l.id); if (o) { old.delete(l.id); l.el = o.el; if (o.html !== l.html) l.el.innerHTML = l.html; } else { l.el = document.createElement(l.cls === 'sel' ? 'div' : 'button'); l.el.className = 'lab ' + l.cls; l.el.tabIndex = -1; l.el.innerHTML = l.html; $('labels').append(l.el); } l.el.onclick = l.ev ? () => openPoint(l.lat, l.lon, { event: l.ev }) : l.i !== undefined ? () => openPoint(l.lat, l.lon, { title: C.name[l.i], sub: country(C.cc[l.i]) }) : null; return l; });
  for (const o of old.values()) o.el.remove();
  clearTimeout(layoutLabels.t); layoutLabels.t = setTimeout(cityTemps, 900);
}
async function cityTemps() {
  if (tBusy || offset || spent() > 8200) return; const now = Date.now(), want = labs.filter(l => l.i !== undefined && !(now - tempC.get(l.i)?.at < 36e5)).map(l => l.i); if (!want.length) return; tBusy = true;
  try { const r = await getJSON(FC + `latitude=${want.map(i => C.lat[i])}&longitude=${want.map(i => C.lon[i])}&current=temperature_2m`), L = Array.isArray(r) ? r : [r]; spend(want.length); L.forEach((d, q) => tempC.set(want[q], { v: d.current.temperature_2m, at: now })); labelsDirty = true; }
  catch { await sleep(60000); } finally { tBusy = false; }
}

/* ───────── one place, everything ───────── */
let sel = null, data = null, reqN = 0;
const HV = 'temperature_2m,apparent_temperature,relative_humidity_2m,dew_point_2m,precipitation,precipitation_probability,snowfall,weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m,visibility,cape,freezing_level_height,snow_depth,uv_index,is_day,soil_temperature_0cm,wind_speed_180m,shortwave_radiation'.split(',');
const DV = 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,snowfall_sum,wind_speed_10m_max,wind_gusts_10m_max,wind_direction_10m_dominant,sunrise,sunset,uv_index_max'.split(',');
async function openPoint(lat, lon, o = {}) {
  lon = wrap(lon); const n = ++reqN, nm = o.title ? { title: o.title, sub: o.sub || '' } : placeName(lat, lon);
  sel = { lat, lon, ...nm, event: o.event }; data = null; labelsDirty = true; document.body.classList.add('open'); $('panel').hidden = false; $('panel').scrollTop = 0; $('side').classList.remove('show');
  try { history.replaceState(null, '', `#${lat.toFixed(3)},${lon.toFixed(3)}`); } catch { }
  if (o.fly) flyTo(lat, lon, o.fly); renderPanel(); await loadPoint(n);
}
async function loadPoint(n = reqN) {
  const s = sel; if (!s) return; const q = `latitude=${s.lat.toFixed(4)}&longitude=${s.lon.toFixed(4)}`;
  const om = u => getJSON(u, 15000).catch(() => null);
  const main = getJSON(FC + `${q}&current=${HV.slice(0, 13).filter(x => x !== 'precipitation_probability')},is_day&hourly=${HV}&daily=${DV}&forecast_days=10&past_days=1&timezone=auto&timeformat=unixtime&wind_speed_unit=ms`, 20000).then(d => { spend(3); return norm(d); }).catch(() => metno(s));
  const extra = Promise.all([om(`https://air-quality-api.open-meteo.com/v1/air-quality?${q}&current=us_aqi,pm2_5,pm10,dust,ozone,nitrogen_dioxide`), om(`https://marine-api.open-meteo.com/v1/marine?${q}&current=wave_height,wave_period,wave_direction,sea_surface_temperature,ocean_current_velocity`)]);
  try { const d = await main; if (n !== reqN) return; data = d; feed('Place forecasts', 'ok'); renderPanel(); }
  catch { if (n !== reqN) return; if (!data) { data = { fail: 1 }; renderPanel(); } feed('Place forecasts', 'bad', 'not reachable'); return; }
  const [a, m] = await extra; if (n !== reqN || !data) return; data.air = a?.current; data.sea = ok(m?.current?.wave_height) ? m.current : null; renderPanel();
}
const norm = d => ({ src: 'Open-Meteo', off: d.utc_offset_seconds, tz: d.timezone_abbreviation, elev: d.elevation, cur: d.current, h: d.hourly, d: d.daily, at: Date.now() });
// fallback forecast from the Norwegian Meteorological Institute, reshaped to the same fields
async function metno(s) {
  const j = await getJSON(`https://api.met.no/weatherapi/locationforecast/2.0/complete?lat=${s.lat.toFixed(4)}&lon=${s.lon.toFixed(4)}`, 20000), ts = j.properties.timeseries, off = Math.round(s.lon / 15) * 3600;
  const code = (y = '') => /thunder/.test(y) ? 95 : /snow|sleet/.test(y) ? (/heavy/.test(y) ? 75 : /light/.test(y) ? 71 : 73) : /rain/.test(y) ? (/heavy/.test(y) ? 65 : /light/.test(y) ? 61 : 63) : /fog/.test(y) ? 45 : /partly/.test(y) ? 2 : /cloudy/.test(y) ? 3 : /fair/.test(y) ? 1 : 0;
  const h = { time: [] }; for (const v of HV) h[v] = []; let end = 0;
  for (const p of ts) {
    const t = Date.parse(p.time) / 1e3, i = p.data.instant.details, nx = p.data.next_1_hours || p.data.next_6_hours, span = p.data.next_1_hours ? 1 : 6; if (!nx) break;
    for (let k = 0; k < span; k++) { const tt = t + k * 3600; if (tt < end) continue; end = tt + 3600; h.time.push(tt); const T0 = i.air_temperature, w = i.wind_speed, mm = (nx.details.precipitation_amount || 0) / span, c = code(nx.summary.symbol_code), sd = pos(s.lat, s.lon).dot(sunAt(tt * 1e3));
      const row = { temperature_2m: T0, apparent_temperature: feels(T0, w, i.relative_humidity), relative_humidity_2m: i.relative_humidity, dew_point_2m: i.dew_point_temperature, precipitation: mm, precipitation_probability: nx.details.probability_of_precipitation, snowfall: c >= 71 && c <= 77 ? mm * .7 : 0, weather_code: c, cloud_cover: i.cloud_area_fraction, pressure_msl: i.air_pressure_at_sea_level, wind_speed_10m: w, wind_direction_10m: i.wind_from_direction, wind_gusts_10m: i.wind_speed_of_gust, uv_index: i.ultraviolet_index_clear_sky, is_day: sd > -.0145 ? 1 : 0 };
      for (const v of HV) h[v].push(row[v] ?? null); }
  }
  const d = { time: [] }; for (const v of DV) d[v] = []; const G = new Map(); h.time.forEach((t, i) => { const k = Math.floor((t + off) / 86400); (G.get(k) || G.set(k, []).get(k)).push(i); });
  for (const [k, I] of G) { const g = v => I.map(i => h[v][i]).filter(ok), mx = v => g(v).length ? Math.max(...g(v)) : null, sm = v => g(v).reduce((a, b) => a + b, 0); d.time.push(k * 86400 - off); d.weather_code.push(mx('weather_code')); d.temperature_2m_max.push(mx('temperature_2m')); d.temperature_2m_min.push(Math.min(...g('temperature_2m'))); d.precipitation_sum.push(sm('precipitation')); d.precipitation_probability_max.push(mx('precipitation_probability')); d.snowfall_sum.push(sm('snowfall')); d.wind_speed_10m_max.push(mx('wind_speed_10m')); d.wind_gusts_10m_max.push(mx('wind_gusts_10m')); d.wind_direction_10m_dominant.push(null); d.sunrise.push(null); d.sunset.push(null); d.uv_index_max.push(mx('uv_index')); }
  const cur = {}; for (const v of HV) cur[v] = h[v][0]; cur.time = h.time[0];
  return { src: 'MET Norway', off, tz: 'approx. local time', elev: j.geometry.coordinates[2], cur, h, d, at: Date.now() };
}
const chill = (t, w) => t <= 10 && w * 3.6 > 4.8 ? 13.12 + .6215 * t - 11.37 * (w * 3.6) ** .16 + .3965 * t * (w * 3.6) ** .16 : t;
const feels = (t, w, rh) => t <= 10 ? chill(t, w) : t + .33 * (rh / 100 * 6.105 * Math.exp(17.27 * t / (237.7 + t))) - .7 * w - 4;
const lt = (t, off, o) => new Date((t + off) * 1e3).toLocaleString([], { timeZone: 'UTC', ...o });
const hm = { hour: 'numeric', minute: '2-digit' };
function moon() { const p = ((Date.now() / 864e5 - 10962.76) / 29.530588853 % 1 + 1) % 1; return `${['New moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous', 'Full moon', 'Waning gibbous', 'Last quarter', 'Waning crescent'][Math.round(p * 8) % 8]}, ${Math.round((1 - Math.cos(p * 2 * Math.PI)) * 50)}% lit`; }
function hourIndex(h, t) { let i = h.time.findIndex(x => x > t) - 1; return i < 0 ? (h.time[0] > t ? 0 : h.time.length - 1) : i; }
const aqiWord = a => a <= 50 ? 'good' : a <= 100 ? 'moderate' : a <= 150 ? 'poor for sensitive people' : a <= 200 ? 'unhealthy' : a <= 300 ? 'very unhealthy' : 'hazardous';

function notes(D, i, x) {
  const h = D.h, N = [], dp = i >= 3 ? h.pressure_msl[i] - h.pressure_msl[i - 3] : null, nx = (k, n) => h[k].slice(i, i + n).filter(ok), wc = chill(x.temperature_2m, x.wind_speed_10m);
  if (wc <= -48) N.push('Exposed skin can freeze in under 5 minutes in this wind chill.'); else if (wc <= -39) N.push('Exposed skin can freeze in about 5 to 10 minutes in this wind chill.'); else if (wc <= -27) N.push('Exposed skin can freeze in 10 to 30 minutes in this wind chill.');
  if (ok(dp) && dp <= -3) N.push(`Pressure has dropped ${Pr(-dp)} in 3 hours. That is a fast fall, usually a front or low moving in.`); else if (ok(dp) && dp >= 3) N.push(`Pressure is up ${Pr(dp)} in 3 hours, so conditions are usually settling.`);
  const cp = Math.max(0, ...nx('cape', 24)); if (cp >= 1000) N.push(`CAPE peaks at ${Math.round(cp)} J/kg in the next 24 hours, enough energy for ${cp > 2500 ? 'severe ' : ''}thunderstorms if something triggers them.`);
  const g = Math.max(0, ...nx('wind_gusts_10m', 24)); if (g > 20) N.push(`Gusts could reach ${W(g)} in the next 24 hours.`);
  const sn = nx('snowfall', 24).reduce((a, b) => a + b, 0), r = nx('precipitation', 24).reduce((a, b) => a + b, 0); if (sn >= 2) N.push(`About ${Sn(sn)} of new snow in the next 24 hours.`); else if (r >= 10) N.push(`About ${P(r)} of rain in the next 24 hours.`); else if (r < .1) N.push('Dry for the next 24 hours.');
  const t = nx('temperature_2m', 24); if (t.length > 20) { const d = t.at(-1) - t[0]; if (Math.abs(d) >= 8) N.push(`${d > 0 ? 'Warmer' : 'Colder'} this time tomorrow by ${Math.round(Math.abs(d) * (imperial ? 1.8 : 1))}°.`); }
  if (aur) { const v = aur[clamp(90 - Math.round(sel.lat), 0, 180) * 360 + Math.round(sel.lon + 180) % 360]; if (v >= 10 && !x.is_day) N.push(`Aurora chance overhead is about ${Math.round(v)}%${x.cloud_cover < 40 ? ', and the sky is mostly clear' : ', but clouds are in the way'}.`); }
  return N.slice(0, 4);
}
function renderPanel() {
  const p = $('body'), s = sel; if (!s) return; const e = s.event;
  const evH = e ? `<section class="event"><b>${esc(e.title)}</b><p>${e.kind === 'quake' ? `${esc(e.where)}. ${Dist(e.depth)} deep, ${ago(e.t)}.${e.felt ? ` ${e.felt} people reported feeling it.` : ''}${e.tsunami ? ' Flagged for possible tsunami: check official warnings.' : ''}` : `${esc(e.cat)}, last update ${ago(e.t)}.${ok(e.mag) ? ` Reported size ${(+e.mag).toLocaleString()} ${esc(e.unit)}.` : ''}`}</p>${/^https?:/.test(e.url) ? `<a href="${esc(e.url)}" target="_blank" rel="noopener">Official report</a>` : ''}</section>` : '';
  const head = `<h1>${esc(s.title)}</h1><p class="where">${esc(s.sub)}${s.sub ? '<br>' : ''}${coord(s.lat, s.lon)}${data?.elev !== undefined ? `, ${Hg(data.elev)} elevation` : ''}</p>`;
  if (!data) { p.innerHTML = head + evH + '<p class="mute loading">Getting the forecast for this exact spot</p>'; return; }
  if (data.fail) { p.innerHTML = head + evH + '<p>No forecast service answered for this spot. Check your connection, then try again.</p><button id="retry" class="btn">Try again</button>'; $('retry').onclick = () => { data = null; renderPanel(); loadPoint(); }; return; }
  const D = data, h = D.h, now = Date.now() / 1e3 + offset * 3600, i = hourIndex(h, now), x = {}; for (const v of HV) x[v] = h[v][i]; if (!offset) for (const v in D.cur) if (ok(D.cur[v]) && v in x) x[v] = D.cur[v];
  const di = Math.max(0, D.d.time.findIndex((t, k) => now >= t && (k === D.d.time.length - 1 || now < D.d.time[k + 1]))), dp = i >= 3 ? h.pressure_msl[i] - h.pressure_msl[i - 3] : null;
  const st = []; const a = (k, v, n = '') => { if (v !== '–' && v !== null && v !== undefined) st.push(`<div><dt>${k}</dt><dd>${v}${n ? `<small>${n}</small>` : ''}</dd></div>`); };
  a('Humidity', ok(x.relative_humidity_2m) ? Math.round(x.relative_humidity_2m) + '%' : '–', `dew point ${T(x.dew_point_2m)}`);
  a('Pressure', Pr(x.pressure_msl), ok(dp) ? (Math.abs(dp) < 1 ? 'steady' : dp > 0 ? 'rising' : 'falling') : '');
  a('Cloud cover', ok(x.cloud_cover) ? Math.round(x.cloud_cover) + '%' : '–');
  a('Visibility', ok(x.visibility) ? Dist(x.visibility / 1000) : '–');
  a('Rain or snow this hour', P(x.precipitation), ok(x.precipitation_probability) ? `${x.precipitation_probability}% chance` : '');
  a('Snow on the ground', ok(x.snow_depth) ? Sn(x.snow_depth * 100) : '–');
  a('Freezing level', Hg(x.freezing_level_height), 'altitude where air hits 0°C');
  a('Ground surface', T(x.soil_temperature_0cm));
  a('Storm energy (CAPE)', ok(x.cape) ? Math.round(x.cape) + ' J/kg' : '–', ok(x.cape) ? (x.cape < 300 ? 'stable' : x.cape < 1000 ? 'weak' : x.cape < 2500 ? 'moderate' : 'strong') : '');
  a('Wind at 180 m up', W(x.wind_speed_180m));
  a('UV index', ok(x.uv_index) ? x.uv_index.toFixed(1) : '–', ok(D.d.uv_index_max[di]) ? `peaks at ${D.d.uv_index_max[di].toFixed(1)}` : '');
  a('Sunlight', ok(x.shortwave_radiation) ? Math.round(x.shortwave_radiation) + ' W/m²' : '–');
  if (D.air && !offset) { a('Air quality', ok(D.air.us_aqi) ? D.air.us_aqi : '–', ok(D.air.us_aqi) ? aqiWord(D.air.us_aqi) : ''); a('Fine particles', ok(D.air.pm2_5) ? D.air.pm2_5 + ' µg/m³' : '–', 'PM2.5'); a('Desert dust', ok(D.air.dust) ? Math.round(D.air.dust) + ' µg/m³' : '–'); a('Ozone', ok(D.air.ozone) ? Math.round(D.air.ozone) + ' µg/m³' : '–'); }
  if (D.sea && !offset) { a('Waves', Hg0(D.sea.wave_height), `every ${D.sea.wave_period} s from ${compass(D.sea.wave_direction)}`); a('Sea temperature', T(D.sea.sea_surface_temperature)); a('Ocean current', ok(D.sea.ocean_current_velocity) ? W(D.sea.ocean_current_velocity / 3.6) : '–'); }
  if (ok(D.d.sunrise[di]) && D.d.sunset[di] > D.d.sunrise[di]) { const L = D.d.sunset[di] - D.d.sunrise[di]; a('Sunrise', lt(D.d.sunrise[di], D.off, hm)); a('Sunset', lt(D.d.sunset[di], D.off, hm), `${Math.floor(L / 3600)} h ${Math.round(L % 3600 / 60)} min of daylight`); }
  a('Moon', moon().split(',')[0], moon().split(', ')[1]);
  const nq = events.quake.map(q => [km(s.lat, s.lon, q.lat, q.lon), q]).sort((m, n) => m[0] - n[0])[0]; if (nq) a('Nearest quake today', `M${nq[1].mag.toFixed(1)}`, `${Dist(nq[0])} away, ${ago(nq[1].t)}`);
  const ne = events.eonet.map(q => [km(s.lat, s.lon, q.lat, q.lon), q]).sort((m, n) => m[0] - n[0])[0]; if (ne) a('Nearest natural event', esc(ne[1].cat || KIND[ne[1].kind][0]), `${esc(ne[1].title)}, ${Dist(ne[0])} away`);
  const N = notes(D, i, x), W0 = x.wind_direction_10m ?? 0;
  p.innerHTML = head + evH + `<p class="when">${offset ? 'Forecast for' : 'Now,'} ${lt(now, D.off, { weekday: 'short', ...hm })} <span>${esc(D.tz)}</span></p>
  <div class="hero">${icon(x.weather_code, x.is_day, 76)}<div><strong>${T(x.temperature_2m)}</strong><span>${WMO[x.weather_code] || ''}</span><span class="mute">Feels like ${T(x.apparent_temperature)}</span></div></div>
  <div class="windrow"><svg viewBox="-50 -50 100 100" width="92" height="92" role="img" aria-label="Wind from ${compass(W0)}"><circle r="38" fill="none" stroke="#3b6d73" stroke-width="2"/>${[...Array(24)].map((_, k) => `<path d="M0-38V${k % 6 ? -34 : -30}" stroke="#7fa9a8" transform="rotate(${k * 15})"/>`).join('')}<text y="-41" text-anchor="middle">N</text><g transform="rotate(${W0 + 180})"><path d="M0-27L9 16 0 9-9 16z" fill="#ff6fae"/></g></svg><div><b>${W(x.wind_speed_10m)}</b> from the ${compass(W0)}<br><span class="mute">${ok(x.wind_gusts_10m) ? `Gusts ${W(x.wind_gusts_10m)}. ` : ''}${beaufort(x.wind_speed_10m)}.</span></div></div>
  ${N.length ? `<ul class="notes">${N.map(n => `<li>${n}</li>`).join('')}</ul>` : ''}
  <h2>Next 48 hours</h2>${chart(D)}
  <h2>Next ${D.d.time.length - di} days</h2>${week(D, di)}
  <h2>Everything else</h2><dl>${st.join('')}</dl>
  <p class="mute src">Forecast: ${D.src}, updated ${new Date(D.at).toLocaleTimeString([], hm)}. Model estimate for this point, not a station reading.</p>`;
}
const Hg0 = m => imperial ? `${(m * 3.28084).toFixed(1)} ft` : `${m.toFixed(1)} m`;
const ago = t => { const m = (Date.now() - t) / 6e4; return m < 60 ? `${Math.max(1, Math.round(m))} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };
const beaufort = w => ['Calm', 'Light air', 'Light breeze', 'Gentle breeze', 'Moderate breeze', 'Fresh breeze', 'Strong breeze', 'Near gale', 'Gale', 'Severe gale', 'Storm', 'Violent storm', 'Hurricane force'][[.5, 1.6, 3.4, 5.5, 8, 10.8, 13.9, 17.2, 20.8, 24.5, 28.5, 32.7].filter(b => w >= b).length];
function chart(D) {
  const h = D.h, s = hourIndex(h, Date.now() / 1e3), n = Math.min(48, h.time.length - s), w = 372, X = k => 6 + k / (n - 1) * (w - 12), t = h.temperature_2m.slice(s, s + n), lo = Math.min(...t), hi = Math.max(...t), Y = v => 78 - (v - lo) / Math.max(4, hi - lo) * 50, pr = h.precipitation.slice(s, s + n), pm = Math.max(2, ...pr);
  const ih = t.indexOf(hi), il = t.indexOf(lo), tx = (k, v, d) => `<text x="${clamp(X(k), 16, w - 16)}" y="${Y(v) + d}" text-anchor="middle" class="big">${T(v, false)}</text>`;
  let g = ''; for (let k = 0; k < n; k++) { const H = new Date((h.time[s + k] + D.off) * 1e3).getUTCHours(), dy = !h.is_day[s + k]; if (dy) g += `<rect x="${X(k)}" y="14" width="${(w - 12) / (n - 1) + .4}" height="106" fill="#062329"/>`; if (pr[k] > .02) g += `<rect x="${X(k) + .8}" y="${120 - pr[k] / pm * 34}" width="5.6" height="${pr[k] / pm * 34}" fill="${h.snowfall[s + k] > 0 ? '#fff' : '#5cc4ff'}"/>`; }
  let l = ''; for (let k = 0; k < n; k++) { const d = new Date((h.time[s + k] + D.off) * 1e3), H = d.getUTCHours(); if (H % 12 === 0) l += `<text x="${clamp(X(k), 14, w - 18)}" y="136" text-anchor="middle">${H ? 'noon' : d.toLocaleDateString([], { weekday: 'short', timeZone: 'UTC' })}</text><path d="M${X(k)} 14V122" stroke="#3b6d73" stroke-width=".7"/>`; if (k % 4 === 2) l += `<g transform="translate(${X(k)} 154) rotate(${(h.wind_direction_10m[s + k] ?? 0) + 180})"><path d="M0-7L4 5 0 2-4 5z" fill="#ff6fae"/></g><text x="${X(k)}" y="175" text-anchor="middle">${W(h.wind_speed_10m[s + k], false)}</text>`; }
  const now = clamp(offset, 0, n - 1);
  return `<svg class="chart" viewBox="0 0 ${w} 180" role="img" aria-label="Temperature from ${T(lo)} to ${T(hi)} over 48 hours, with precipitation bars and wind arrows">${g}${l}<path d="M${t.map((v, k) => `${X(k).toFixed(1)} ${Y(v).toFixed(1)}`).join('L')}" fill="none" stroke="#ffd34d" stroke-width="2.4" stroke-linejoin="round"/>${tx(ih, hi, -7)}${tx(il, lo, 16)}<path d="M${X(now)} 12V122" stroke="#eef7f1" stroke-width="1.4"/></svg><p class="key"><i style="background:#ffd34d"></i>Temperature<i style="background:#5cc4ff"></i>Rain<i style="background:#fff"></i>Snow<i style="background:#ff6fae"></i>Wind, ${imperial ? 'mph' : 'km/h'}</p>`;
}
function week(D, di) {
  const d = D.d, I = d.time.map((_, k) => k).slice(di), lo = Math.min(...I.map(k => d.temperature_2m_min[k]).filter(ok)), hi = Math.max(...I.map(k => d.temperature_2m_max[k]).filter(ok)), S = Math.max(1, hi - lo);
  return `<ol class="week">${I.filter(k => ok(d.temperature_2m_max[k])).map(k => `<li><b>${lt(d.time[k], D.off, { weekday: 'short' })}</b>${icon(d.weather_code[k], 1, 26)}<span class="pp">${d.snowfall_sum[k] >= .5 ? Sn(d.snowfall_sum[k]) : d.precipitation_sum[k] >= .2 ? P(d.precipitation_sum[k]) : ''}</span><span class="r">${T(d.temperature_2m_min[k], false)}</span><i><u style="left:${(d.temperature_2m_min[k] - lo) / S * 100}%;right:${(hi - d.temperature_2m_max[k]) / S * 100}%"></u></i><span>${T(d.temperature_2m_max[k], false)}</span><span class="wd">${W(d.wind_speed_10m_max[k], false)}</span></li>`).join('')}</ol><p class="key">Right column: strongest wind of the day in ${imperial ? 'mph' : 'km/h'}</p>`;
}
$('close').onclick = () => { sel = null; reqN++; document.body.classList.remove('open'); $('panel').hidden = true; labelsDirty = true; try { history.replaceState(null, '', location.pathname); } catch { } canvas.focus(); };

/* ───────── search ───────── */
let sT, res = [], cur = -1, wantGo = false;
const PRE = [['Oymyakon', 'Sakha, Russia', 63.4622, 142.7949], ['Verkhoyansk', 'Sakha, Russia', 67.5447, 133.385], ['Ust-Koksa', 'Altai Mountains, Russia', 50.27, 85.61], ['Severobaikalsk', 'Lake Baikal, Russia', 55.635, 109.327], ['La Rinconada', 'Andes, Peru', -14.633, -69.447], ['Everest Base Camp', 'Nepal', 28.007, 86.859], ['Vostok Station', 'Antarctica', -78.464, 106.837]];
function showRes(L, msg) { res = L; cur = -1; const u = $('results'); u.hidden = !L.length && !msg; $('q').setAttribute('aria-expanded', !u.hidden); u.innerHTML = L.map((r, i) => `<li role="option" id="r${i}" data-i="${i}"><b>${esc(r[0])}</b><span>${esc(r[1])}</span></li>`).join('') || `<li class="mute">${esc(msg)}</li>`; }
function localFind(q) { q = q.toLowerCase(); const o = []; for (let i = 0; i < C.n && o.length < 8; i++) if (C.name[i].toLowerCase().startsWith(q)) o.push([C.name[i], country(C.cc[i]), C.lat[i], C.lon[i]]); return o; }
$('q').oninput = () => {
  clearTimeout(sT); wantGo = false; const q = $('q').value.trim(); if (!q) return showRes(PRE);
  const m = q.match(/^(-?\d+(?:\.\d+)?)[,\s]+(-?\d+(?:\.\d+)?)$/); if (m && Math.abs(m[1]) <= 90 && Math.abs(m[2]) <= 180) return showRes([[coord(+m[1], +m[2]), 'Go to these coordinates', +m[1], +m[2]]]);
  showRes(localFind(q), 'Searching'); if (q.length < 2) return;
  sT = setTimeout(async () => { try { const j = await getJSON(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=9`); if ($('q').value.trim() !== q) return; const L = (j.results || []).map(r => [r.name, [r.admin1, r.country].filter(Boolean).join(', ') + (r.population ? `, pop. ${r.population.toLocaleString()}` : ''), r.latitude, r.longitude]); showRes(L.length ? L : localFind(q), 'No place with that name. Try another spelling, or click the globe.'); if (wantGo && res.length) go(res[0]); wantGo = false; } catch { showRes(localFind(q), 'Search is offline. Click the globe instead.'); } }, 220);
};
$('q').onfocus = () => { if (!$('q').value) showRes(PRE); else $('q').oninput(); };
$('q').onblur = () => setTimeout(() => { $('results').hidden = true; $('q').setAttribute('aria-expanded', false); }, 180);
const go = r => { if (!r) return; $('q').value = ''; $('q').blur(); showRes([]); openPoint(r[2], r[3], { title: r[0], sub: r[1], fly: .09 }); };
$('q').onkeydown = e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); cur = clamp(cur + (e.key === 'ArrowDown' ? 1 : -1), 0, res.length - 1);[...$('results').children].forEach((l, i) => l.setAttribute('aria-selected', i === cur)); $('q').setAttribute('aria-activedescendant', 'r' + cur); } else if (e.key === 'Enter') { if (res.length) go(res[Math.max(0, cur)]); else wantGo = true; } else if (e.key === 'Escape') $('q').blur(); };
$('results').onpointerdown = e => { const l = e.target.closest('[data-i]'); if (l) { e.preventDefault(); go(res[l.dataset.i]); } };

/* ───────── time, units, chrome ───────── */
let offset = 0, playing = 0, tq = 0;
function setOffset(v, soft) { offset = v; $('time').value = v; const d = new Date(Date.now() + v * 36e5); $('tlabel').textContent = v < .5 ? 'Now' : `+${Math.round(v)} h, ${d.toLocaleString([], { weekday: 'short', hour: 'numeric' })}`; cancelAnimationFrame(tq); tq = requestAnimationFrame(() => { drawField(); if (!soft) { renderPanel(); extremes(); } }); }
$('time').oninput = e => { stop(); setOffset(+e.target.value, true); }; $('time').onchange = e => setOffset(+e.target.value);
function stop() { playing = 0; $('play').textContent = 'Play 48 h'; }
$('play').onclick = () => { if (playing) { stop(); setOffset(Math.round(offset)); } else { playing = 1; $('play').textContent = 'Pause'; if (offset >= 47) setOffset(0, true); } };
$('nowb').onclick = () => { stop(); setOffset(0); };
function unitBtn() { $('units').textContent = imperial ? '°F, mph' : '°C, km/h'; $('units').setAttribute('aria-label', `Units: ${imperial ? 'imperial' : 'metric'}. Switch.`); }
$('units').onclick = () => { imperial = !imperial; store.set('imperial', imperial); unitBtn(); renderLegend(); renderPanel(); extremes(); labelsDirty = true; };
$('menu').onclick = () => $('side').classList.toggle('show');
function toast(m) { const t = $('toast'); t.textContent = m; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, 4500); }
function sunAt(ms) {
  const n = ms / 864e5 - 10957.5, g = (357.529 + .98560028 * n) * D2R, q = 280.459 + .98564736 * n, L = (q + 1.915 * Math.sin(g) + .02 * Math.sin(2 * g)) * D2R, e = 23.439 * D2R;
  const dec = Math.asin(Math.sin(e) * Math.sin(L)) * R2D, ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)) * R2D, gmst = (18.697374558 + 24.06570982441908 * n) * 15; return pos(dec, wrap((ra - gmst) % 360));
}
function resize() { const w = canvas.clientWidth, h = canvas.clientHeight; renderer.setSize(w, h, false); labelsDirty = true; }
addEventListener('resize', resize);

let last = performance.now(), secs = 0, pv = '';
function frame(now) {
  requestAnimationFrame(frame); const dt = Math.min(.05, (now - last) / 1e3); last = now;
  if (fly) { fly.t = Math.min(1, fly.t + dt / fly.dur); const t = fly.t, e = t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2; view.lat = lerp(fly.a.lat, fly.lat, e); view.lon = wrap(fly.a.lon + fly.dlon * e); view.alt = Math.exp(lerp(Math.log(fly.a.alt), Math.log(fly.alt), e)) + fly.hop * Math.sin(Math.PI * e); if (t >= 1) fly = null; }
  else if (!ptrs.size && Math.hypot(...spin) > 1e-5) { view.lon = wrap(view.lon + spin[0]); view.lat = clamp(view.lat + spin[1], -88, 88); const f = Math.exp(-dt * 5); spin = [spin[0] * f, spin[1] * f]; }
  const want = sel ? (small() ? canvas.clientHeight * .24 : 210) : 0; shift += (want - shift) * (reduced ? 1 : Math.min(1, dt * 7)); if (Math.abs(want - shift) < .5) shift = want;
  place();
  const k = `${view.lat.toFixed(4)},${view.lon.toFixed(4)},${view.alt.toFixed(5)},${shift | 0}`; if (k !== pv) { pv = k; labelsDirty = true; viewDirty = now; }
  else if (viewDirty && now - viewDirty > 800) { viewDirty = 0; store.set('view', view); }
  if (playing && grid) { setOffset(offset + dt * 5 > 47.5 ? 0 : offset + dt * 5, true); }
  if (now - secs > 1000) { secs = now; $('clock').textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'UTC', hour12: false }) + ' UTC'; }
  sun.value.copy(sunAt(Date.now() + offset * 36e5));
  const near = clamp((view.alt - .05) / .5, 0, 1); fieldM.u.op.value = lerp(.2, .9, near); radarM.visible = radarOn && !!radarM.ready && offset < .5; auroraM.u.op.value = .72 * clamp((view.alt - .35) / .7, 0, 1); auroraM.visible = on.aurora && !!auroraM.ready && offset < .5 && view.alt > .36; halo.visible = view.alt > .25;
  evTime.value = now / 1e3; stepWind(dt); updateTiles(now); updateLabels(now); renderer.render(scene, cam);
}
const every = (f, ms) => setInterval(() => { if (!document.hidden) f(); }, ms);

(async () => {
  unitBtn(); renderLegend(); renderKinds(); setOffset(0); resize(); requestAnimationFrame(frame);
  await Promise.all([loadBase('texday', baseU.day), loadBase('texnight', baseU.night), loadCities()]);
  document.body.classList.add('ready'); labelsDirty = true;
  const m = location.hash.match(/^#(-?[\d.]+),(-?[\d.]+)$/); if (m) openPoint(+m[1], +m[2], { fly: .25 });
  loadGrid(); loadQuakes(); loadEonet(); loadRadar().then(renderKinds); loadAurora();
  every(loadQuakes, 6e4); every(loadEonet, 15 * 6e4); every(() => loadRadar().then(renderKinds), 5 * 6e4); every(loadAurora, 10 * 6e4); every(() => sel && !data?.fail && loadPoint(), 10 * 6e4);
  every(() => { if (grid && !offset) { drawField(); extremes(); } if (!grid || Date.now() - grid.at > 3 * 36e5) loadGrid(); }, 5 * 6e4);
})();
window.__wn = { view, flyTo, openPoint, get grid() { return grid; }, tiles };
