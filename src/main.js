import * as THREE from 'three';
import { mesh as topoMesh } from 'topojson-client';
import world from 'world-atlas/countries-50m.json';
import { redraw } from './borders.js';
import { D2R, R2D, clamp, lerp, wrap, pos, toLL, km, bearing, compass, ok, chill, coord, hourIndex, sunAt, moon } from './geo.js';
import { imperial, setImperial, T, W, P, Sn, Hg, Hg0, Dist, Pr, WMO, icon, aqiWord, beaufort } from './units.js';
import { NX, NY, GV, HALF, JOBS, rowStep, newRaw, halfDone, utcDay, canResume, applyBatch, fillGrid, hoursIn, hoursLeft, slice, sample } from './grid.js';
import { HV, DV, reshapeMet } from './metno.js';
import { MODELS, BV, blend, center, covers, opinions, splitModels, valueAt } from './consensus.js';
import { applyShift, correction, nearby, nice, reading } from './stations.js';
import { raster, strokes } from './soft.js';
import { makeBox, report } from './blackbox.js';
import { ALERTS, extra, parseAlerts, parseGdacs, pickNatural } from './happening.js';
import STATIONS from '../assets/stations.json' with { type: 'json' };
import { makeBudget, retryDelay } from './budget.js';

THREE.ColorManagement.enabled = false;
/* ───────── helpers ───────── */
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('wn.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('wn.' + k, JSON.stringify(v)); } catch { } }
};
const reduced = matchMedia('(prefers-reduced-motion:reduce)').matches;
const small = () => innerWidth < 760;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const FMT = new Map(); // building a date formatter is slow, using one is not
const fmtDate = (ms, o) => { const k = JSON.stringify(o); let f = FMT.get(k); if (!f) FMT.set(k, f = new Intl.DateTimeFormat([], o)); return f.format(ms); };
const clockAt = ms => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const when = ms => new Date(ms).toDateString() === new Date().toDateString() ? clockAt(ms) : new Date(ms).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
setImperial(store.get('imperial', /^(en-US|en-LR|my)/.test(navigator.language)));
// v0.7 switched people to Low power by itself; give the full look back once. The graphics levels below now handle failures.
if (store.get('look', 0) < 9) { store.set('look', 9); store.set('low', null); store.set('gfx', 0); }
// How the globe is drawn: 0 full, 1 light (plainest use of the graphics chip), 2 without the graphics chip at all.
// Steps up by itself when the chip or its driver fails. Kept in the address too, so it survives even a hard crash.
const asked = new URLSearchParams(location.search).get('g'), GFX = /^[012]$/.test(asked || '') ? +asked : store.get('gfx', 0); store.set('gfx', GFX);
function restart(g) { const u = new URL(location.href); g ? u.searchParams.set('g', g) : u.searchParams.delete('g'); store.set('gfx', g); u.searchParams.set('t', Date.now() % 1e6); if (!g) u.searchParams.set('g', 0); location.replace(u); }
let leaving = false;
async function degrade(why) { if (leaving || GFX > 1) return; leaving = true; box.note(why); heartbeat(); const b = { ...box.me, why, gfx: GFX, last: Date.now() }; box.bye(); await Promise.race([putGrid('dead', b), sleep(1500)]); restart(GFX + 1); }
let low = store.get('low', null); // low power switch; null = never chosen, so decide below
const box = makeBox({ get: () => { try { return sessionStorage.getItem('wn.box'); } catch { return null; } }, set: v => { try { sessionStorage.setItem('wn.box', v); } catch { } } }, { put: (id, b) => putGrid('box:' + id, b), del: id => putGrid('box:' + id, null) });
addEventListener('pagehide', () => box.bye()); addEventListener('pageshow', e => { if (e.persisted) box.back(); });
addEventListener('error', e => box.error(e.message || 'error')); addEventListener('unhandledrejection', e => box.error(e.reason?.message || e.reason || 'rejection'));

/* ───────── redraw only when something changed ───────── */
let db = null; // one shared database connection
let raf = 0, dirty = true, labelsDirty = true, tileWant = true, booted = false;
let rafAt = 0, beatAt = performance.now(); // when the next picture was asked for
function invalidate() { dirty = true; if (booted && !raf && !document.hidden) { raf = requestAnimationFrame(frame); rafAt = performance.now(); } }
setInterval(() => { const n = performance.now(), gap = n - beatAt; beatAt = n; if (gap > 6000 || document.hidden) { rafAt = n; return; } if (raf && n - rafAt > 9000) degrade('screen stopped updating'); }, 2000);
const relabel = () => { labelsDirty = true; invalidate(); };

/* ───────── embedded assets ───────── */
const embedded = async (id, type) => {
  const el = $(id), s = el.textContent.trim(); el.remove(); // free the text once decoded
  try { return await (await fetch(`data:${type};base64,${s}`)).blob(); }
  catch { const b = atob(s), a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return new Blob([a], { type }); }
};
let C = { n: 0 };
const plain = t => (/^[\x00-\x7f]*$/.test(t) ? t : t.normalize('NFD').replace(/[\u0300-\u036f]/g, '')).toLowerCase(); // São Paulo = sao paulo
async function loadCities() {
  const st = (await embedded('cities', 'application/gzip')).stream().pipeThrough(new DecompressionStream('gzip'));
  const rows = (await new Response(st).text()).split('\n'), n = rows.length;
  const o = { n, name: Array(n), key: Array(n), lat: new Float32Array(n), lon: new Float32Array(n), cc: Array(n), pop: new Uint32Array(n), v: new Float32Array(n * 3) };
  const v = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const p = rows[i].split('|'); o.name[i] = p[0]; o.lat[i] = p[1] / 1000; o.lon[i] = p[2] / 1000; o.cc[i] = p[3]; o.pop[i] = +p[4]; o.key[i] = plain(p[0]); pos(o.lat[i], o.lon[i], 1, v).toArray(o.v, i * 3);
    if (i % 20000 === 19999) await sleep(0); // keep the page responsive while this loads
  }
  C = o; relabel(); extremes();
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

/* ───────── network ───────── */
// Each feed records when its data was made. Anything past its shelf life is shown as old, even if the last request "worked".
const feeds = {}, SHELF = { 'Global forecast': 4 * 60, 'Open-Meteo places': 60, 'National weather models': 60, 'MET Norway places': 90, 'Weather stations': 120, 'Rain radar': 30, 'Aurora': 120, 'Earthquakes': 20, 'NASA natural events': 90, 'Disaster alerts': 45, 'US warnings': 20 };
function feed(name, state, msg = '', at = state === 'ok' ? Date.now() : feeds[name]?.at) { feeds[name] = { state, msg, at }; renderFeeds(); }
const stale = k => { const f = feeds[k]; return !!f?.at && Date.now() - f.at > SHELF[k] * 6e4; };
function renderFeeds() {
  const st = Object.entries(feeds).map(([k, f]) => [k, f, f.state === 'ok' && !stale(k) ? 'ok' : f.at ? 'old' : f.state === 'ok' ? 'ok' : f.state]);
  $('feeds').innerHTML = st.map(([k, f, s]) => `<li class="${s}"><b>${esc(k)}</b><span>${s === 'ok' ? 'from ' + when(f.at) : s === 'old' ? `old, from ${when(f.at)}${f.msg ? '; ' + esc(f.msg) : ''}` : esc(f.msg || 'loading')}</span></li>`).join('');
  const n = s => st.filter(x => x[2] === s).length, bad = n('bad'), old = n('old'), wait = n('wait');
  $('live').className = bad === st.length && st.length ? 'bad' : bad || old ? 'part' : wait ? 'wait' : 'ok';
  $('live').textContent = !st.length ? 'Connecting' : bad || old ? `${n('ok')} of ${st.length} feeds up to date` : wait ? 'Connecting' : 'All feeds up to date';
  $('blocked').hidden = !(st.length >= 5 && bad === st.length);
}
async function getJSON(url, ms = 25000, left) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), ms); left?.aborted ? c.abort() : left?.addEventListener('abort', () => c.abort());
  try {
    const r = await fetch(url, { signal: c.signal });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j || j.error) { const e = new Error(j?.reason || `HTTP ${r.status}`); e.status = r.status; throw e; }
    return j;
  } finally { clearTimeout(t); }
}
const budget = makeBudget(store);
const FC = 'https://api.open-meteo.com/v1/forecast?';
async function bitmap(url, signal, opt) { const r = await fetch(url, { signal }); if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), { status: r.status }); return createImageBitmap(await r.blob(), opt); }

/* ───────── scene ───────── */
const canvas = $('globe');
let renderer = null, soft = null;
if (GFX < 2) try { renderer = new THREE.WebGLRenderer({ canvas, antialias: !GFX && !low, powerPreference: GFX ? 'low-power' : 'default', failIfMajorPerformanceCaveat: false }); } catch { }
if (!renderer) { // no chip: same scene and camera, drawn by the processor
  const cv = document.createElement('canvas'); cv.id = 'flat'; canvas.before(cv); soft = { cv, ctx: cv.getContext('2d', { alpha: false, willReadFrequently: true }), small: document.createElement('canvas'), day: null, field: null, radar: null, seg: null };
  const nil = () => { }; renderer = { capabilities: { getMaxAnisotropy: () => 1, maxTextureSize: 4096 }, info: { memory: {} }, getContext: () => null, setClearColor: nil, initTexture: nil, setRenderTarget: nil, setPixelRatio: nil, getPixelRatio: () => 1, setSize(w, h) { cv.width = w; cv.height = h; }, render: (sc, c) => { if (c === cam) drawSoft(); } };
}
const GPU = (() => { try { const g = renderer.getContext(), x = g.getExtension('WEBGL_debug_renderer_info'); return String(g.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : g.RENDERER)); } catch { return soft ? 'not used' : 'unknown'; } })();
const noChip = /swiftshader|llvmpipe|basic render|software/i.test(GPU); // the browser is drawing 3D on the processor
if (low === null) low = noChip; if (GFX || soft) low = true;
renderer.setClearColor(0x05232a);
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
let glLost = false;
canvas.addEventListener('webglcontextlost', () => {
  if (leaving) return; glLost = true; box.me.lost++; toast('The graphics stopped. Restarting with lighter graphics.'); setTimeout(() => degrade('graphics reset'), 700);
});
const scene = new THREE.Scene();
const cam = new THREE.PerspectiveCamera(40, 1, .01, 20);
const maxAni = Math.min(GFX ? 1 : 8, renderer.capabilities.getMaxAnisotropy());
const sun = { value: new THREE.Vector3(1, 0, 0) };
const tex = t => { t.colorSpace = THREE.NoColorSpace; t.anisotropy = maxAni; t.wrapS = THREE.RepeatWrapping; return t; };
const blank = () => { const c = document.createElement('canvas'); c.width = 2; c.height = 1; return tex(new THREE.CanvasTexture(c)); };
const VS = 'varying vec2 vUv;varying vec3 vP;void main(){vUv=uv;vP=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}';
const DAYF = 'float dayf(vec3 p){return smoothstep(-.12,.16,dot(p,sun));}';

const baseU = { day: { value: blank() }, night: { value: blank() }, sat: { value: blank() }, satOn: { value: 0 }, sun };
const globe = new THREE.Mesh(new THREE.SphereGeometry(1, GFX ? 96 : 256, GFX ? 48 : 128), new THREE.ShaderMaterial({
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

function overlay(r, order, extra = 'c.a*op', at = 'vec2 q=vUv;') {
  const u = { map: { value: blank() }, op: { value: 1 }, sun };
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, GFX ? 96 : 192, GFX ? 48 : 96), new THREE.ShaderMaterial({
    uniforms: u, transparent: true, depthWrite: false, vertexShader: VS,
    fragmentShader: `uniform sampler2D map;uniform float op;uniform vec3 sun;varying vec2 vUv;varying vec3 vP;${DAYF}void main(){${at}vec4 c=texture2D(map,q);float a=${extra};if(a<.004)discard;gl_FragColor=vec4(c.rgb/max(c.a,.001),a);}`
  }));
  m.renderOrder = order; scene.add(m); m.u = u; return m;
}
// Overlays sit a hair above the ground so they don't flicker. Seen from close up that gap looks like a sideways shift,
// so it shrinks with the camera's height: everything stays on the spot it belongs to.
const GROUND = 1.0003; let lift = 1; const height = r => GROUND + (r - GROUND) * lift, lifted = []; // [mesh, radius it was built at]
const setLift = () => { lift = clamp(view.alt / .5, .02, 1); for (const [m, r] of lifted) m.scale.setScalar(height(r) / r); };
const setTex = (m, cv) => { m.u.map.value.dispose(); const t = tex(new THREE.CanvasTexture(cv)); t.premultiplyAlpha = true; t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; m.u.map.value = t; invalidate(); };
// radar tiles are Web Mercator; the shader reprojects them, so nothing has to be redrawn on the CPU
const MERC = 'float s=normalize(vP).y;if(abs(s)>.9962)discard;vec2 q=vec2(vUv.x,.5-log((1.+s)/(1.-s))/12.566370614);';
const fieldM = overlay(1.0006, 50), radarM = overlay(1.0007, 52, 'c.a*op', MERC), auroraM = overlay(1.004, 54, 'c.a*op*(1.-dayf(vP)*.92)');
fieldM.visible = radarM.visible = auroraM.visible = false; lifted.push([fieldM, 1.0006], [radarM, 1.0007], [auroraM, 1.004]);

function addBorders() {
  const lines = redraw(topoMesh(world, world.objects.countries).coordinates), v = new THREE.Vector3(); let n = 0; for (const l of lines) n += l.length - 1;
  const a = new Float32Array(n * 6); let k = 0;
  for (const l of lines) for (let i = 1; i < l.length; i++) { pos(l[i - 1][1], l[i - 1][0], 1.0009, v).toArray(a, k); pos(l[i][1], l[i][0], 1.0009, v).toArray(a, k + 3); k += 6; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(a, 3));
  if (soft) soft.seg = a;
  const s = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: .34, depthWrite: false })); s.renderOrder = 56; scene.add(s); lifted.push([s, 1.0009]); setLift(); invalidate();
}
{ // stars
  const a = []; for (let i = 0; i < 900; i++) { const v = new THREE.Vector3().randomDirection().multiplyScalar(12); a.push(v.x, v.y, v.z); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(a, 3));
  scene.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0xbfe0dc, size: 1.3, sizeAttenuation: false, transparent: true, opacity: .55 })));
}
const baseBlob = {};
async function loadBase(id, u) {
  const b = baseBlob[id] ??= await embedded(id, 'image/jpeg'), w = low || (small() && id === 'texnight') ? 2048 : 4096;
  if (glLost || u.w === w) return; u.w = w;
  if (soft) { if (id === 'texday') { const n = 4096, bm = await createImageBitmap(b), c = document.createElement('canvas'); c.width = n; c.height = n / 2; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(bm, 0, 0, n, n / 2); bm.close(); soft.day = { px: new Uint32Array(x.getImageData(0, 0, n, n / 2).data.buffer), w: n, h: n / 2 }; invalidate(); } return; }
  const bmp = await createImageBitmap(b, { imageOrientation: 'flipY', resizeWidth: w, resizeHeight: w / 2, resizeQuality: 'high' });
  const t = tex(new THREE.Texture(bmp)); t.flipY = false; t.needsUpdate = true; t.onUpdate = () => bmp.close(); renderer.initTexture(t); u.value.dispose(); u.value = t; invalidate();
}

/* ───────── camera ───────── */
const view = { lat: 40, lon: 95, alt: 2.45 };
{ const s = store.get('view'); if (s && ok(s.lat) && ok(s.lon) && ok(s.alt)) Object.assign(view, s, { alt: Math.max(s.alt, .6) }); }
let fly = null, zt = null, spin = [0, 0], shift = 0, aside = false, viewDirty = 0, movedAt = 0; // spin is in degrees per second
const MINA = .006, MAXA = 6; if (innerWidth < innerHeight && view.alt === 2.45) view.alt = 4.6;
let VW = 1, VH = 1; // cached canvas size: reading it from the page every frame forces a layout
function place() {
  setLift();
  const r = 1 + view.alt;
  pos(view.lat, view.lon, r, cam.position); cam.up.set(0, 1, 0); cam.lookAt(0, 0, 0);
  cam.near = Math.max(view.alt * .3, .0015); cam.far = r + 13;
  cam.aspect = VW / VH;
  small() ? cam.setViewOffset(VW, VH, 0, shift, VW, VH) : cam.setViewOffset(VW, VH, shift, Math.round(VH * .055), VW, VH);
  cam.updateProjectionMatrix(); cam.updateMatrixWorld();
}
function flyTo(lat, lon, alt) {
  box.note('flying');
  spin = [0, 0]; zt = null;
  const f = { a: { ...view }, lat, dlon: wrap(lon - view.lon), alt: alt ?? view.alt, t: 0 };
  const d = km(view.lat, view.lon, lat, lon) / 6371; f.hop = d * .55; f.dur = reduced ? .01 : clamp(.8 + d * .9, .8, 2.6); fly = f; invalidate();
}
const ray = new THREE.Raycaster(), ball = new THREE.Sphere(new THREE.Vector3(), GROUND), hitV = new THREE.Vector3(), ndc = new THREE.Vector2();
function pick(x, y) { ndc.set(x / VW * 2 - 1, 1 - y / VH * 2); ray.setFromCamera(ndc, cam); return ray.ray.intersectSphere(ball, hitV) ? toLL(hitV) : null; }
const prj = new THREE.Vector3();
function project(lat, lon, r = GROUND) {
  pos(lat, lon, r, prj); if (prj.dot(cam.position) < 1.0) return null;
  prj.project(cam); return [(prj.x + 1) / 2 * VW, (1 - prj.y) / 2 * VH];
}
// Turn the globe until ground point `a` (a unit vector) is exactly under screen point (x, y). False if it can't be.
const aimQ = new THREE.Quaternion(), aimV = new THREE.Vector3();
const groundAt = (x, y) => pick(x, y) && hitV.clone().normalize();
function aim(a, x, y) {
  const keep = [view.lat, view.lon]; let err = 9;
  for (let k = 0; k < 6; k++) {
    place(); const b = groundAt(x, y); if (!b) break; err = b.distanceTo(a); if (err < view.alt * 2e-5) return true; if (err > .7) break;
    const [la, lo] = toLL(pos(view.lat, view.lon, 1, aimV).applyQuaternion(aimQ.setFromUnitVectors(b, a))); if (Math.abs(la) > 86) break; view.lat = la; view.lon = lo;
  }
  if (err < view.alt * .002) return true; [view.lat, view.lon] = keep; place(); return false;
}

const ptrs = new Map(); let moved = 0, downAt = [0, 0], pinch = null, grab = null, lastMove = 0;
const degPerPx = () => 2 * view.alt * Math.tan(20 * D2R) / VH * R2D;
const lonScale = () => Math.max(.2, Math.cos(view.lat * D2R));
function pan(dx, dy) { const k = degPerPx(), l = dx * k / lonScale(), a = dy * k; view.lon = wrap(view.lon - l); view.lat = clamp(view.lat + a, -88, 88); return [-l, a]; }
canvas.addEventListener('pointerdown', e => { canvas.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.offsetX, e.offsetY]); if (ptrs.size === 1) { moved = 0; downAt = [e.offsetX, e.offsetY]; } spin = [0, 0]; fly = zt = pinch = null; grab = groundAt(e.offsetX, e.offsetY); lastMove = e.timeStamp; $('tip').hidden = true; });
canvas.addEventListener('pointermove', e => {
  const p = ptrs.get(e.pointerId); if (!p) { hover(e); return; }
  const dx = e.offsetX - p[0], dy = e.offsetY - p[1]; if (!dx && !dy) return; p[0] = e.offsetX; p[1] = e.offsetY; moved = Math.max(moved, Math.hypot(e.offsetX - downAt[0], e.offsetY - downAt[1])); invalidate();
  if (ptrs.size >= 2) {
    const [a, b] = [...ptrs.values()], n = { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 };
    if (pinch) { view.alt = clamp(view.alt * pinch.d / n.d, MINA, MAXA); if (!pinch.g || !aim(pinch.g, n.x, n.y)) { pan(n.x - pinch.x, n.y - pinch.y); place(); pinch.g = groundAt(n.x, n.y); } n.g = pinch.g; } else n.g = groundAt(n.x, n.y); pinch = n; moved = 99; spin = [0, 0]; return;
  }
  const was = [view.lat, view.lon]; if (!grab || !aim(grab, e.offsetX, e.offsetY)) { pan(dx, dy); place(); grab = groundAt(e.offsetX, e.offsetY); } // the spot you grabbed stays under the pointer
  const l = wrap(view.lon - was[1]), a = view.lat - was[0], s = Math.max(4, e.timeStamp - lastMove) / 1e3; lastMove = e.timeStamp;
  const top = view.alt * 160; spin = [clamp(lerp(spin[0], l / s, .5), -top, top), clamp(lerp(spin[1], a / s, .5), -top, top)];
});
const up = e => { if (!ptrs.delete(e.pointerId)) return; pinch = null; { const p = [...ptrs.values()][0]; grab = p ? groundAt(p[0], p[1]) : null; } invalidate(); if (e.type === 'pointerup' && moved < (e.pointerType === 'mouse' ? 5 : 12)) { spin = [0, 0]; click(e.offsetX, e.offsetY); } else if (reduced || e.timeStamp - lastMove > 60) spin = [0, 0]; };
canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
canvas.addEventListener('wheel', e => {
  e.preventDefault(); fly = null; spin = [0, 0];
  const d = clamp(e.deltaY * (e.deltaMode ? 30 : 1), -160, 160) * (e.ctrlKey ? .01 : .0022); // ctrlKey = trackpad pinch
  zt = { alt: clamp((zt?.alt ?? view.alt) * Math.exp(d), MINA, MAXA), x: e.offsetX, y: e.offsetY, g: zt?.g && Math.hypot(zt.x - e.offsetX, zt.y - e.offsetY) < 2 ? zt.g : groundAt(e.offsetX, e.offsetY) }; invalidate();
}, { passive: false });
canvas.addEventListener('keydown', e => {
  const s = clamp(view.alt * 9, .05, 12), k = { ArrowLeft: [0, -s], ArrowRight: [0, s], ArrowUp: [s, 0], ArrowDown: [-s, 0] }[e.key];
  if (k) { e.preventDefault(); fly = zt = null; if (reduced) { view.lat = clamp(view.lat + k[0], -88, 88); view.lon = wrap(view.lon + k[1]); } else spin = [k[1] ? k[1] * 5 : spin[0] * .5, k[0] ? k[0] * 5 : spin[1] * .5]; invalidate(); }
  else if (e.key === '+' || e.key === '=') zoom(.7); else if (e.key === '-') zoom(1.4); else if (e.key === 'Enter') openPoint(view.lat, view.lon);
});
const zoom = f => { fly = null; const a = clamp((zt?.alt ?? view.alt) * f, MINA, MAXA); if (reduced) view.alt = a; else zt = { alt: a }; invalidate(); };
$('zin').onclick = () => zoom(.5); $('zout').onclick = () => zoom(2);
function moveCamera(dt) {
  if (fly) { fly.t = Math.min(1, fly.t + dt / fly.dur); const t = fly.t, e = t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2; view.lat = lerp(fly.a.lat, fly.lat, e); view.lon = wrap(fly.a.lon + fly.dlon * e); view.alt = Math.exp(lerp(Math.log(fly.a.alt), Math.log(fly.alt), e)) + fly.hop * Math.sin(Math.PI * e); if (t >= 1) fly = null; }
  if (zt) { const left = Math.log(zt.alt / view.alt), done = Math.abs(left) < .003; view.alt = clamp(done ? zt.alt : view.alt * Math.exp(left * (1 - Math.exp(-dt * 11))), MINA, MAXA); if (zt.g && !aim(zt.g, zt.x, zt.y)) zt.g = null; if (done) zt = null; }
  if (!ptrs.size && (spin[0] || spin[1])) { view.lon = wrap(view.lon + spin[0] * dt); view.lat = clamp(view.lat + spin[1] * dt, -88, 88); const f = Math.exp(-dt * 5); spin = [spin[0] * f, spin[1] * f]; if (Math.hypot(...spin) < view.alt * .4) spin = [0, 0]; }
  const want = sel && aside ? (small() ? VH * .24 : 210) : 0; shift += (want - shift) * (reduced ? 1 : 1 - Math.exp(-dt * 7)); if (Math.abs(want - shift) < .5) shift = want;
  place(); return !!(fly || zt || spin[0] || spin[1] || shift !== want);
}

/* ───────── satellite ground tiles when you zoom in ───────── */
const tiles = new Map(); let badTiles = 0, tilePause = 0;
const tileGroup = new THREE.Group(); scene.add(tileGroup);
const merc = y => Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * R2D;
let tileOp = 0;
const tileFS = `uniform sampler2D map;uniform float op;uniform vec3 sun;varying vec2 vUv;varying vec3 vP;${DAYF}void main(){vec3 c=texture2D(map,vUv).rgb*1.08;gl_FragColor=vec4(mix(c*vec3(.42,.5,.58),c,dayf(vP)),op);}`;
function makeTile(z, x, y, key) {
  const n = 2 ** z, o = { z, key, img: null, seen: 0, ok: false, mesh: null, fade: 0, stop: new AbortController() };
  bitmap(`https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`, o.stop.signal, soft ? undefined : { imageOrientation: 'flipY' }).then(img => {
    if (tiles.get(key) !== o) return img.close();
    if (soft) { const x = soft.tile ??= Object.assign(document.createElement('canvas'), { width: 256, height: 256 }).getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0); img.close(); o.px = new Uint32Array(x.getImageData(0, 0, 256, 256).data.buffer.slice(0)); o.ok = true; badTiles = 0; tileWant = true; invalidate(); return; }
    o.img = img;
    const seg = z < 6 ? 24 : z < 9 ? 8 : 4, P3 = [], U = [], I = [], v = new THREE.Vector3();
    for (let j = 0; j <= seg; j++) for (let i = 0; i <= seg; i++) { pos(merc((y + j / seg) / n), (x + i / seg) / n * 360 - 180, 1.0003, v); P3.push(v.x, v.y, v.z); U.push(i / seg, 1 - j / seg); }
    for (let j = 0; j < seg; j++) for (let i = 0; i < seg; i++) { const a = j * (seg + 1) + i, b = a + seg + 1; I.push(a, b, a + 1, b, b + 1, a + 1); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P3, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.setIndex(I);
    const t = new THREE.Texture(img); t.flipY = false; t.colorSpace = THREE.NoColorSpace; t.anisotropy = maxAni; t.needsUpdate = true; t.onUpdate = () => img.close();
    o.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { map: { value: t }, op: { value: 0 }, sun }, vertexShader: VS, fragmentShader: tileFS }));
    o.mesh.renderOrder = z; tileGroup.add(o.mesh); o.ok = true; badTiles = 0; tileWant = true; invalidate();
  }).catch(() => {
    if (tiles.get(key) !== o) return; o.ok = o.failed = true; tileWant = true;
    // a run of failures pauses new requests for a while, then tries again by itself
    if (++badTiles >= 12) { tilePause = Date.now() + 30000; badTiles = 0; } setTimeout(() => { if (tiles.get(key) === o) dropTile(key, o); tileWant = true; invalidate(); }, 31000); invalidate();
  });
  return o;
}
let tileTick = 0;
function updateTiles(now, dt) {
  tileOp = clamp((1.15 - view.alt) / .3, 0, 1) * (baseU.satOn.value ? clamp((.3 - view.alt) / .1, 0, 1) : 1); tileGroup.visible = tileOp > 0;
  let busy = false;
  if (tileGroup.visible) for (const t of tiles.values()) if (t.mesh) { if (t.fade < 1) { t.fade = reduced ? 1 : Math.min(1, t.fade + dt * 4); busy = true; if (t.fade === 1) tileWant = true; } t.mesh.material.uniforms.op.value = tileOp * t.fade; }
  if (!tileWant || fly?.t < .75) return busy;
  if (now - tileTick < 180) return true; tileTick = now; tileWant = false;
  if (!tileGroup.visible) { for (const [k, t] of tiles) dropTile(k, t); return busy; }
  const px = 2 * view.alt * Math.tan(20 * D2R) / VH, z = clamp(Math.round(Math.log2(2 * Math.PI * Math.cos(clamp(view.lat, -80, 80) * D2R) / (256 * px))) - (low ? 1 : 0), 3, 13), n = 2 ** z, paused = Date.now() < tilePause;
  if (soft) soft.z = z;
  let pend = 0;
  for (let j = 0; j <= 9; j++) for (let i = 0; i <= 14; i++) {
    const p = pick(i / 14 * VW, j / 9 * VH); if (!p || Math.abs(p[0]) > 85) continue;
    const x = Math.min(n - 1, Math.floor((p[1] + 180) / 360 * n)), s = Math.sin(p[0] * D2R), y = clamp(Math.floor((.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n), 0, n - 1), k = `${z}/${y}/${x}`;
    let t = tiles.get(k); if (!t) { if (paused) continue; t = makeTile(z, x, y, k); tiles.set(k, t); }
    if (t.seen !== now && (!t.ok || (t.mesh && t.fade < 1))) pend++; t.seen = now;
  }
  for (const [k, t] of tiles) if (t.seen !== now && (!t.ok || (!pend && (t.z !== z || tiles.size > 90)))) dropTile(k, t);
  return busy;
}
function dropTile(k, t) { tiles.delete(k); t.stop.abort(); t.img?.close(); if (t.mesh) { tileGroup.remove(t.mesh); t.mesh.geometry.dispose(); t.mesh.material.uniforms.map.value.dispose(); t.mesh.material.dispose(); } }

/* ───────── global forecast grid: 768 points, 72 hours ───────── */
let grid = null, gridRaw = null, gridBusy = false, gridTimer = 0, gridTries = 0; // gridRaw may be only partly loaded
const idb = () => db ??= new Promise((r, x) => { const q = indexedDB.open('weathernerd', 1); q.onupgradeneeded = () => q.result.createObjectStore('k'); q.onsuccess = () => { q.result.onclose = () => { db = null; }; r(q.result); }; q.onerror = () => { db = null; x(q.error); }; });
async function putGrid(k, g) { try { const d = await idb(); await new Promise((r, x) => { const t = d.transaction('k', 'readwrite'); g ? t.objectStore('k').put(g, k) : t.objectStore('k').delete(k); t.oncomplete = r; t.onerror = t.onabort = x; }); } catch { } }
async function readGrid(k) { try { const d = await idb(); return await new Promise((r, x) => { const q = d.transaction('k').objectStore('k').get(k); q.onsuccess = () => r(q.result); q.onerror = x; }); } catch { return null; } }
let saveNext = null, saving = null, gridSaved = false; // batches arrive faster than they can be written: only the newest state is saved
function savePending(raw) { saveNext = raw; saving ??= (async () => { while (saveNext) { const g = saveNext; saveNext = null; await putGrid('pending', g); } saving = null; })(); }
function showGrid(raw) { box.note(raw.full ? 'global forecast full' : 'global forecast half'); grid = fillGrid(raw); feed('Global forecast', 'ok', '', grid.at); limitTime(); drawField(); extremes(); }
async function loadGrid() {
  if (gridBusy) return; gridBusy = true; clearTimeout(gridTimer);
  try {
    if (!gridRaw && !grid) { // first run: whatever this browser already has
      const c = await readGrid('grid'), p = await readGrid('pending');
      if (c?.v === 2 && c.t0 && hoursLeft(c) > 1) showGrid(c);
      if (canResume(p)) { gridRaw = p; if (halfDone(p) && (!grid || !grid.full || p.at - grid.at > 6 * 36e5)) showGrid(p); }
    }
    if (grid?.full && Date.now() - grid.at < 3 * 36e5) { feed('Global forecast', 'ok', '', grid.at); return; }
    if (!canResume(gridRaw)) gridRaw = newRaw();
    const raw = gridRaw, todo = JOBS.map((_, i) => i).filter(i => !raw.done[i]); let err = null, half = halfDone(raw);
    if (budget.today() + todo.length * 96 > 9600) throw new Error('Daily allowance used on this browser');
    if (!grid) feed('Global forecast', 'wait', 'loading');
    const one = async n => {
      const b = JOBS[n];
      try {
        const r = await getJSON(FC + `latitude=${b.map(p => -80 + 8 * p[0])}&longitude=${b.map(p => -180 + 7.5 * p[1])}&hourly=${GV}&forecast_days=3&timeformat=unixtime&wind_speed_unit=ms`, 45000);
        if (!applyBatch(raw, n, Array.isArray(r) ? r : [r])) { gridRaw = null; err ||= new Error('new forecast day'); return; }
        savePending(raw);
        if (!half && halfDone(raw)) { half = true; if (!grid?.full || Date.now() - grid.at > 6 * 36e5) showGrid(raw); }
      } catch (e) { err = e; }
    };
    const jobs = [];
    for (const n of todo) {
      for (let w; !err && (w = budget.wait(JOBS[n].length)) > 0;) await sleep(Math.min(w, 5000));
      if (err) break; budget.spend(JOBS[n].length); jobs.push(one(n));
    }
    await Promise.all(jobs); if (err) throw err;
    gridTries = 0; gridRaw = null; showGrid(raw); await saving; await putGrid('grid', raw); await putGrid('pending', null); gridSaved = true;
  } catch (e) {
    const lim = /limit|allowance/i.test(e.message) || e.status === 429;
    feed('Global forecast', 'bad', lim ? 'free limit reached, will retry' : 'not reachable, will retry', grid?.at);
    extremes();
    gridTimer = setTimeout(loadGrid, retryDelay(e, gridTries++)); note();
  } finally { gridBusy = false; }
}
const gridHour = () => hoursIn(grid) + offset;
const gridLive = () => !!grid && hoursLeft(grid) >= 0; // false once the whole grid is in the past
const AHEAD = 24, maxOff = () => gridLive() ? clamp(Math.floor(hoursLeft(grid) * 10) / 10, 1, AHEAD) : AHEAD; // the slider covers 24 hours, or less when the data ends sooner
function limitTime() { const m = maxOff(); $('time').max = m; $('play').textContent = playing ? 'Pause' : `Play ${Math.round(m)} h`; if (offset > m) setOffset(m); }

/* ───────── colour layers (computed on the GPU) ───────── */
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
const FIELD = new THREE.WebGLRenderTarget(1024, 512, { depthBuffer: false, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping });
FIELD.texture.colorSpace = THREE.NoColorSpace; fieldM.u.map.value.dispose(); fieldM.u.map.value = FIELD.texture;
const gridTex = new THREE.DataTexture(new Float32Array(NX * NY), NX, NY, THREE.RedFormat, THREE.FloatType);
const fieldMat = new THREE.ShaderMaterial({
  depthTest: false, depthWrite: false, blending: THREE.NoBlending, uniforms: { g: { value: gridTex }, lutT: { value: null }, A: { value: 0 }, B: { value: 1 }, lo: { value: 0 }, hi: { value: 0 }, sq: { value: 0 } },
  vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}',
  fragmentShader: `precision highp float;uniform highp sampler2D g;uniform sampler2D lutT;uniform float A,B,lo,hi,sq;varying vec2 vUv;
  float at(int i,int j){return texelFetch(g,ivec2((i+96)%${NX},clamp(j,0,${NY - 1})),0).r;}
  float cr(float a,float b,float c,float d,float t){return b+.5*t*(c-a+t*(2.*a-5.*b+4.*c-d+t*(3.*(b-c)+d-a)));}
  float row(int i,int j,float f){return cr(at(i-1,j),at(i,j),at(i+1,j),at(i+2,j),f);}
  void main(){float y=clamp((vUv.y*180.-10.)/8.,0.,${NY - 1}.),x=vUv.x*${NX}.;int j=min(int(y),${NY - 2}),i=int(x);float fy=y-float(j),fx=x-float(i);
  float v=clamp(cr(row(i,j-1,fx),row(i,j,fx),row(i,j+1,fx),row(i,j+2,fx),fy),lo,hi);if(sq>.5)v=sqrt(v);
  vec4 c=texture2D(lutT,vec2((clamp((v-A)/(B-A),0.,1.)*511.+.5)/512.,.5));gl_FragColor=vec4(c.rgb*c.a,c.a);}`
});
const fieldScene = new THREE.Scene(), flat = new THREE.Camera(); { const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), fieldMat); q.frustumCulled = false; fieldScene.add(q); }
let windU = null, windV = null, fieldFade = 1;
let fcv = null; // the same smoothing as the shader, on the processor
const curve = (a, b, c, d, t) => b + .5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
function cpuField(s, L) {
  const w = 288, h = 144, l = lut(L), lo = L.min ?? -1e9, hi = L.max ?? 1e9; fcv ??= Object.assign(document.createElement('canvas'), { width: w, height: h }); const x2 = fcv.getContext('2d', { willReadFrequently: true }), im = x2.createImageData(w, h), D = im.data;
  for (let y = 0, q = 0; y < h; y++) {
    const gy = clamp((90 - (y + .5) / h * 180 + 80) / 8, 0, NY - 1), j = Math.min(gy | 0, NY - 2), fy = gy - j, R = [-1, 0, 1, 2].map(d => clamp(j + d, 0, NY - 1) * NX);
    for (let x = 0; x < w; x++, q += 4) {
      const gx = (x + .5) / w * NX, i = gx | 0, fx = gx - i, a = (i + NX - 1) % NX, c = (i + 1) % NX, d = (i + 2) % NX, row = b => curve(s[b + a], s[b + i], s[b + c], s[b + d], fx);
      const v = clamp(curve(row(R[0]), row(R[1]), row(R[2]), row(R[3]), fy), lo, hi), k = clamp(((l.g(v) - l.A) / (l.B - l.A) * (l.n - 1)) | 0, 0, l.n - 1) * 4; D[q] = l.o[k]; D[q + 1] = l.o[k + 1]; D[q + 2] = l.o[k + 2]; D[q + 3] = l.o[k + 3];
    }
  }
  if (soft) { soft.field = { px: D, w, h }; return; } x2.putImageData(im, 0, 0); setTex(fieldM, fcv);
}
function drawField() {
  note(); invalidate();
  if (!gridLive()) { windU = windV = null; fieldM.visible = false; return; }
  const h = gridHour(), L = LAYERS[layer]; windU = slice(grid, 'u', h); windV = slice(grid, 'v', h);
  fieldM.visible = !!L.key; if (soft && !L.key) soft.field = null; if (!L.key) return;
  if (GFX || soft) return cpuField(slice(grid, L.key, h), L);
  gridTex.image.data.set(slice(grid, L.key, h)); gridTex.needsUpdate = true;
  const l = lut(L), u = fieldMat.uniforms; if (!l.tex) { l.tex = new THREE.DataTexture(new Uint8Array(l.o), l.n, 1); l.tex.minFilter = l.tex.magFilter = THREE.LinearFilter; l.tex.needsUpdate = true; }
  u.lutT.value = l.tex; u.A.value = l.A; u.B.value = l.B; u.lo.value = L.min ?? -1e9; u.hi.value = L.max ?? 1e9; u.sq.value = L.scale ? 1 : 0;
  renderer.setRenderTarget(FIELD); renderer.render(fieldScene, flat); renderer.setRenderTarget(null);
}
// the line under the legend: what the colours are, and how old
function note() {
  const n = $('gnote'), L = LAYERS[layer]; n.hidden = !L.key; if (!L.key) return;
  const old = grid && Date.now() - grid.at > 4 * 36e5; n.className = old || (grid && !gridLive()) ? 'warn' : '';
  n.textContent = !grid ? (feeds['Global forecast']?.state === 'bad' ? `No global colors right now: ${feeds['Global forecast'].msg}.` : 'Global colors are loading.') : !gridLive() ? `Global colors hidden: the last forecast, from ${when(grid.at)}, has run out.`
    : `Colors are approximate (one point every ~900 km). ${old ? `Old data, from ${when(grid.at)}.` : 'Click a place for its own forecast.'}`;
}
function renderLegend() {
  const L = LAYERS[layer]; $('legend').hidden = !L.key; if (!L.key) return; const l = lut(L), st = [];
  for (let i = 0; i <= 24; i++) { const k = Math.round(i / 24 * (l.n - 1)) * 4; st.push(`rgba(${l.o[k]},${l.o[k + 1]},${l.o[k + 2]},${Math.max(.15, l.o[k + 3] / 255)}) ${(i / 24 * 100).toFixed(1)}%`); }
  $('legend').innerHTML = `<i style="background:linear-gradient(90deg,${st})"></i>` + L.ticks.map(t => `<span style="left:${(l.g(t) - l.A) / (l.B - l.A) * 100}%">${L.f(t)}</span>`).join('') + `<em>${L.unit()}</em>`;
}
$('layers').innerHTML = Object.entries(LAYERS).map(([k, l]) => `<button data-k="${k}" aria-pressed="${k === layer}">${l.name}</button>`).join('');
$('layers').onclick = e => { const k = e.target.dataset?.k; if (!k) return; layer = k; box.note('view ' + k); store.set('layer', k); for (const b of $('layers').children) b.setAttribute('aria-pressed', b.dataset.k === k); fieldFade = reduced ? 1 : .15; drawField(); renderLegend(); loadRadar(); syncRadar(); };

/* ───────── wind particles ───────── */
const NP = small() ? 1300 : 2600, TL = 9, pl = new Float32Array(NP * TL * 3), pw = new Float32Array(NP * TL), pa = new Float32Array(NP), lat_ = new Float32Array(NP), lon_ = new Float32Array(NP), pc = new Float32Array(NP);
const wg = new THREE.BufferGeometry(); let NA = NP, trail = 0; // NA = how many are in use
wg.setAttribute('position', new THREE.BufferAttribute(pl, 3).setUsage(THREE.DynamicDrawUsage)); wg.setAttribute('a', new THREE.BufferAttribute(pw, 1).setUsage(THREE.DynamicDrawUsage));
{ const ix = new Uint16Array(NP * (TL - 1) * 2); let q = 0; for (let i = 0; i < NP; i++) for (let s = 0; s < TL - 1; s++) { ix[q++] = i * TL + s; ix[q++] = i * TL + s + 1; } wg.setIndex(new THREE.BufferAttribute(ix, 1)); }
const windM = new THREE.LineSegments(wg, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, vertexShader: 'attribute float a;varying float A;void main(){A=a;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: 'varying float A;void main(){gl_FragColor=vec4(1.,1.,1.,A);}' }));
windM.frustumCulled = false; windM.renderOrder = 58; scene.add(windM); lifted.push([windM, 1.0016]);
const tv = new THREE.Vector3();
function spawn(i) {
  const r = Math.min(Math.acos(1 / (1 + view.alt)), view.alt * .9) * Math.sqrt(Math.random()) * R2D, a = Math.random() * 6.283, c0 = view.lat * D2R, d = r * D2R;
  const la = Math.asin(Math.sin(c0) * Math.cos(d) + Math.cos(c0) * Math.sin(d) * Math.cos(a));
  lat_[i] = la * R2D; lon_[i] = wrap(view.lon + Math.atan2(Math.sin(a) * Math.sin(d) * Math.cos(c0), Math.cos(d) - Math.sin(c0) * Math.sin(la)) * R2D);
  pa[i] = 40 + Math.random() * 70; pos(lat_[i], lon_[i], 1.0016, tv); for (let k = 0; k < TL; k++) tv.toArray(pl, (i * TL + k) * 3); pc[i] = 0;
}
let windOn = store.get('windOn', !reduced), partInit = false;
const windShows = () => windOn && !low && !!windU;
function stepWind(dt) {
  windM.visible = windShows(); if (!windM.visible) return;
  if (!partInit) { for (let i = 0; i < NP; i++) { spawn(i); pa[i] *= Math.random(); } partInit = true; }
  const k = .014 * Math.min(view.alt, 2.2) * dt * 60, cx = cam.position, lim = Math.cos(Math.min(Math.acos(1 / (1 + view.alt)), view.alt * 1.15 + .002)) * cx.length();
  const op = lerp(.24, .62, clamp((view.alt - .05) / .4, 0, 1));
  trail += dt; const push = trail > .024; if (push) trail = 0; // tails keep the same length at any frame rate
  for (let i = 0; i < NA; i++) {
    const u = sample(windU, lat_[i], lon_[i]), v = sample(windV, lat_[i], lon_[i]), sp = Math.hypot(u, v), b = i * TL, b3 = b * 3;
    lat_[i] += v * k; lon_[i] = wrap(lon_[i] + u * k / Math.max(.12, Math.cos(lat_[i] * D2R))); pa[i] -= dt * 60; pc[i] = Math.min(1, pc[i] + dt * 3);
    if (push) pl.copyWithin(b3 + 3, b3, b3 + (TL - 1) * 3); pos(lat_[i], lon_[i], 1.0016, tv);
    if (pa[i] < 0 || Math.abs(lat_[i]) > 87 || tv.x * cx.x + tv.y * cx.y + tv.z * cx.z < lim) spawn(i); else tv.toArray(pl, b3);
    const A = op * clamp(.18 + sp / 15, 0, 1) * pc[i] * Math.min(1, pa[i] / 15);
    for (let s = 0; s < TL; s++) pw[b + s] = A * (1 - s / (TL - 1));
  }
  wg.setDrawRange(0, NA * (TL - 1) * 2); wg.attributes.position.needsUpdate = wg.attributes.a.needsUpdate = true;
}

/* ───────── the globe without the graphics chip ───────── */
let softN = 1.1e5, softBuf = null, softTimer = 0; const vA = new THREE.Vector3(), vB = new THREE.Vector3(), vC = new THREE.Vector3(), mvp = new THREE.Matrix4();
function drawSoft(sharp = false) {
  const { cv, ctx, small: sm } = soft, W = cv.width, H = cv.height, t0 = performance.now(); if (!soft.day) { ctx.fillStyle = '#05232a'; ctx.fillRect(0, 0, W, H); return; }
  const k = Math.min(1, Math.sqrt((sharp ? 6e5 : softN) / (W * H))), w = Math.max(80, W * k | 0), h = Math.max(60, H * k | 0); if (sm.width !== w || sm.height !== h) { sm.width = w; sm.height = h; softBuf = null; }
  const x = sm.getContext('2d', { willReadFrequently: true }); softBuf ??= x.createImageData(w, h); const c = cam.position, un = (v, a, b) => v.set(a, b, .5).unproject(cam).sub(c);
  un(vA, -1 + 1 / w, 1 - 1 / h); un(vB, 1 + 1 / w, 1 - 1 / h).sub(vA).divideScalar(w); un(vC, -1 + 1 / w, -1 - 1 / h).sub(vA).divideScalar(h);
  raster({ buf: new Uint32Array(softBuf.data.buffer), w, h, c: c.toArray(), d0: vA.toArray(), dx: vB.toArray(), dy: vC.toArray(), day: soft.day, sun: sun.value.toArray(), bg: 0xff2a2305, field: fieldM.visible && soft.field ? { ...soft.field, op: fieldM.u.op.value } : null, radar: radarM.visible && soft.radar ? { ...soft.radar, op: radarM.u.op.value } : null, tiles: tileOp > .3 && soft.z ? { z: soft.z, get: (a, b) => tiles.get(`${soft.z}/${b}/${a}`)?.px } : null });
  x.putImageData(softBuf, 0, 0); ctx.imageSmoothingEnabled = true; ctx.drawImage(sm, 0, 0, W, H);
  if (soft.seg) { ctx.strokeStyle = 'rgba(255,255,255,.4)'; ctx.lineWidth = 1; mvp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); strokes(ctx, soft.seg, mvp.elements, c.toArray(), W, H); }
  for (const e of shown) { const s = project(e.lat, e.lon); if (!s) continue; ctx.beginPath(); ctx.arc(s[0], s[1], e.size / 2 + 1, 0, 7); ctx.fillStyle = (KIND[e.kind] || KIND.other)[1]; ctx.fill(); ctx.strokeStyle = '#05232a'; ctx.stroke(); }
  if (PK?.mesh.visible) { const P = PK.mesh.geometry.attributes.position.array, n = PK.mesh.geometry.drawRange.count; ctx.fillStyle = '#e4eef6'; ctx.strokeStyle = '#05232a'; for (let i = 0; i < n; i++) { const s = project(...toLL(vA.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]))); if (!s || s[0] < 0 || s[0] > W || s[1] < 0 || s[1] > H) continue; ctx.beginPath(); ctx.moveTo(s[0], s[1] - 5); ctx.lineTo(s[0] + 5, s[1] + 4); ctx.lineTo(s[0] - 5, s[1] + 4); ctx.closePath(); ctx.fill(); ctx.stroke(); } }
  if (sharp) return; const ms = performance.now() - t0; softN = clamp(softN * (ms > 26 ? .85 : ms < 14 ? 1.08 : 1), 3e4, 3.5e5); // as sharp as this computer can manage while moving
  clearTimeout(softTimer); softTimer = setTimeout(() => { if (!raf || !camBusy) drawSoft(true); }, 160); // then once more, sharp, when it stops
}

/* ───────── radar (measured rain, newest scan) ───────── */
let radarOn = store.get('radar', true), radarT = 0;
// Radar belongs to the "Rain and snow" view only, and is not even downloaded until that view is opened
let radarBusy = false; const radarWanted = () => layer === 'rain' && radarOn;
async function loadRadar() {
  if (!radarWanted() || radarBusy || glLost) return; radarBusy = true;
  try {
    const j = await getJSON('https://api.rainviewer.com/public/weather-maps.json'), f = j.radar.past.at(-1); if (f.time === radarT) { feed('Rain radar', 'ok', '', f.time * 1e3); return; }
    if (GFX || soft) {
      const S = 512, cv = Object.assign(document.createElement('canvas'), { width: 2048, height: 2048 }), x2 = cv.getContext('2d', { willReadFrequently: true }); let good = 0;
      await Promise.all([...Array(16)].map(async (_, q) => { try { const b = await bitmap(`${j.host}${f.path}/512/2/${q % 4}/${q >> 2}/2/1_1.png`); x2.drawImage(b, q % 4 * S, (q >> 2) * S); b.close(); good++; } catch { } })); if (good < 16) throw 0;
      if (soft) soft.radar = { px: new Uint32Array(x2.getImageData(0, 0, 2048, 2048).data.buffer), n: 2048 }; else { setTex(radarM, cv); radarM.u.map.value.flipY = false; }
      radarM.ready = true; radarM.at = f.time * 1e3; radarT = f.time; feed('Rain radar', 'ok', '', radarM.at); invalidate(); return;
    }
    const Z = small() || low ? 2 : 3, n = 2 ** Z, S = 512, dst = new THREE.DataTexture(null, n * S, n * S); dst.minFilter = dst.magFilter = THREE.LinearFilter; dst.wrapS = THREE.RepeatWrapping; dst.source.dataReady = false; dst.needsUpdate = true; renderer.initTexture(dst);
    let k = 0, good = 0; const worker = async () => { while (k < n * n) { const q = k++, x = q % n, y = q / n | 0; try { const b = await bitmap(`${j.host}${f.path}/512/${Z}/${x}/${y}/2/1_1.png`, undefined, { premultiplyAlpha: 'premultiply' }); const s = new THREE.Texture(b); renderer.copyTextureToTexture(s, dst, null, new THREE.Vector2(x * S, y * S)); b.close(); good++; } catch { } } };
    await Promise.all([...Array(8)].map(worker));
    if (good < n * n && radarT) { dst.dispose(); throw 0; } if (!good) { dst.dispose(); throw 0; } // keep the last complete picture
    radarM.u.map.value.dispose(); radarM.u.map.value = dst; radarM.ready = true; box.note('radar loaded'); radarM.at = f.time * 1e3;
    if (good === n * n) { radarT = f.time; feed('Rain radar', 'ok', '', radarM.at); } else feed('Rain radar', 'bad', 'some areas are missing', radarM.at);
    invalidate();
  } catch { feed('Rain radar', 'bad', 'not reachable', radarM.at); } finally { radarBusy = false; renderKinds(); syncRadar(); }
}

function syncRadar() { if (!radarWanted() && feeds['Rain radar']) { delete feeds['Rain radar']; renderFeeds(); } invalidate(); }

/* ───────── aurora ───────── */
let kp = null, aur = null;
async function loadAurora() {
  try {
    const j = await getJSON('https://services.swpc.noaa.gov/json/ovation_aurora_latest.json');
    const cv = document.createElement('canvas'); cv.width = 360; cv.height = 181; const x = cv.getContext('2d'), im = x.createImageData(360, 181), a2 = new Float32Array(360 * 181);
    for (const [lo, la, v] of j.coordinates) { const X = (lo + 180) % 360, Y = 90 - la, q = Y * 360 + X; a2[q] = v; const a = clamp((v - 3) / 40, 0, 1); im.data.set([lerp(60, 190, a), 255, lerp(150, 190, a), Math.sqrt(a) * 215], q * 4); }
    aur = a2; x.putImageData(im, 0, 0); setTex(auroraM, cv); auroraM.ready = true; auroraM.at = Date.parse(j['Forecast Time'] || j['Observation Time']) || Date.now(); feed('Aurora', 'ok', '', auroraM.at);
  } catch { feed('Aurora', 'bad', 'not reachable', auroraM.at); }
  try { const l = (await getJSON('https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json')).at(-1), v = +(l.Kp ?? l[1]); kp = ok(v) ? v : null; } catch { kp = null; }
  renderKinds(); extremes();
}
const recent = (m, hours) => !!m.ready && Date.now() - m.at < hours * 36e5;

/* ───────── natural events ───────── */
const KIND = { quake: ['Earthquakes, 24 h', '#ff6fae'], storm: ['Tropical and severe storms', '#ffffff'], volcano: ['Volcanoes', '#ff4b33'], fire: ['Wildfires', '#ffa53d'], other: ['Floods, ice, dust and more', '#7ddcff'] };
const on = Object.assign({ quake: true, storm: true, volcano: false, fire: false, other: false, aurora: true, peaks: true }, store.get('on', {}));
let events = { quake: [], eonet: [], gdacs: [], alerts: null }; // alerts stays null until they have really been checked
async function loadQuakes() {
  try {
    const j = await getJSON('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson');
    events.quake = j.features.filter(f => f.properties.type === 'earthquake' && ok(f.properties.mag)).map(f => ({ kind: 'quake', lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], depth: f.geometry.coordinates[2], mag: f.properties.mag, title: `M${(+f.properties.mag).toFixed(1)} earthquake`, where: f.properties.place, t: f.properties.time, tsunami: f.properties.tsunami, felt: f.properties.felt, url: f.properties.url }));
    feed('Earthquakes', 'ok'); drawEvents();
  } catch { feed('Earthquakes', 'bad', 'not reachable'); }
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
  } catch { feed('NASA natural events', 'bad', 'not reachable'); }
}
async function loadGdacs() {
  try { events.gdacs = parseGdacs(await getJSON('https://www.gdacs.org/gdacsapi/api/events/geteventlist/EVENTS4APP', 30000)); feed('Disaster alerts', 'ok'); drawEvents(); }
  catch { feed('Disaster alerts', 'bad', 'not reachable'); }
}
async function loadAlerts() {
  try { events.alerts = parseAlerts(await getJSON('https://api.weather.gov/alerts/active?event=' + encodeURIComponent(ALERTS), 20000)); feed('US warnings', 'ok'); }
  catch { feed('US warnings', 'bad', 'not reachable'); if (stale('US warnings') || !feeds['US warnings'].at) events.alerts = null; }
  renderNow();
}
const natural = () => [...events.eonet, ...extra(events.gdacs, events.eonet)];
let evGroup = new THREE.Group(), evTime = { value: 0 }, shown = [], pulses = false; scene.add(evGroup); lifted.push([evGroup, 1.0022]);
const evMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, depthTest: false, uniforms: { time: evTime, dpr: { value: Math.min(devicePixelRatio, 2) } },
  vertexShader: 'attribute float size;attribute float pulse;attribute vec3 color;uniform float dpr;varying vec3 c;varying float p;varying float s;void main(){c=color;p=pulse;s=size;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_PointSize=size*(pulse>0.?3.:1.)*dpr;if(dot(position,cameraPosition)<1.)gl_Position=vec4(2.,2.,2.,1.);}',
  fragmentShader: 'uniform float time;varying vec3 c;varying float p;varying float s;void main(){float d=length(gl_PointCoord-.5)*2.;float core=p>0.?1./3.:1.;float a=smoothstep(core,core*.82,d);float rim=smoothstep(core*.62,core*.8,d)*a;vec3 k=mix(c,vec3(.02,.1,.12),rim*.75);if(p>0.){float t=fract(time*.45+p);float r=smoothstep(.09,0.,abs(d-mix(.3,1.,t)))*(1.-t);a=max(a,r*.9);if(d>core)k=c;}if(a<.02)discard;gl_FragColor=vec4(k,a);}'
});
function drawEvents() {
  evGroup.traverse(o => o.geometry?.dispose()); evGroup.clear();
  const N = natural(); shown = [...N.filter(e => e.kind === 'fire'), ...N.filter(e => e.kind !== 'fire'), ...events.quake].filter(e => on[e.kind] ?? true);
  const P3 = [], S = [], K = [], Q = [], v = new THREE.Vector3();
  shown.forEach((e, i) => { pos(e.lat, e.lon, 1.0022, v); P3.push(v.x, v.y, v.z); K.push(...hex((KIND[e.kind] || KIND.other)[1]).map(x => x / 255)); e.size = e.kind === 'quake' ? 4 + Math.max(0, e.mag - 2.5) * 4 : { storm: 15, volcano: 11, fire: 6 }[e.kind] ?? 9; S.push(e.size); Q.push(!reduced && (e.kind === 'storm' || (e.kind === 'quake' && e.mag >= 5.5)) ? .01 + (i * .37) % 1 : 0); });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P3, 3)); g.setAttribute('size', new THREE.Float32BufferAttribute(S, 1)); g.setAttribute('color', new THREE.Float32BufferAttribute(K, 3)); g.setAttribute('pulse', new THREE.Float32BufferAttribute(Q, 1));
  const p = new THREE.Points(g, evMat); p.renderOrder = 62; evGroup.add(p);
  const L = []; for (const e of shown) if (e.kind === 'storm' && e.track.length > 1) for (let i = 1; i < e.track.length; i++) L.push(...pos(e.track[i - 1][1], e.track[i - 1][0], 1.002, v).toArray(), ...pos(e.track[i][1], e.track[i][0], 1.002, v).toArray());
  if (L.length) { const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(L, 3)); const l = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: .9 })); l.renderOrder = 61; evGroup.add(l); }
  pulses = Q.some(q => q > 0); renderKinds(); renderNow(); relabel();
}
function renderKinds() {
  const n = k => k === 'quake' ? events.quake.length : natural().filter(e => e.kind === k).length;
  $('kinds').innerHTML = Object.entries(KIND).map(([k, [name, col]]) => `<label><input type="checkbox" data-k="${k}" ${on[k] ? 'checked' : ''}><i style="background:${col}"></i>${name}<b>${n(k) || '–'}</b></label>`).join('')
    + `<label><input type="checkbox" data-k="aurora" ${on.aurora ? 'checked' : ''}><i style="background:#5cffa5"></i>Aurora<b>${ok(kp) ? 'Kp ' + kp.toFixed(1) : '–'}</b></label>`
    + `<label><input type="checkbox" data-k="radar" ${radarOn ? 'checked' : ''}><i style="background:#3aa7ff"></i>Rain radar<b>${radarWanted() && radarT ? new Date(radarT * 1e3).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}</b></label>`
    + `<label><input type="checkbox" data-k="wind" ${windOn ? 'checked' : ''}><i style="background:#dff"></i>Moving wind<b></b></label>`
    + `<label><input type="checkbox" data-k="sat" ${baseU.satOn.value ? 'checked' : ''}><i style="background:#c9a36a"></i>Yesterday from orbit<b></b></label>`
    + `<label><input type="checkbox" data-k="peaks" ${on.peaks ? 'checked' : ''}><i style="background:#e4eef6"></i>Mountain peaks<b>${view.alt > PEAK_ALT ? 'zoom in' : ''}</b></label>`
    + `<label class="sw"><input type="checkbox" data-k="low" ${low ? 'checked' : ''}><i style="background:#ffd34d"></i>Low power<b>${low ? 'on' : 'off'}</b></label>`;
}
$('kinds').onchange = e => {
  const k = e.target.dataset.k, v = e.target.checked;
  if (k === 'low') setLow(v); else if (k === 'radar') { store.set('radar', radarOn = v); if (v && layer !== 'rain') $('layers').querySelector('[data-k=rain]').click(); else { loadRadar(); syncRadar(); } } else if (k === 'wind') { store.set('windOn', windOn = v); if (v && low) toast('Moving wind is paused while Low power is on'); } else if (k === 'sat') satellite(v); else { on[k] = v; store.set('on', on); if (k === 'peaks') relabel(); else if (k !== 'aurora') drawEvents(); }
  invalidate();
};
function setLow(v) { store.set('low', low = v); resize(); drawEvents(); relabel(); tileWant = true; loadBase('texday', baseU.day); loadBase('texnight', baseU.night); toast(v ? 'Low power: no moving wind, fewer redraws, lighter images' : 'Full quality'); }
async function satellite(v) {
  if (soft && v) { toast('Yesterday’s picture needs the graphics chip'); return renderKinds(); }
  if (!v) { baseU.satOn.value = 0; tileWant = true; return invalidate(); }
  const d = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
  if (baseU.sat.ready !== d) {
    toast('Loading yesterday’s satellite picture');
    const i = new Image(), w = low || small() ? 2048 : 4096; i.crossOrigin = 'anonymous';
    i.src = `https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.1.1&LAYERS=VIIRS_NOAA20_CorrectedReflectance_TrueColor&SRS=EPSG:4326&BBOX=-180,-90,180,90&WIDTH=${w}&HEIGHT=${w / 2}&FORMAT=image/jpeg&TIME=${d}`;
    try { await i.decode(); } catch { toast('NASA’s satellite picture is not reachable right now'); renderKinds(); return; }
    const t = tex(new THREE.Texture(i)); t.needsUpdate = true; baseU.sat.value.dispose(); baseU.sat.value = t; baseU.sat.ready = d;
  }
  baseU.satOn.value = 1; tileWant = true; if (layer !== 'none') $('layers').querySelector('[data-k=none]').click(); renderKinds(); invalidate(); toast(`Real picture from the NOAA-20 satellite, ${d}. The dark cap near the pole is polar night.`);
}
function eventAt(x, y) { let b = null, bd = 1e9; for (const e of shown) { const p = project(e.lat, e.lon, height(1.0022)); if (!p) continue; const d = Math.hypot(p[0] - x, p[1] - y); if (d < Math.max(10, e.size * .8) && d < bd) { b = e; bd = d; } } return b; }
let hv = 0;
function hover(e) {
  const n = performance.now(); if (n - hv < 50 || e.pointerType === 'touch') return; hv = n; const x = e.offsetX, y = e.offsetY, ev = eventAt(x, y), lab = labelAt(x, y), k = ev || lab ? -1 : peakAt(x, y), t = $('tip');
  canvas.style.cursor = ev || lab || k >= 0 ? 'pointer' : 'crosshair'; t.hidden = !ev && k < 0; if (!t.hidden) { t.textContent = ev ? `${ev.title}${ev.where ? ', ' + ev.where : ''}` : `${PK.name[k]}, ${Hg(PK.ele[k])}`; t.style.transform = `translate(${Math.min(x + 14, innerWidth - 270)}px,${y + 14}px)`; }
}
const labelAt = (x, y) => labs.find(l => l.vis && l.go && x > l.x - 8 && x < l.x + l.W2 - 6 && Math.abs(y - l.y) < 13);
function click(x, y) { const l = labelAt(x, y); if (l) return l.go(); const ev = eventAt(x, y); if (ev) return openPoint(ev.lat, ev.lon, { event: ev }); const k = peakAt(x, y); if (k >= 0) return openPeak(k); const p = pick(x, y); if (p) openPoint(p[0], p[1]); }

/* ───────── the column: natural events and interesting weather ───────── */
let nowRows = [], wxRows = [];
const short = (t, n = 46) => t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t;
const nearTo = w => w.replace(/^0 km \S+ of /, 'Near ').replace(/^(\d+) km /, (_, d) => Dist(+d) + ' '); // USGS writes km
const row = (i, col, title, sub, tag = '') => `<button data-i="${i}"><i style="background:${col}"></i><span><b>${esc(title)}</b>${tag}<small>${esc(sub)}</small></span></button>`;
function renderNow() {
  const A = events.alerts, tsu = (A || []).filter(a => a.tsunami);
  nowRows = pickNatural(events.quake, events.eonet, events.gdacs, 5 - Math.min(2, tsu.length));
  const tag = e => e.level === 'Red' || e.level === 'Orange' ? ` <em class="${e.level}">${e.level} alert</em>` : '';
  $('natural').innerHTML = tsu.map(a => `<a class="tsu" href="https://www.tsunami.gov" target="_blank" rel="noopener"><b>${esc(a.event)}</b><small>${esc(short(a.areas, 90))}. Follow official instructions.</small></a>`).join('')
    + nowRows.map((e, i) => row(i, (KIND[e.kind] || KIND.other)[1], e.title, e.kind === 'quake' ? `${short(nearTo(e.where || ''))}, ${ago(e.t)}${e.tsunami ? '. Tsunami possible: check official alerts' : ''}` : `${e.where && !e.title.includes(e.where) ? short(e.where) + ', ' : ''}${e.kind === 'fire' && ok(e.mag) ? `${(+e.mag).toLocaleString()} ${e.unit}, ` : ''}updated ${ago(e.t)}`, tag(e))).join('')
    + (nowRows.length || tsu.length ? '' : `<p class="mute">${feeds.Earthquakes?.state === 'bad' ? 'Event feeds are not reachable right now.' : 'Loading events'}</p>`)
    + `<p class="tsn">${!A ? (feeds['US warnings'] ? 'Couldn’t check tsunami alerts.' : 'Checking tsunami alerts.') : tsu.length ? '' : 'No US tsunami alerts.'} <a href="https://www.tsunami.gov" target="_blank" rel="noopener">Official tsunami site</a></p>`;
  extremes();
}
$('natural').onclick = e => { const b = e.target.closest('button'), v = b && nowRows[b.dataset.i]; if (v) { $('side').classList.remove('show'); openPoint(v.lat, v.lon, { event: v, fly: .5 }); } };
function extremes() {
  $('exh').textContent = `Interesting weather${offset ? `, in ${Math.round(offset)} h` : ''}`; wxRows = [];
  if (!offset) for (const a of (events.alerts || []).filter(a => !a.tsunami && ok(a.lat)).slice(0, 2)) wxRows.push({ L: [a.lat, a.lon], name: a.event + (a.n > 1 ? `s: ${a.n}` : ''), col: '#ff4b33', sub: `US, ${short(a.areas, 40)}` });
  if (gridLive()) {
    const h = gridHour(), S = { t: slice(grid, 't', h), w: slice(grid, 'w', h), p: slice(grid, 'p', h) }, later = hoursLeft(grid) - offset >= 24 ? slice(grid, 't', h + 24) : null, X = {};
    const c = (n, v, L, d = 1) => { if (!X[n] || v * d > X[n].v * d) X[n] = { v, L }; };
    for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i += rowStep(j)) { const k = j * NX + i, L = [-80 + 8 * j, -180 + 7.5 * i]; c('hot', S.t[k], L); c('cold', S.t[k], L, -1); c('wind', S.w[k], L); c('wet', S.p[k], L); if (later) { const d = later[k] - S.t[k]; if (!X.turn || Math.abs(d) > Math.abs(X.turn.v)) X.turn = { v: d, L }; } }
    const deg = d => `${Math.round(Math.abs(d) * (imperial ? 1.8 : 1))}°`;
    const say = { cold: ['#6fa8ff', v => `Coldest: ${T(v)}`], hot: ['#ff7a5c', v => `Hottest: ${T(v)}`], wind: ['#6fd08c', v => `Windiest: ${W(v)}`], wet: ['#5cc4ff', v => `Wettest: ${P(v)}/h`], turn: ['#ffd34d', v => `${v > 0 ? 'Warming' : 'Cooling'} ${deg(v)} in a day`] };
    for (const k in say) if (X[k]) wxRows.push({ L: X[k].L, name: say[k][1](X[k].v), col: say[k][0], sub: placeName(...X[k].L).title });
  }
  if (!offset && ok(kp) && kp >= 5) wxRows.unshift({ L: [66, view.lon], name: `Aurora storm: Kp ${kp.toFixed(1)}`, col: '#5cffa5', sub: 'Visible farther from the poles than usual' });
  $('extremes').innerHTML = (wxRows.map((x, i) => row(i, x.col, x.name, x.sub)).join('') || `<p class="mute">${!grid ? 'Waiting for the global forecast. Clicking a place still works.' : 'The last global forecast has run out. Waiting for a new one.'}</p>`) + (gridLive() ? '<p class="tsn">Estimates from a coarse world grid, not station records.</p>' : wxRows.length ? '<p class="tsn">World extremes appear once the global forecast loads.</p>' : '');
}
$('extremes').onclick = e => { const b = e.target.closest('button'), x = b && wxRows[b.dataset.i]; if (x) { $('side').classList.remove('show'); openPoint(...x.L, { fly: .7 }); } };
// a column on the right when there is room, otherwise part of the menu
function placeNow() { const n = $('now'), wide = innerWidth >= 1180, home = wide ? document.body : $('more'); if (n.parentNode !== home) wide ? home.append(n) : $('savedbox').after(n); n.classList.toggle('col', wide); const mode = wide || small(); if (n.mode !== mode) { n.mode = mode; for (const d of n.querySelectorAll('details')) d.open = store.get('open.' + d.id, mode); } } // folded by default where it would fill the left panel

/* ───────── mountain peaks ───────── */
// Sorted by isolation: the distance to the nearest higher ground. The first N are therefore always the ones that matter
// most at a given zoom, so the graphics card is only ever handed those. Unpacked the first time you zoom in.
let PK = null, pkLoading = false; const PEAK_ALT = .75, PEAK_MAX = 1500;
async function loadPeaks() {
  if (PK || pkLoading) return; pkLoading = true;
  // the website keeps this 4 MB list in its own file; the single-file version carries it inside the page
  let blob; try { if ($('peaks')?.textContent.trim()) blob = await embedded('peaks', 'application/gzip'); else { const r = await fetch('peaks.bin'); if (!r.ok) throw 0; blob = await r.blob(); } } catch { setTimeout(() => { pkLoading = false; invalidate(); }, 30000); return; }
  const rows = (await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).text()).split('\n'), n = rows.length;
  const o = { n, name: Array(n), key: Array(n), lat: new Float32Array(n), lon: new Float32Array(n), ele: new Uint16Array(n), iso: new Float32Array(n), v: new Float32Array(n * 3) }, v = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const [name, la, lo, ele, iso] = rows[i].split('|'); o.name[i] = name; o.key[i] = plain(name); o.lat[i] = la / 1000; o.lon[i] = lo / 1000; o.ele[i] = +ele; o.iso[i] = iso / 10; pos(o.lat[i], o.lon[i], 1.0014, v).toArray(o.v, i * 3);
    if (i % 12000 === 11999) await sleep(0);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PEAK_MAX * 3), 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('iso', new THREE.BufferAttribute(new Float32Array(PEAK_MAX), 1).setUsage(THREE.DynamicDrawUsage)); g.setDrawRange(0, 0);
  o.mesh = new THREE.Points(g, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, depthTest: false, uniforms: { cut: { value: 1 }, dpr: evMat.uniforms.dpr },
    vertexShader: 'attribute float iso;uniform float cut,dpr;varying float s;void main(){s=(12.+5.*clamp(log2(iso/cut)/4.,0.,1.))*max(dpr,1.);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_PointSize=s;if(dot(position,cameraPosition)<1.)gl_Position=vec4(2.,2.,2.,1.);}',
    fragmentShader: 'varying float s;void main(){vec2 p=gl_PointCoord;float d=p.y-.08-abs(p.x-.5)*1.7;float e=1.2/s;float a=smoothstep(0.,e,d)*smoothstep(0.,e,.94-p.y);if(a<.02)discard;float in_=smoothstep(.1,.1+e,d-.0)*smoothstep(0.,e,.84-p.y);gl_FragColor=vec4(mix(vec3(.02,.12,.16),mix(vec3(.78,.88,.95),vec3(1.),step(p.y,.5)),in_),a);}'
  })); o.mesh.frustumCulled = false; o.mesh.renderOrder = 60; scene.add(o.mesh); lifted.push([o.mesh, 1.0014]); PK = o; box.note('peaks loaded'); relabel();
}
// how many peaks matter at this zoom: those that stand alone for at least ~54 pixels
function peakCount() {
  if (!PK || !on.peaks || view.alt > PEAK_ALT) return 0; const cut = Math.max(.6, 2 * view.alt * Math.tan(20 * D2R) / VH * 6371 * (low ? 70 : 54)); PK.mesh.material.uniforms.cut.value = cut;
  let a = 0, b = PK.n; while (a < b) { const m = a + b >> 1; PK.iso[m] >= cut ? a = m + 1 : b = m; } return a;
}
let pkAt = [9, 0, 0, 0]; // where the current selection was made: direction and height
function drawPeaks() {
  if (on.peaks && view.alt < PEAK_ALT && !PK) loadPeaks(); if (!PK) return; const n = peakCount(), m = PK.mesh, c = cam.position, d = 1 + view.alt; m.visible = n > 0; if (!n) return;
  const cx = c.x / d, cy = c.y / d, cz = c.z / d, reach = Math.min(1.2, view.alt * Math.tan(20 * D2R) * Math.hypot(1, cam.aspect) * 1.9), was = pkAt;
  if (was[4] === n && Math.hypot(cx - was[0], cy - was[1], cz - was[2]) < reach * .3 && Math.abs(Math.log(view.alt / was[3])) < .15) return; pkAt = [cx, cy, cz, view.alt, n];
  const v = PK.v, P = m.geometry.attributes.position, I = m.geometry.attributes.iso, lim = Math.cos(reach) * 1.0014; let k = 0;
  for (let i = 0; i < n && k < PEAK_MAX; i++) if (v[i * 3] * cx + v[i * 3 + 1] * cy + v[i * 3 + 2] * cz > lim) { P.array[k * 3] = v[i * 3]; P.array[k * 3 + 1] = v[i * 3 + 1]; P.array[k * 3 + 2] = v[i * 3 + 2]; I.array[k++] = PK.iso[i]; }
  P.needsUpdate = I.needsUpdate = true; m.geometry.setDrawRange(0, k);
}
const openPeak = (i, o = {}) => { const c = placeName(PK.lat[i], PK.lon[i]).sub; openPoint(PK.lat[i], PK.lon[i], { title: PK.name[i], sub: 'Mountain peak' + (c && c !== 'Remote location' ? ', ' + c : ''), elev: PK.ele[i], peak: true, ...o }); };
function peakAt(x, y) {
  const n = peakCount(), g = n && groundAt(x, y); if (!g) return -1; const lim = Math.cos(Math.min(1, view.alt * .1)); let b = -1, bd = 10; const v = PK.v;
  for (let i = 0; i < n; i++) { if ((v[i * 3] * g.x + v[i * 3 + 1] * g.y + v[i * 3 + 2] * g.z) / 1.0014 < lim) continue; const p = project(PK.lat[i], PK.lon[i]), d = p ? Math.hypot(p[0] - x, p[1] - y) : 99; if (d < bd) { bd = d; b = i; } } return b;
}

/* ───────── city labels with live temperatures ───────── */
let lastLab = 0, labs = []; const tempC = new Map(); let tBusy = false, tHold = 0;
const fresh = (x, m = 90) => x && Date.now() - x.at < m * 6e4 ? x : null;
function updateLabels(now, movedView) {
  const doit = labelsDirty && now - lastLab > 260; if (doit) { labelsDirty = false; lastLab = now; layoutLabels(); }
  if (movedView || doit) for (const l of labs) { const p = project(l.lat, l.lon), s = l.el.style, vis = !!p; if (l.vis !== vis) { l.vis = vis; s.visibility = vis ? '' : 'hidden'; } if (p) { l.x = p[0]; l.y = p[1]; } if (p) s.transform = `translate3d(${p[0].toFixed(1)}px,${p[1].toFixed(1)}px,0)`; }
  return labelsDirty;
}
let boxAt = 0, boxSel = null, boxW = 0, boxMem = []; // measuring the panels forces a page layout, so not on every pass
function panels() { const n = performance.now(); if (n - boxAt > 900 || boxSel !== sel || boxW !== VW) { boxAt = n; boxSel = sel; boxW = VW; boxMem = ['side', 'dock', 'panel', 'now', 'zoomb'].map(k => { const b = $(k).getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; }); } return [...boxMem]; }
function layoutLabels() {
  const w = VW, h = VH, max = small() ? 12 : view.alt > 1.2 ? 20 : 30, boxes = panels(), out = [];
  const add = (l, W2, p = project(l.lat, l.lon)) => { l.W2 = W2; if (!p || p[0] < 8 || p[1] < 8 || p[0] > w - 20 || p[1] > h - 20) return false; const b = [p[0] - 8, p[1] - 14, p[0] + W2, p[1] + 14]; for (const q of boxes) if (b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1]) return false; boxes.push(b); out.push(l); return true; };
  if (sel) out.push({ lat: sel.lat, lon: sel.lon, W2: 12, id: 'sel', cls: 'sel', html: '<i></i>' }); // always shown, whatever it touches
  for (const e of shown) if (e.kind === 'storm' || (e.kind === 'volcano' && view.alt < 1.2)) add({ lat: e.lat, lon: e.lon, id: 'e' + e.title + e.lat, cls: 'ev', ev: e, html: `<span>${esc(e.title)}</span>` }, 20 + e.title.length * 7);
  const c = cam.position.clone().normalize(), R = Math.min(Math.acos(1 / (1 + view.alt)) * .93, view.alt * 1.3 * Math.max(1, cam.aspect)), lim = Math.cos(R); let n = 0; const lim2 = view.alt > 1.2 ? 700 : view.alt > .3 ? 9000 : C.n;
  // label temperatures are for now, so they are left off when the slider is on another hour or they have gone stale
  let at0 = 0, tries = 0; const cities = max => { for (let i = at0; i < lim2 && i < C.n && n < max; i++) { at0 = i + 1; if (C.v[i * 3] * c.x + C.v[i * 3 + 1] * c.y + C.v[i * 3 + 2] * c.z < lim) continue; const t = offset ? null : fresh(tempC.get(i)), wide = 62 + C.name[i].length * 7; const at = project(C.lat[i], C.lon[i]); if (!at || at[0] + wide - 14 > w || at[1] < 8 || at[1] > h - 20 || at[0] < 8) continue; if (++tries > 260) break; if (add({ lat: C.lat[i], lon: C.lon[i], id: 'c' + i, i, cls: 'city', html: `<i></i><span>${esc(C.name[i])}${t ? ` <b>${T(t.v, false)}</b>` : ''}</span>` }, wide, at)) n++; } };
  const np = peakCount(); cities(np ? max * .4 : max); tries = 0;
  if (np) { let k = 0; const v = PK.v, m = small() ? 7 : 16; for (let i = 0; i < np && k < m; i++) { if ((v[i * 3] * c.x + v[i * 3 + 1] * c.y + v[i * 3 + 2] * c.z) / 1.0014 < lim) continue; const wide = 82 + PK.name[i].length * 7, at = project(PK.lat[i], PK.lon[i]); if (!at || at[0] + wide - 14 > w || at[1] < 8 || at[1] > h - 20 || at[0] < 8) continue; if (++tries > 260) break; if (add({ lat: PK.lat[i], lon: PK.lon[i], id: 'p' + i, peak: i, cls: 'peak', html: `<span>${esc(PK.name[i])} <small>${Hg(PK.ele[i])}</small></span>` }, wide, at)) k++; } tries = 0; cities(max * .8); }
  const old = new Map(labs.map(l => [l.id, l]));
  labs = out.map(l => { const o = old.get(l.id); if (o) { old.delete(l.id); l.el = o.el; if (o.html !== l.html) l.el.innerHTML = l.html; } else { l.el = document.createElement('div'); l.el.className = 'lab ' + l.cls; l.el.innerHTML = l.html; $('labels').append(l.el); } l.go = l.peak !== undefined ? () => openPeak(l.peak) : l.ev ? () => openPoint(l.lat, l.lon, { event: l.ev }) : l.i !== undefined ? () => openPoint(l.lat, l.lon, { title: C.name[l.i], sub: country(C.cc[l.i]) }) : null; return l; });
  for (const l of labs) l.vis = undefined;
  for (const o of old.values()) o.el.remove();
  clearTimeout(layoutLabels.t); layoutLabels.t = setTimeout(cityTemps, 900);
}
async function cityTemps() {
  if (tBusy || offset || Date.now() < tHold || budget.today() > 8200) return;
  const want = labs.filter(l => l.i !== undefined && !fresh(tempC.get(l.i), 60)).map(l => l.i); if (!want.length) return;
  tBusy = true;
  try { const r = await getJSON(FC + `latitude=${want.map(i => C.lat[i])}&longitude=${want.map(i => C.lon[i])}&current=temperature_2m`), L = Array.isArray(r) ? r : [r]; budget.spend(want.length); L.forEach((d, q) => tempC.set(want[q], { v: d.current.temperature_2m, at: Date.now() })); relabel(); }
  catch (e) { tHold = Date.now() + retryDelay(e, 2); } finally { tBusy = false; }
}

/* ───────── saved places ───────── */
let saved = store.get('saved', []); const savedT = new Map(); const pkey = s => `${s.lat.toFixed(2)},${s.lon.toFixed(2)}`;
const isSaved = s => saved.some(x => pkey(x) === pkey(s));
function toggleSaved(s) { saved = isSaved(s) ? saved.filter(x => pkey(x) !== pkey(s)) : [...saved, { title: s.title, sub: s.sub, lat: s.lat, lon: s.lon, elev: s.elev }].slice(-20); const at = Date.now(); store.set('saved', saved); store.set('savedAt', at); putGrid('saved', { at, list: saved }); renderSaved(); loadSaved(); }
// localStorage reaches the disk with a delay, so a quick reload could lose a new place; the database copy is immediate
async function restoreSaved() { const c = await readGrid('saved'); if (c && c.at > store.get('savedAt', 0)) { saved = c.list; store.set('saved', saved); store.set('savedAt', c.at); renderSaved(); if (sel) renderPanel(); } }
function renderSaved() {
  $('savedbox').hidden = !saved.length;
  $('saved').innerHTML = saved.map((s, i) => { const t = fresh(savedT.get(pkey(s))); return `<button data-i="${i}">${t ? icon(t.code, t.day, 24) : '<svg width="24" height="24"></svg>'}<span>${esc(s.title)}</span><b>${t ? T(t.v, false) : ''}</b></button>`; }).join('');
}
$('saved').onclick = e => { const b = e.target.closest('button'), s = b && saved[b.dataset.i]; if (s) openPoint(s.lat, s.lon, { title: s.title, sub: s.sub, elev: s.elev, fly: .25 }); };
async function loadSaved() {
  const want = saved.filter(s => !fresh(savedT.get(pkey(s)), 30)); if (!want.length || budget.today() > 9000) return;
  try { const r = await getJSON(FC + `latitude=${want.map(s => s.lat.toFixed(4))}&longitude=${want.map(s => s.lon.toFixed(4))}&current=temperature_2m,weather_code,is_day`), L = Array.isArray(r) ? r : [r]; budget.spend(want.length); L.forEach((d, q) => savedT.set(pkey(want[q]), { v: d.current.temperature_2m, code: d.current.weather_code, day: d.current.is_day, at: Date.now() })); renderSaved(); } catch { }
}

/* ───────── one place, everything ───────── */
let sel = null, data = null, reqN = 0, leave = null, again = 0; const seen = new Map(); // recently opened places
async function openPoint(lat, lon, o = {}) {
  // the map stays put unless the panel would cover the place
  const at = project(lat, lon), hid = !at || (small() ? at[1] > VH * .42 || at[1] < 120 : at[0] > VW - 460);
  lon = wrap(lon); if (!o.title && !o.event) { const k = saved.find(x => pkey(x) === pkey({ lat, lon })); if (k) o = { ...o, title: k.title, sub: k.sub, elev: k.elev }; }
  const n = ++reqN, nm = o.title ? { title: o.title, sub: o.sub || '' } : placeName(lat, lon);
  sel = { lat, lon, ...nm, event: o.event, auto: !o.title, elev: o.elev }; data = seen.get(pkeyx(sel)) || null; if (data && Date.now() - data.at > 10 * 6e4) data = null;
  document.body.classList.add('open'); $('panel').hidden = false; $('panel').scrollTop = 0; $('side').classList.remove('show'); $('tip').hidden = true;
  try { history.replaceState(null, '', `#${lat.toFixed(4)},${lon.toFixed(4)}`); } catch { }
  if (o.fly || hid) { aside = true; flyTo(lat, lon, o.fly); } box.note(o.peak ? 'opened a peak' : 'opened a place'); relabel(); renderPanel(); if (!data) await loadPoint(n);
}
const pkeyx = s => `${s.lat.toFixed(3)},${s.lon.toFixed(3)}`;
const norm = d => ({ src: 'Open-Meteo', off: d.utc_offset_seconds, tz: d.timezone_abbreviation, elev: d.elevation, cur: d.current, h: d.hourly, d: d.daily, at: Date.now() });
async function loadPoint(n = reqN) {
  const s = sel; if (!s) return; leave?.abort(); const L = (leave = new AbortController()).signal, q = `latitude=${s.lat.toFixed(4)}&longitude=${s.lon.toFixed(4)}`, live = () => n === reqN, up = ok(s.elev) ? `&elevation=${Math.round(s.elev)}` : '';
  const om = u => getJSON(u, 15000, L).catch(() => null);
  const pOM = getJSON(FC + `${q}${up}&current=${HV.slice(0, 13).filter(x => x !== 'precipitation_probability')},is_day&hourly=${HV}&daily=${DV}&forecast_days=10&past_days=1&timezone=auto&timeformat=unixtime&wind_speed_unit=ms`, 20000, L)
    .then(d => { budget.spend(5); feed('Open-Meteo places', 'ok'); return norm(d); }).catch(e => { if (!L.aborted) feed('Open-Meteo places', 'bad', e.status === 429 || /limit/i.test(e.message) ? 'free limit reached' : 'not reachable'); return null; });
  const extra = Promise.all([om(`https://air-quality-api.open-meteo.com/v1/air-quality?${q}&timezone=auto&current=us_aqi,pm2_5,pm10,dust,ozone,nitrogen_dioxide`), om(`https://marine-api.open-meteo.com/v1/marine?${q}&current=wave_height,wave_period,wave_direction,sea_surface_temperature,ocean_current_velocity`)]);
  const old = data?.fail ? null : data;
  const show = (d, done) => { data = Object.assign({ air: old?.air, sea: old?.sea, sources: [] }, d, { checked: done }); if (done) { seen.set(pkeyx(s), data); if (seen.size > 40) seen.delete(seen.keys().next().value); say(); share(s, data); } renderPanel(); };
  // 1. Show the first good answer quickly. 2. Ask every other source. 3. Replace it with the blend of them all.
  const pModels = models(q + up, L), gotB = Promise.withResolvers?.() ?? (() => { const o = {}; o.promise = new Promise(r => { o.resolve = r; }); return o; })();
  const pStations = pOM.then(async d => { const e = d?.elev ?? (await gotB.promise)?.elev; return ok(e) ? stations(s, e, L) : null; }).catch(() => null);
  const a = await Promise.race([pOM, sleep(6000)]); if (!live()) return; if (a && !old) show(a);
  const b = await getJSON(`https://api.met.no/weatherapi/locationforecast/2.0/complete?lat=${s.lat.toFixed(4)}&lon=${s.lon.toFixed(4)}${ok(s.elev ?? a?.elev) ? '&altitude=' + Math.round(clamp(s.elev ?? a.elev, -400, 8900)) : ''}`, 20000, L)
    .then(async j => { const r = reshapeMet(j, s, Date.now(), a ? null : (await Promise.race([extra, sleep(3000)]))?.[0]); // the air quality reply knows the real time zone
      feed('MET Norway places', 'ok'); return r; }).catch(() => { if (!L.aborted) feed('MET Norway places', 'bad', 'not reachable'); return null; });
  gotB.resolve(b); if (!live()) return; if (!a && b && !old) show(b);
  const [om2, list] = await Promise.all([pOM, pModels]); if (!live()) return;
  const src = [...(list.length ? list : om2 ? [{ name: 'Best local model', h: om2.h }] : []), ...(b ? [{ name: 'MET Norway', h: b.h }] : [])], base = om2 || b;
  if (!base) { if (!old) data = { fail: 1 }; else { data = old; data.missed = true; } return renderPanel(); }
  // 4. Nudge the next hours towards what stations nearby actually measure
  const mixed = blend(base, src), finish = m => show(m ? { ...applyShift(mixed, m.fix), near: m.near } : mixed, true);
  const m = await Promise.race([pStations, sleep(4000).then(() => 'late')]); if (!live()) return;
  if (m === 'late') { finish(null); pStations.then(x => { if (x && live()) finish(x); }); } else finish(m);
  // some services were over the per-minute limit: don't keep the thin answer, ask again shortly
  if (!list.length && feeds['National weather models']?.msg === 'free limit reached') { seen.delete(pkeyx(s)); clearTimeout(again); again = setTimeout(() => { if (live() && sel) loadPoint(); }, window.__wnRetry ?? 65000); }
  const [air, sea] = await extra; if (!live()) return; if (air?.current) data.air = air.current; if (sea) data.sea = ok(sea.current?.wave_height) ? sea.current : null; renderPanel();
}
// what nearby stations measured, and how far off the same blend is at those stations
async function stations(s, elev, L) {
  const now = Date.now() / 1e3, list = nearby(STATIONS, s.lat, s.lon, elev); if (!list.length) return null;
  const got = (await Promise.all(list.map(x => getJSON(`https://mesonet.agron.iastate.edu/json/current.py?network=${x.net}&station=${encodeURIComponent(x.id)}`, 9000, L).then(j => { const r = reading(j, now); return r && { ...x, ...r }; }).catch(() => null)))).filter(Boolean);
  if (L.aborted) return null; if (!got.length) { feed('Weather stations', 'bad', 'no recent reading nearby'); return null; }
  feed('Weather stations', 'ok', '', Math.max(...got.map(x => x.t)) * 1e3);
  try {
    const r = await askModels(`latitude=${got.map(x => x.lat)}&longitude=${got.map(x => x.lon)}&elevation=${got.map(x => x.elev)}&hourly=temperature_2m&past_days=1&forecast_days=1`, 9000, L); budget.spend(got.length);
    (Array.isArray(r) ? r : [r]).forEach((d, i) => { const S = splitModels(d); got[i].model = center(S.map(q => valueAt(q.h, 'temperature_2m', got[i].t)), 3, S.map(q => q.w)); });
  } catch { }
  return { near: got[0], fix: correction(got) };
}
// every national model in one request; a name the service has retired is dropped and the rest are asked again
const retired = new Set();
async function askModels(rest, ms, L) {
  for (;;) { const ids = Object.keys(MODELS).filter(i => !retired.has(i)); try { return await getJSON(FC + `${rest}&models=${ids}&timeformat=unixtime`, ms, L); } catch (e) { const bad = e.status === 400 && !L.aborted && ids.find(i => new RegExp(`\\b${i}\\b`).test(e.message)); if (!bad) throw e; retired.add(bad); } }
}
async function models(q, L) {
  try {
    const d = await askModels(`${q}&hourly=${BV}&forecast_days=10&past_days=1&timezone=auto&wind_speed_unit=ms`, 25000, L), l = splitModels(d);
    budget.spend(Math.ceil((Object.keys(MODELS).length - retired.size) * BV.length / 10)); feed('National weather models', l.length > 1 ? 'ok' : 'bad', 'no data for this spot'); return l;
  } catch (e) { if (!L.aborted) feed('National weather models', 'bad', e.status === 429 || /limit/i.test(e.message) ? 'free limit reached' : 'not reachable'); return []; }
}
// the map label and saved list show the same number as the panel
function share(s, D) { const v = valueAt(D.h, 'temperature_2m', Date.now() / 1e3), c = nearestCity(s.lat, s.lon); if (!ok(v)) return; if (c && c.km < 2) tempC.set(c.i, { v, at: Date.now() }); if (isSaved(s)) { savedT.set(pkey(s), { v, code: D.h.weather_code[hourIndex(D.h, Date.now() / 1e3)], day: D.cur.is_day, at: Date.now() }); renderSaved(); } relabel(); }
const say = () => { $('say').textContent = `${sel.title}: ${T(valueAt(data.h, 'temperature_2m', Date.now() / 1e3))}, ${WMO[data.h.weather_code[hourIndex(data.h, Date.now() / 1e3)]] || ''}`; };
const lt = (t, off, o) => fmtDate((t + off) * 1e3, { timeZone: 'UTC', ...o });
const hm = { hour: 'numeric', minute: '2-digit' };

// rain, snow and gusts are stamped at the end of their hour, so "this hour" is the next entry
const ENDS = new Set(['precipitation', 'precipitation_probability', 'snowfall', 'wind_gusts_10m']);
function notes(D, i, x) {
  const h = D.h, N = [], dp = i >= 3 && ok(h.pressure_msl[i]) && ok(h.pressure_msl[i - 3]) ? h.pressure_msl[i] - h.pressure_msl[i - 3] : null, nx = (k, n) => { const s = i + (ENDS.has(k) ? 1 : 0); return h[k].slice(s, s + n).filter(ok); }, wc = ok(x.temperature_2m) && ok(x.wind_speed_10m) ? chill(x.temperature_2m, x.wind_speed_10m) : 0, whole = h.time.length > i + 24;
  if (wc <= -48) N.push('Exposed skin can freeze in under 5 minutes in this wind chill.'); else if (wc <= -39) N.push('Exposed skin can freeze in about 5 to 10 minutes in this wind chill.'); else if (wc <= -27) N.push('Exposed skin can freeze in 10 to 30 minutes in this wind chill.');
  if (ok(dp) && dp <= -3) N.push(`Pressure has dropped ${Pr(-dp)} in 3 hours. That is a fast fall, usually a front or low moving in.`); else if (ok(dp) && dp >= 3) N.push(`Pressure is up ${Pr(dp)} in 3 hours, so conditions are usually settling.`);
  const cp = Math.max(0, ...nx('cape', 24)); if (cp >= 1000) N.push(`CAPE peaks at ${Math.round(cp)} J/kg in the next 24 hours, enough energy for ${cp > 2500 ? 'severe ' : ''}thunderstorms if something triggers them.`);
  const g = Math.max(0, ...nx('wind_gusts_10m', 24)); if (g > 20) N.push(`Gusts could reach ${W(g)} in the next 24 hours.`);
  const sn = nx('snowfall', 24).reduce((a, b) => a + b, 0), r = nx('precipitation', 24).reduce((a, b) => a + b, 0); if (sn >= 2) N.push(`About ${Sn(sn)} of new snow in the next 24 hours.`); else if (r >= 10) N.push(`About ${P(r)} of rain in the next 24 hours.`); else if (r < .1 && whole) N.push('Dry for the next 24 hours.');
  if (whole) { const d = h.temperature_2m[i + 24] - h.temperature_2m[i]; if (Math.abs(d) >= 8) N.push(`${d > 0 ? 'Warmer' : 'Colder'} 24 hours later by ${Math.round(Math.abs(d) * (imperial ? 1.8 : 1))}°.`); }
  if (aur && !offset && recent(auroraM, 3)) { const v = aur[clamp(90 - Math.round(sel.lat), 0, 180) * 360 + Math.round(sel.lon + 180) % 360]; if (v >= 10 && !x.is_day) N.push(`Aurora chance overhead is about ${Math.round(v)}%${x.cloud_cover < 40 ? ', and the sky is mostly clear' : ', but clouds are in the way'}.`); }
  return N.slice(0, 2); // most important first; more than two is noise
}
const opened = store.get('opened', {}); // which panel sections the user has open; closed ones are not built at all
$('body').addEventListener('click', e => {
  const m = e.target.closest('summary'), k = m?.parentNode.dataset.d; if (!k) return; e.preventDefault();
  opened[k] = !opened[k]; store.set('opened', opened); renderPanel(); $('body').querySelector(`[data-d=${k}] summary`)?.focus();
});
const fold = (k, name, inside, cls = '') => `<details class="${cls}" data-d="${k}" ${opened[k] ? 'open' : ''}><summary>${name}</summary>${opened[k] ? inside() : ''}</details>`;
const VERDICT = ['The forecasts agree closely.', 'The forecasts differ somewhat.', 'The forecasts disagree, so be careful with these numbers.'];
function second(D, now) {
  if (!D.checked) return '<p class="verdict v3 mute">Checking other forecasts</p>';
  const c = opinions(D.sources, now); if (!c) return `<p class="verdict v3 mute">${D.sources.length > 1 ? 'Too few forecasts reach this time to compare.' : `Only ${esc(D.src)} answered, so these numbers are from one source.`}</p>`;
  const K = [['temp', 'Temp', T], ['wind', 'Wind', v => W(v, false)], ['hi', 'High', T], ['lo', 'Low', T], ['wet', 'Precip', P]], cell = (o, [k, , f]) => `<td${o !== c.mid && ok(o[k]) && k !== 'wet' && Math.abs(o[k] - c.mid[k]) > 3 ? ' class="far"' : ''}>${k === 'wind' ? f(o[k]) : f(o[k], false)}</td>`;
  return `<p class="verdict v${c.worst}">${VERDICT[c.worst]}${c.wet && c.wet < c.of ? ` ${c.wet} of ${c.of} expect rain or snow in the next 24 hours.` : ''}</p>
  ${fold('src', `Compare ${c.S.length} forecasts`, () => `<table class="cmp"><thead><tr><th scope="col">${offset ? `In ${Math.round(offset)} h` : 'Now'}</th>${K.map(k => `<th scope="col">${k[1]}</th>`).join('')}</tr></thead><tbody><tr class="mid"><th scope="row">Blend of ${c.S.length}</th>${K.map(k => cell(c.mid, k)).join('')}</tr>${c.S.map(o => `<tr><th scope="row">${esc(o.name)}</th>${K.map(k => cell(o, k)).join('')}</tr>`).join('')}</tbody></table>
  <p class="key">The main numbers are the blend: half the best local model, half the average of the others without outliers, and the most common sky.${D.shift ? ` Nearby stations then moved the temperature now by ${D.shift.shift > 0 ? '+' : '−'}${Math.abs(D.shift.shift * (imperial ? 1.8 : 1)).toFixed(1)}°.` : ''} High, low and precipitation cover 24 hours. Some services share data, so agreement isn’t proof.</p>`)}`;
}
// The panel is a list of sections; only those whose content changed are touched, so dragging time stays smooth
let parts = [];
function paint(list) {
  const p = $('body'); while (p.children.length > list.length) { p.lastChild.remove(); parts.pop(); }
  list.forEach((h, i) => { if (!p.children[i]) p.append(document.createElement('div')); if (parts[i] !== h) p.children[i].innerHTML = parts[i] = h; });
}
function renderPanel() {
  const p = $('body'), s = sel; if (!s) return; const e = s.event; panelAt = performance.now(); $('save').textContent = isSaved(s) ? 'Saved ✓' : 'Save'; $('save').setAttribute('aria-pressed', isSaved(s));
  const evH = e ? `<section class="event"><b>${esc(e.title)}</b><p>${e.kind === 'quake' ? `${esc(nearTo(e.where || ''))}. ${Dist(e.depth)} deep, ${ago(e.t)}.${e.felt ? ` ${e.felt} people reported feeling it.` : ''}${e.tsunami ? ' Flagged for possible tsunami: check official warnings.' : ''}` : `${esc(e.cat)}, last update ${ago(e.t)}.${ok(e.mag) ? ` Reported size ${(+e.mag).toLocaleString()} ${esc(e.unit)}.` : ''}`}</p>${/^https?:/.test(e.url) ? `<a href="${esc(e.url)}" target="_blank" rel="noopener">Official report</a>` : ''}</section>` : '';
  const head = `<h1>${esc(s.title)}</h1><p class="where">${esc(s.sub)}${s.sub ? '<br>' : ''}${coord(s.lat, s.lon)}${data?.elev !== undefined ? `, ${Hg(data.elev)} elevation` : ''}</p>`;
  if (!data) { paint([head + evH + '<p class="mute loading">Getting the forecast for this exact spot</p>']); return; }
  if (data.fail) { paint([head + evH + '<p>No forecast service answered for this spot. Check your connection, then try again.</p><button id="retry" class="btn">Try again</button>']); $('retry').onclick = () => { data = null; renderPanel(); loadPoint(); }; return; }
  const D = data, h = D.h, now = Date.now() / 1e3 + offset * 3600, i = hourIndex(h, now), x = {}, age = Date.now() - D.at;
  if (!covers(D, now)) { paint([head + evH + `<p class="warn">This forecast was loaded ${when(D.at)} and doesn’t reach the time you picked.</p><button id="retry" class="btn">Load again</button>`]); $('retry').onclick = () => { data = null; renderPanel(); loadPoint(); }; return; }
  const SMOOTH = ['temperature_2m', 'apparent_temperature', 'relative_humidity_2m', 'dew_point_2m', 'pressure_msl', 'cloud_cover', 'wind_speed_10m', 'visibility', 'soil_temperature_0cm', 'wind_speed_180m', 'uv_index'];
  for (const v of HV) x[v] = SMOOTH.includes(v) ? valueAt(h, v, now) : h[v][i + (ENDS.has(v) ? 1 : 0)] ?? null;
  if (!offset && age < 36e5 && D.sources.length < 2) for (const v in D.cur) if (ok(D.cur[v]) && v in x && !ENDS.has(v)) x[v] = D.cur[v];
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
  if (D.sea && !offset) { a('Waves', Hg0(D.sea.wave_height), ok(D.sea.wave_period) ? `every ${D.sea.wave_period} s${ok(D.sea.wave_direction) ? ` from ${compass(D.sea.wave_direction)}` : ''}` : ''); a('Sea temperature', T(D.sea.sea_surface_temperature)); a('Ocean current', ok(D.sea.ocean_current_velocity) ? W(D.sea.ocean_current_velocity / 3.6) : '–'); }
  if (ok(D.d.sunrise[di]) && D.d.sunset[di] > D.d.sunrise[di]) { const L = D.d.sunset[di] - D.d.sunrise[di]; a('Sunrise', lt(D.d.sunrise[di], D.off, hm)); a('Sunset', lt(D.d.sunset[di], D.off, hm), `${Math.floor(L / 3600)} h ${Math.round(L % 3600 / 60)} min of daylight`); }
  a('Moon', moon().split(',')[0], moon().split(', ')[1]);
  const nq = events.quake.map(q => [km(s.lat, s.lon, q.lat, q.lon), q]).sort((m, n) => m[0] - n[0])[0]; if (nq) a('Nearest quake today', `M${nq[1].mag.toFixed(1)}`, `${Dist(nq[0])} away, ${ago(nq[1].t)}`);
  const ne = natural().map(q => [km(s.lat, s.lon, q.lat, q.lon), q]).sort((m, n) => m[0] - n[0])[0]; if (ne) a('Nearest natural event', esc(ne[1].cat || (KIND[ne[1].kind] || KIND.other)[0]), `${esc(ne[1].title)}, ${Dist(ne[0])} away`);
  const N = notes(D, i, x), W0 = x.wind_direction_10m, days = D.d.time.length - di;
  const old = age > 60 * 6e4 || D.missed ? `<p class="warn">${age > 60 * 6e4 ? 'Old forecast' : 'Couldn’t refresh'}: loaded ${when(D.at)}.</p>` : '';
  paint([head + evH + old, `<p class="when">${offset ? 'Forecast for' : 'Now,'} ${lt(now, D.off, { weekday: 'short', ...hm })} <span>${esc(D.tz)}</span></p>
  <div class="hero">${icon(x.weather_code, x.is_day, 76)}<div><strong>${T(x.temperature_2m)}</strong><span>${WMO[x.weather_code] || ''}</span><span class="mute">Feels like ${T(x.apparent_temperature)}</span></div></div>
  <div class="windrow"><svg viewBox="-50 -50 100 100" width="92" height="92" role="img" aria-label="${ok(W0) ? `Wind from ${compass(W0)}` : 'Wind direction unknown'}"><circle r="38" fill="none" stroke="#3b6d73" stroke-width="2"/>${[...Array(24)].map((_, k) => `<path d="M0-38V${k % 6 ? -34 : -30}" stroke="#7fa9a8" transform="rotate(${k * 15})"/>`).join('')}<text y="-41" text-anchor="middle">N</text>${ok(W0) ? `<g transform="rotate(${W0 + 180})"><path d="M0-27L9 16 0 9-9 16z" fill="#ff6fae"/></g>` : ''}</svg><div><b>${W(x.wind_speed_10m)}</b>${ok(W0) ? ` from the ${compass(W0)}` : ''}<br><span class="mute">${ok(x.wind_gusts_10m) ? `Gusts ${W(x.wind_gusts_10m)}. ` : ''}${beaufort(x.wind_speed_10m)}.</span></div></div>
${ok(s.elev) ? '<p class="obs">Forecast for the summit’s height. Winds up there are often stronger than shown.</p>' : ''}${D.near && !offset ? `<p class="obs"><b>${T(D.near.temp)}</b> measured at ${esc(nice(D.near.name))}, ${Dist(D.near.km)} away, ${ago(D.near.t * 1e3)}</p>` : ''}`, `${N.length ? `<ul class="notes">${N.map(n => `<li>${n}</li>`).join('')}</ul>` : ''}
  `, second(D, now), `  <h2>Next 24 hours</h2>${chart(D)}`, `  <h2>Next ${days} day${days > 1 ? 's' : ''}</h2>${week(D, di)}
`, fold('more', 'More details', () => `<dl>${st.join('')}</dl>`, 'more'), `<p class="mute src">Forecast: ${D.src}, loaded ${when(D.at)}. Model estimates for this point, not a station reading. ${D.sources.length > 1 ? 'Visibility, snow depth, UV and storm energy come from Open-Meteo alone.' : ''}</p>`]);
  moveCursor(); $('mini').textContent = `${s.title}  ${T(x.temperature_2m)}`;
}
const ago = t => { const m = (Date.now() - t) / 6e4; return m < 60 ? `${Math.max(1, Math.round(m))} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };
let chartBox = null; // geometry of the chart on screen, for dragging
function chart(D) {
  const h = D.h, t0 = Date.now() / 1e3, s = hourIndex(h, t0), n = Math.min(25, h.time.length - s), w = 372, X = k => 6 + k / 24 * (w - 12), t = h.temperature_2m.slice(s, s + n), band = D.sources.length > 1 ? t.map((_, k) => { const a = D.sources.filter(q => covers(q, h.time[s + k])).map(q => valueAt(q.h, 'temperature_2m', h.time[s + k])).filter(ok); return a.length > 1 ? [Math.min(...a), Math.max(...a)] : null; }) : [], full = band.length && band.every(Boolean), all = [...t, ...(full ? band.flat() : [])].filter(ok);
  if (n < 2 || !all.length) return '<p class="mute">No hourly forecast for this spot.</p>';
  const lo = Math.min(...all), hi = Math.max(...all), Y = v => 78 - (v - lo) / Math.max(4, hi - lo) * 50, pr = h.precipitation.slice(s, s + n), pm = Math.max(2, ...pr.filter(ok)), own = t.filter(ok), ih = t.indexOf(Math.max(...own)), il = t.indexOf(Math.min(...own)), cw = (w - 12) / 24;
  const tx = (k, v, d) => `<text x="${clamp(X(k), 16, w - 16)}" y="${Y(v) + d}" text-anchor="middle" class="big">${T(v, false)}</text>`;
  let g = ''; for (let k = 0; k < n; k++) { if (k < n - 1 && !h.is_day[s + k]) g += `<rect x="${X(k).toFixed(1)}" y="14" width="${cw + .4}" height="106" fill="#062329"/>`; if (k && pr[k] > .02) g += `<rect x="${(X(k - 1) + .8).toFixed(1)}" y="${120 - pr[k] / pm * 34}" width="${cw - 1.6}" height="${pr[k] / pm * 34}" fill="${h.snowfall[s + k] > 0 ? '#fff' : '#5cc4ff'}"/>`; }
  let l = ''; for (let k = 0; k < n; k++) { const d = new Date((h.time[s + k] + D.off) * 1e3), H = d.getUTCHours(); if (H % 4 === 0) l += `<text x="${clamp(X(k), 16, w - 18)}" y="136" text-anchor="middle">${H ? fmtDate(+d, { hour: 'numeric', timeZone: 'UTC' }) : fmtDate(+d, { weekday: 'short', timeZone: 'UTC' })}</text><path d="M${X(k)} 14V122" stroke="#3b6d73" stroke-width=".7"/>`; if (k % 3 === 1) l += `<g transform="translate(${X(k)} 154) rotate(${(h.wind_direction_10m[s + k] ?? 0) + 180})"><path d="M0-7L4 5 0 2-4 5z" fill="#ff6fae"/></g><text x="${X(k)}" y="175" text-anchor="middle">${W(h.wind_speed_10m[s + k], false)}</text>`; }
  const path = a => { let d = '', pen = 'M'; a.forEach((v, k) => { if (!ok(v)) { pen = 'M'; return; } d += `${pen}${X(k).toFixed(1)} ${Y(v).toFixed(1)}`; pen = 'L'; }); return d; };
  chartBox = { X, Y, w, start: h.time[s], h, end: h.time[s + n - 1] };
  return `<svg class="chart" viewBox="0 0 ${w} 180" role="img" aria-label="Temperature from ${T(Math.min(...own))} to ${T(Math.max(...own))} over 24 hours, with precipitation bars and wind arrows">${g}${l}${full ? `<path d="${path(band.map(b => b[1]))}L${band.map((b, k) => `${X(k).toFixed(1)} ${Y(b[0]).toFixed(1)}`).reverse().join('L')}Z" fill="#ffd34d" opacity=".2"/>` : ''}<path d="${path(t)}" fill="none" stroke="#ffd34d" stroke-width="2.4" stroke-linejoin="round"/>${tx(ih, t[ih], -7)}${tx(il, t[il], 16)}<g class="cursor"><path d="M0 4V122" stroke="#eef7f1" stroke-width="1.6"/><circle cy="7" r="6" fill="#ff6fae"/></g></svg><p class="key"><span><i style="background:#ffd34d"></i>Temperature</span>${full ? '<span><i style="background:#ffd34d55"></i>Range</span>' : ''}<span><i style="background:#5cc4ff"></i>Rain</span><span><i style="background:#fff"></i>Snow</span><span><i style="background:#ff6fae"></i>Wind, ${imperial ? 'mph' : 'km/h'}</span><br>Drag the chart to change the time.</p>`;
}
const cursorAt = () => `translate(${chartBox ? clamp(chartBox.X((Date.now() / 1e3 + offset * 3600 - chartBox.start) / 3600), 6, chartBox.w - 6).toFixed(1) : 6} 0)`;
const moveCursor = () => { const c = sel && $('body').querySelector('.cursor'); if (!c || !chartBox) return; c.setAttribute('transform', cursorAt()); c.style.display = Date.now() / 1e3 + offset * 3600 > chartBox.end + 60 ? 'none' : ''; }; // hidden when the slider is past the chart
{ // drag the chart to move through time
  const b = $('body'); let held = false;
  const at = e => { const c = b.querySelector('.chart'); if (!c || !chartBox) return; const r = c.getBoundingClientRect(), hr = ((e.clientX - r.left) / r.width * chartBox.w - 6) / (chartBox.w - 12) * 24, o = (chartBox.start + hr * 3600 - Date.now() / 1e3) / 3600; stop(); setOffset(clamp(o, 0, Math.min(maxOff(), (chartBox.end - Date.now() / 1e3) / 3600)), true); };
  let touch = null; // where a finger landed; it becomes a drag only once it moves sideways
  const take = e => { held = true; try { b.setPointerCapture(e.pointerId); } catch { } at(e); };
  b.addEventListener('pointerdown', e => { if (!e.target.closest('.chart') || e.button) return; if (e.pointerType === 'touch') touch = [e.clientX, e.clientY]; else { e.preventDefault(); take(e); } });
  b.addEventListener('pointermove', e => { if (held) return at(e); if (touch && Math.abs(e.clientX - touch[0]) > 6) { touch = null; take(e); } });
  b.addEventListener('pointerup', e => { if (touch && Math.hypot(e.clientX - touch[0], e.clientY - touch[1]) < 8) take(e); touch = null; });
  b.addEventListener('pointercancel', () => { touch = null; });
  const end = () => { if (held) { held = false; setOffset(offset); } }; b.addEventListener('pointerup', end); b.addEventListener('pointercancel', end);
}
function week(D, di) {
  const d = D.d, I = d.time.map((_, k) => k).slice(di), lo = Math.min(...I.map(k => d.temperature_2m_min[k]).filter(ok)), hi = Math.max(...I.map(k => d.temperature_2m_max[k]).filter(ok)), S = Math.max(1, hi - lo);
  return `<ol class="week">${I.filter(k => ok(d.temperature_2m_max[k])).map(k => `<li><b>${lt(d.time[k], D.off, { weekday: 'short' })}</b>${icon(d.weather_code[k], 1, 26)}<span class="pp">${d.snowfall_sum[k] >= .5 ? Sn(d.snowfall_sum[k]) : d.precipitation_sum[k] >= .2 ? P(d.precipitation_sum[k]) : ''}</span><span class="r">${T(d.temperature_2m_min[k], false)}</span><i><u style="left:${(d.temperature_2m_min[k] - lo) / S * 100}%;right:${(hi - d.temperature_2m_max[k]) / S * 100}%"></u></i><span>${T(d.temperature_2m_max[k], false)}</span><span class="wd">${W(d.wind_speed_10m_max[k], false)}</span></li>`).join('')}</ol><p class="key">Right column: strongest wind of the day in ${imperial ? 'mph' : 'km/h'}.${d.partial?.[di] ? ' The first day covers only the hours that are left.' : ''}</p>`;
}
$('panel').addEventListener('scroll', () => $('panel').classList.toggle('scrolled', $('panel').scrollTop > 36), { passive: true });
$('save').onclick = () => { if (sel) { toggleSaved(sel); renderPanel(); toast(isSaved(sel) ? `${sel.title} saved` : `${sel.title} removed`); } };
$('close').onclick = () => { sel = null; aside = false; reqN++; leave?.abort(); chartBox = null; document.body.classList.remove('open'); $('panel').hidden = true; relabel(); try { history.replaceState(null, '', location.pathname + location.search); } catch { } canvas.focus(); };
addEventListener('keydown', e => { if (e.key === 'Escape' && sel && e.target !== $('q')) $('close').click(); });

/* ───────── search ───────── */
let sT, res = [], cur = -1, wantGo = false;
const PRE = [['Oymyakon', 'Sakha, Russia', 63.4622, 142.7949], ['Verkhoyansk', 'Sakha, Russia', 67.5447, 133.385], ['Ust-Koksa', 'Altai Mountains, Russia', 50.27, 85.61], ['Severobaikalsk', 'Lake Baikal, Russia', 55.635, 109.327], ['La Rinconada', 'Andes, Peru', -14.633, -69.447], ['Everest Base Camp', 'Nepal', 28.007, 86.859], ['Vostok Station', 'Antarctica', -78.464, 106.837]];
function showRes(L, msg) { res = L; cur = -1; const u = $('results'); u.hidden = !L.length && !msg; $('q').setAttribute('aria-expanded', !u.hidden); u.innerHTML = L.map((r, i) => `<li role="option" id="r${i}" data-i="${i}"><b>${esc(r[0])}</b><span>${esc(r[1])}</span></li>`).join('') || `<li class="mute">${esc(msg)}</li>`; }
function localFind(q) { q = plain(q); const o = []; for (let i = 0; i < C.n && o.length < 6; i++) if (C.key[i].startsWith(q)) o.push([C.name[i], country(C.cc[i]), C.lat[i], C.lon[i]]); return [...o, ...findPeaks(q, 3)]; }
// "everest" also finds Mount Everest. Exact names first, then the highest.
function findPeaks(q, max) {
  q = plain(q); if (!PK || q.length < 3) return []; const o = []; for (let i = 0; i < PK.n && o.length < 60; i++) { const k = PK.key[i]; if (k.startsWith(q) || k.includes(' ' + q)) o.push(i); }
  return o.sort((a, b) => (PK.key[b] === q) - (PK.key[a] === q) || PK.ele[b] - PK.ele[a]).slice(0, max).map(i => { const c = nearestCity(PK.lat[i], PK.lon[i]); return [PK.name[i], `Mountain peak, ${c && c.km < 400 ? country(C.cc[c.i]) + ', ' : ''}${Hg(PK.ele[i])}`, PK.lat[i], PK.lon[i], PK.ele[i], i]; });
}
$('q').oninput = () => {
  clearTimeout(sT); wantGo = false; const q = $('q').value.trim(); if (!q) return showRes(PRE);
  const m = q.match(/^(-?\d+(?:\.\d+)?)[,\s]+(-?\d+(?:\.\d+)?)$/); if (m && Math.abs(m[1]) <= 90 && Math.abs(m[2]) <= 180) return showRes([[coord(+m[1], +m[2]), 'Go to these coordinates', +m[1], +m[2]]]);
  showRes(localFind(q), 'Searching'); if (q.length < 2) return;
  sT = setTimeout(async () => { try { const j = await getJSON(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=9`); if ($('q').value.trim() !== q) return; const L = (j.results || []).map(r => [r.name, [r.admin1, r.country].filter(Boolean).join(', ') + (r.population ? `, pop. ${r.population.toLocaleString()}` : ''), r.latitude, r.longitude]); { L.splice(6); L.push(...findPeaks(q, 3)); } showRes(L.length ? L : localFind(q), 'No place with that name. Try another spelling, or click the globe.'); if (wantGo && res.length) go(res[0]); wantGo = false; } catch { showRes(localFind(q), 'Search is offline. Click the globe instead.'); } }, 220);
};
$('q').onfocus = () => { loadPeaks(); if (!$('q').value) showRes(PRE); else $('q').oninput(); };
$('q').onblur = () => setTimeout(() => { $('results').hidden = true; $('q').setAttribute('aria-expanded', false); }, 180);
const go = r => { if (!r) return; $('q').value = ''; $('q').blur(); showRes([]); if (r[5] !== undefined) openPeak(r[5], { fly: .03 }); else openPoint(r[2], r[3], { title: r[0], sub: r[1], fly: .09 }); };
$('q').onkeydown = e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); cur = clamp(cur + (e.key === 'ArrowDown' ? 1 : -1), 0, res.length - 1);[...$('results').children].forEach((l, i) => l.setAttribute('aria-selected', i === cur)); $('q').setAttribute('aria-activedescendant', 'r' + cur); } else if (e.key === 'Enter') { if (res.length) go(res[Math.max(0, cur)]); else wantGo = true; } else if (e.key === 'Escape') $('q').blur(); };
$('results').onpointerdown = e => { const l = e.target.closest('[data-i]'); if (l) { e.preventDefault(); go(res[l.dataset.i]); } };

/* ───────── time, units, chrome ───────── */
let offset = 0, playing = 0, tq = 0, panelAt = 0, panelT = 0;
function setOffset(v, soft) {
  v = clamp(v, 0, maxOff()); if (v < .5 && !playing) v = 0; const was = offset; offset = v; $('time').value = v;
  $('tlabel').innerHTML = v ? `+${Math.round(v)} h <small>${esc(fmtDate(Date.now() + v * 36e5, { weekday: 'short', hour: 'numeric' }))} your time</small>` : 'Now';
  $('nowb').hidden = !v; if (!v !== !was) relabel();
  moveCursor();
  cancelAnimationFrame(tq); tq = requestAnimationFrame(drawField);
  clearTimeout(panelT); const full = () => { if (sel) renderPanel(); };
  if (!soft) { full(); extremes(); } else if (sel) { const w = 90 - (performance.now() - panelAt); w <= 0 ? full() : panelT = setTimeout(full, w); }
}
$('time').oninput = e => { stop(); setOffset(+e.target.value, true); }; $('time').onchange = e => setOffset(+e.target.value);
function stop() { playing = 0; limitTime(); }
$('play').onclick = () => { if (playing) { stop(); setOffset(Math.round(offset)); } else if (gridLive()) { if (offset >= maxOff() - .5) setOffset(0, true); playing = 1; box.note('play'); limitTime(); invalidate(); } else toast('The global forecast is still loading'); };
$('nowb').onclick = () => { stop(); setOffset(0); };
function unitBtn() { $('units').textContent = imperial ? '°F, mph' : '°C, km/h'; $('units').setAttribute('aria-label', `Units: ${imperial ? 'imperial' : 'metric'}. Switch.`); }
$('units').onclick = () => { setImperial(!imperial); store.set('imperial', imperial); unitBtn(); renderLegend(); renderPanel(); extremes(); renderSaved(); relabel(); };
$('menu').onclick = () => $('side').classList.toggle('show');
function toast(m) { const t = $('toast'); t.textContent = m; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, 4500); }
for (const d of document.querySelectorAll('#more details[id], #now details')) { d.open = store.get('open.' + d.id, false); d.querySelector('summary').addEventListener('click', () => store.set('open.' + d.id, !d.open)); }

/* ───────── drawing loop ───────── */
// Steps taken one at a time if frames arrive too slowly: [pixel ratio cap, share of wind particles]
const TIERS = [[1.5, 1], [1.25, .6], [1, .35], [.75, .2]]; let tier = 0;
function resize() {
  placeNow();
  VW = canvas.clientWidth || 1; VH = canvas.clientHeight || 1; const [r, w] = TIERS[tier]; NA = Math.round(NP * w);
  renderer.setPixelRatio(Math.max(.6, Math.min(devicePixelRatio, low ? 1 : r, Math.sqrt((GFX ? 1.3e6 : low ? 2e6 : 3.6e6) / (VW * VH))))); // never more than ~3.6 million pixels, whatever the screen
  renderer.setSize(VW, VH, false); evMat.uniforms.dpr.value = renderer.getPixelRatio(); pv = ''; tileWant = true; relabel();
  if (booted && !glLost && draws) { place(); renderer.render(scene, cam); } // resizing clears the picture: repaint at once
}
addEventListener('resize', resize);
let last = 0, prevRaf = 0, avg = 16, slow = 0, active = performance.now(), pv = '', draws = 0;
for (const t of ['pointermove', 'pointerdown', 'wheel', 'keydown']) addEventListener(t, () => { const idle = performance.now() - active > IDLE; active = performance.now(); if (idle) invalidate(); }, { passive: true, capture: true });
const IDLE = 3 * 6e4; // moving wind rests after three minutes without input
function watchSpeed(now) {
  const d = now - prevRaf; prevRaf = now; if (d > 400 || d <= 0) return; avg = avg * .94 + d * .06; slow = avg > 40 ? slow + d : 0;
  if (slow > 2500 && tier < TIERS.length - 1) { tier++; box.note('lowered quality to ' + tier); slow = 0; avg = 16; resize(); if (tier === 3 && !low) toast('This computer is struggling a bit. Low power, under Layers and events, will help.'); }
}
let camBusy = false;
function frame(now) {
  raf = 0; if (document.hidden || glLost) return; watchSpeed(now);
  const moving = camBusy || fly || zt || ptrs.size || spin[0] || spin[1] || playing || fieldFade < 1;
  const ambient = !low && now - active < IDLE && (windShows() || pulses);
  if (!moving && !ambient && !dirty) { prevRaf = 0; last = 0; return; } // nothing to do: stop until something calls invalidate()
  raf = requestAnimationFrame(frame); rafAt = performance.now();
  if (now - last < 1000 / (moving && !low ? 60 : 30) - 3) return; // frame rate cap: 60 while moving, 30 otherwise
  const dt = last ? Math.min(.1, (now - last) / 1e3) : .016; last = now; dirty = false; draws++;
  if (playing) { const m = maxOff(); setOffset(offset + dt * 5 > m ? 0 : offset + dt * 5, true); }
  camBusy = moveCamera(dt); if (fieldFade < 1) fieldFade = Math.min(1, fieldFade + dt * 4);
  const k = `${view.lat.toFixed(4)},${view.lon.toFixed(4)},${view.alt.toFixed(5)},${shift.toFixed(1)}`, changed = k !== pv;
  if (changed) { pv = k; labelsDirty = tileWant = true; clearTimeout(viewDirty); viewDirty = setTimeout(() => store.set('view', view), 800); }
  sun.value.copy(sunAt(Date.now() + offset * 36e5));
  fieldM.u.op.value = lerp(.2, .7, clamp((view.alt - .05) / .5, 0, 1)) * fieldFade;
  radarM.u.op.value = lerp(.4, 1, clamp((view.alt - .06) / .5, 0, 1)); radarM.visible = radarWanted() && !offset && recent(radarM, 2);
  auroraM.u.op.value = .72 * clamp((view.alt - .35) / .7, 0, 1); auroraM.visible = on.aurora && !offset && recent(auroraM, 3) && view.alt > .36; halo.visible = view.alt > .25;
  evTime.value = now / 1e3; stepWind(dt); drawPeaks();
  if (updateTiles(now, dt)) dirty = true; if (updateLabels(now, changed)) dirty = true;
  renderer.render(scene, cam);
}

/* ───────── start ───────── */
const jobs = []; // [function, period, last run]: everything that repeats, caught up when the tab comes back
const every = (f, ms) => jobs.push([f, ms, Date.now()]);
function tick() { if (document.hidden) return; const t = Date.now(); for (const j of jobs) if (t - j[2] >= j[1]) { j[2] = t; j[0](); } }
const clock = () => { $('clock').textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZone: 'UTC', hour12: false }) + ' UTC'; };
document.addEventListener('visibilitychange', () => { box.hide(document.hidden); if (!document.hidden) { prevRaf = last = 0; clock(); tick(); renderFeeds(); invalidate(); } });
addEventListener('online', () => { for (const j of jobs) j[2] = 0; gridTries = 0; tilePause = 0; loadGrid(); tick(); });

// Browsers may keep showing a saved copy of the page. Ask which version is current and, if this one is old, load that.
async function freshen(start) {
  if (!location.protocol.startsWith('http')) return;
  try { const v = (await (await fetch('version.txt?' + Date.now(), { cache: 'no-store' })).text()).trim(); if (!/^\d+\.\d+\.\d+$/.test(v) || v === VERSION || sessionStorage.getItem('wn.tried') === v) return; if (!start && (sel || Date.now() - box.me.start < 6e5)) return; sessionStorage.setItem('wn.tried', v); restart(GFX); } catch { }
}
freshen(true);

(async () => {
  const m = location.hash.match(/^#(-?[\d.]+),(-?[\d.]+)$/); // read before a quick click can change it
  booted = true; unitBtn(); renderLegend(); renderKinds(); renderSaved(); renderNow(); setOffset(0); clock(); resize();
  try { await Promise.race([loadBase('texday', baseU.day), sleep(12000)]); } catch (e) { box.error(e.message); } // never let a picture hold up the weather
  document.body.classList.add('ready'); relabel();
  const cities = loadCities(); loadBase('texnight', baseU.night).catch(e => box.error(e.message)); setTimeout(addBorders, 30);
  loadGrid(); loadQuakes(); loadEonet(); loadGdacs(); loadAlerts(); loadRadar(); loadAurora(); restoreSaved().then(loadSaved);
  every(clock, 5e3); every(() => freshen(false), 30 * 6e4); every(loadQuakes, 6e4); every(loadEonet, 15 * 6e4); every(loadGdacs, 10 * 6e4); every(loadAlerts, 2 * 6e4); every(() => loadRadar(), 5 * 6e4); every(loadAurora, 10 * 6e4); every(loadSaved, 15 * 6e4);
  every(() => sel && !data?.fail && loadPoint(), 10 * 6e4);
  every(() => { limitTime(); renderFeeds(); renderNow(); if (sel && !offset) renderPanel(); drawField(); relabel(); }, 6e4); // keep "now" and data ages true
  every(() => { extremes(); if (!gridBusy && (!grid?.full || Date.now() - grid.at > 3 * 36e5) && !gridTries) loadGrid(); }, 5 * 6e4);
  setInterval(tick, 5000);
  await cities; if (sel) { if (sel.auto) { Object.assign(sel, placeName(sel.lat, sel.lon)); renderPanel(); } } else if (m && Math.abs(m[1]) <= 90) openPoint(+m[1], +m[2], { fly: .25 });
})();
const system = () => ({ version: VERSION, browser: navigator.userAgent, graphics: GPU, 'graphics level': GFX, screen: `${screen.width}x${screen.height} at ${devicePixelRatio}`, memory: `${navigator.deviceMemory ?? '?'} GB, ${navigator.hardwareConcurrency ?? '?'} threads` });
let beat = 0;
function heartbeat() { const m = performance.memory, i = renderer.info.memory; box.me.info = { level: GFX, 'low power': low, quality: tier, 'frames drawn': draws, 'new frames per second': ((draws - beat) / 5).toFixed(0), 'zoom height': view.alt.toFixed(3), 'page memory': m ? `${m.usedJSHeapSize >> 20} MB` : '?', images: i.textures, tiles: tiles.size, canvas: `${canvas.width}x${canvas.height}` }; beat = draws; box.save(); }
setInterval(heartbeat, 5000); setTimeout(heartbeat, 1000);
function showReport(b) {
  const now = ['', 'It restarted with lighter graphics.', 'It restarted without using your graphics chip at all.'][soft ? 2 : GFX];
  $('crasht').textContent = b ? (b.why ? 'The graphics stopped working' : 'weathernerd stopped unexpectedly last time') : 'Problem report'; $('crashp').textContent = b ? `${now} To help find the cause, copy this report and send it to whoever helps you with the app.` : 'This says what your computer is and what the app has been doing. It contains no places or searches, and nothing is sent by itself.';
  if (!b) heartbeat(); $('crashr').value = report(b || box.me, system()); $('crash').hidden = false;
}
$('crashc').onclick = async () => { const t = $('crashr'); try { await navigator.clipboard.writeText(t.value); } catch { t.select(); document.execCommand('copy'); } $('crashc').textContent = 'Copied'; };
$('crashx').onclick = () => { $('crash').hidden = true; $('crashc').textContent = 'Copy report'; }; $('rep').onclick = () => showReport(null); $('full').hidden = !GFX; $('full').onclick = () => restart(0);
(async () => { // did an earlier session end without a goodbye?
  let list = []; try { const d = await idb(); list = await new Promise((r, x) => { const q = d.transaction('k').objectStore('k').getAll(IDBKeyRange.bound('box:', 'box:\uffff')); q.onsuccess = () => r(q.result); q.onerror = x; }); } catch { }
  const dead = box.recover(list, performance.getEntriesByType('navigation')[0]?.type === 'reload'); 
  const kept = await readGrid('dead'); if (kept) { await putGrid('dead', null); return showReport(kept); }
  if (dead) { const g = Math.min(2, (dead.info?.level ?? 0) + 1); if (g > GFX) { leaving = true; await putGrid('dead', dead); box.bye(); return restart(g); } showReport(dead); }
})();
$('chip').hidden = !noChip || GFX > 0;
window.__wn = { box, aim, groundAt, place, view, flyTo, openPoint, get grid() { return grid; }, tiles, feeds, get draws() { return draws; }, get gridSaved() { return gridSaved; }, get radar() { return radarM.visible; }, peakCount, get peaks() { return PK; }, GFX, get soft() { return soft; }, get tier() { return tier; }, get offset() { return offset; }, renderer, FIELD, get data() { return data; } };
