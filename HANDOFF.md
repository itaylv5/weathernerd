# weathernerd: handoff

Updated 2026-12-29 (v0.8.1). Live at https://itaylv5.github.io/weathernerd/ (every push to `main` publishes). `[UNVERIFIED]` means it was assumed or never confirmed against the real service.

## 1. App overview

- Live 3D Earth. Click or search any point for current conditions, a draggable 24 h chart (dragging it also moves the globe's colours; there is no separate time slider, the owner had it removed in v0.9), a ~10 day outlook and secondary stats. Save places for quick access.
- **Every place forecast is a blend:** half Open-Meteo's "best match" (the best local model), half the average of six global models (ECMWF 9 km, NOAA, DWD, Canada, Météo-France, UK Met Office) and MET Norway. Real readings from nearby airport stations then nudge the next few hours. The panel lists what each source says.
- A short list of natural events and interesting weather. Global layers, wind, radar, aurora, satellite and event markers as in v0.1. Fires, volcanoes and "other" start switched off so the first screen is calmer.
- For the owner's personal use. "Not dumb": a real tool, not a toy. The name is **weathernerd**, all lowercase.

### Live feed status

Checked 2026-12-26 and 27 by running the built file in Chromium from a `file://` page. **Every feed works live, cross-origin access included.** Not exercised in that run: search and "Yesterday from orbit" (the geocoding service answered a direct request; NASA GIBS was not retried).

- All eight national models return data for Oymyakon, Lisbon and Sydney. KMA (South Korea) returned nothing for any of them, so it was removed.
- The blend was compared with raw NOAA GFS files (AWS) at +0, 12 and 24 h: temperature within 2 °C, pressure within 5 hPa, wind within 1.2 m/s. GFS is one of the nine sources, so this checks the handling, not the forecast's skill.
- The full global grid loads in about 70 s and city labels fill in alongside it.

## 2. Stack and key dependencies

- Vanilla JS, Three.js, custom GLSL. No framework, backend, database or auth.
- Tested with Node 22.24.0, Python 3.13, Playwright 1.63.0 (Python) and Pillow 13. npm versions are pinned in `package.json`.
- Output is one self-contained ~13 MB `weathernerd.html`. At runtime it needs only the feeds above, plus Google Fonts (falls back to system fonts).

```bash
npm install
npm run build        # city list, then bundle -> weathernerd.html
open weathernerd.html   # macOS; otherwise open the file in a browser

# tests
pip install playwright pillow psutil && playwright install chromium
npm run test:unit    # a second: units, sun, grid, MET Norway, blending, call budget
npm test             # unit tests, then sixteen end-to-end scenarios in parallel (about 1.5 min)
python3 test/e2e.py globe   # one scenario
```

There is no dev server, watch mode, linter or type checker.

## 3. Environment and setup quirks

- **Environment variables: none.** All feeds are keyless.
- `weathernerd.html`, `out.js` and `cities.gz` are generated and gitignored. Edit `src/`, never the HTML output.
- Don't develop inside a claude.ai artifact or chat preview: its content security policy blocks every feed. The app shows a "can't reach the live feeds" dialog there.
- `three-globe` is a dependency only for its night image; its code isn't used.
- `assets/earth-day.jpg` (4096x2048) is NASA Blue Marble (land, sea ice and topography, public domain), shaded and colour-graded by `tools/bake-earth.py`. Source images came from the franky-adl/threejs-earth repository; run it with the path to that folder.
- The browser needs WebGL and `DecompressionStream`.
- Tests use Chromium with SwiftShader, so their frame rate says nothing about real GPUs.
- Client state: `localStorage` keys prefixed `wn.` (units, layer, toggles, camera, daily call count) and the IndexedDB database `weathernerd` (forecast grid). Clear both when testing first load.

## 4. Architecture decisions and trade-offs

- **Single static file:** opens with a double-click, no hosting. Cost: a large file, and each user calls the feeds from their own IP.
- **Shows existing forecast models rather than running one:** point values are model estimates, not station readings. The UI says so; keep that.
- **Coarse global grid (8° lat × 7.5° lon, thinned near the poles, 768 points × 72 h):** sized for Open-Meteo's free limits of 600/min, 5,000/h and 10,000/day. Each location counts as one call.
  - It refreshes after 3 h and is cached in IndexedDB.
  - Hourly data is fetched up front, so moving the time slider makes no requests.
- **Local detail comes from per-point requests**, not from the grid. City-label temperatures are batched, cached for 1 h, and stop at about 8,200 estimated calls per day.
- **MET Norway** (one voice in the blend, and the fallback) is reshaped into Open-Meteo's field names so there is one panel renderer. It has fewer fields, and local time is estimated from longitude.
- **Embedded list of ~107,500 places (population 1,000+)** drives labels and "12 km NE of X" names offline. Smaller villages come from the geocoding API.
- **State** is module-level variables plus direct DOM rendering in one `main.js`. Fast to build, but the main maintainability cost.
- **Radar and aurora are hidden when the slider is off "Now"**, because both are current-only data.

## 5. Rejected approaches

- **Hosting as a claude.ai artifact:** outbound requests are blocked.
- **RainViewer for satellite cloud or radar forecast:** both discontinued on 2026-01-01. The free tier is also limited to zoom 7, one color scheme and 100 requests/IP/min.
- **NASA IMERG satellite precipitation:** considered and skipped, because it arrives hours late and radar plus forecast covers the need.
- **GDACS disaster feed:** skipped over doubts about browser access `[UNVERIFIED]`. EONET and USGS are used instead.
- **Live lightning:** no free, open feed was identified, though no thorough search was done `[UNVERIFIED]`. CAPE is the stand-in; don't label it as lightning.
- **Synthetic cloud detail** (noise added to the coarse grid): rejected because it would look like real data.

## 6. v0.2 design notes and known gaps

**Files:** `src/main.js` (scene, feeds, panel), and pure, unit-tested modules: `geo.js`, `units.js`, `grid.js`, `metno.js`, `consensus.js`, `budget.js`.

**Accuracy rules to keep**
- Blend (`consensus.js`): weighted average with far outliers dropped (never the local model); rain and snow keep every source; sky is the most common answer. Daily highs and lows come from each source's own daily figure.
- Weights come from a check on 27 Dec 2026: 15,424 hourly readings, 235 stations, 15 regions, last 3 days. Mean temperature error: old equal blend of eight 1.17 °C, best match alone 1.00, this blend 0.97. JMA (1.96) and CMA (2.61) were dropped. That measures short lead times only; days ahead are `[UNVERIFIED]`.
- Stations (`stations.js`): up to three within 50 km and 150 m of height, reading under 90 min old. On neighbours held out from the correction it cut the error 9% now, 4% at +3 h, about 0 after 9 h. `assets/stations.json` is built by `tools/make-stations.py`. Source: Iowa Environmental Mesonet; one small request per station.
- Rain, snow and gusts are stamped at the END of their hour. MET Norway is shifted to match.
- Every feed stores when its data was made. `SHELF` in `main.js` says how long that counts as current; after that it is shown as old. Radar disappears after 2 h, aurora after 3 h.
- Dragging the chart moves the globe only as far as the global forecast reaches. If the whole grid is in the past, the colours are removed.
- City-label temperatures are for now only, so they are hidden at other times and after 90 minutes.

**Speed**
- Nothing is drawn unless something calls `invalidate()` or is animating. Cap: 60 fps while moving, 30 otherwise and in Low power. Moving wind rests after 3 minutes without input.
- The colour layer, including its smoothing, runs in a shader (`fieldMat`). `TIERS` lowers resolution and wind particles if frames stay slower than ~25 per second.
- The grid loads in 8 batches, saves after each, retries only what is missing, and stays under 390 calls a minute.

**Borders:** Natural Earth 50m. `src/borders.js` swaps in accurate OpenStreetMap stretches for the Israel–West Bank line (all of Jerusalem inside Israel, as the owner asked) and the Jordan River; made by `tools/make-borders.cjs`.

**Mountain peaks (v0.6):** `assets/peaks.gz` holds 250,000 named peaks from Overture Maps (OpenStreetMap), one `name|lat*1000|lon*1000|height m|isolation km*10` per line, sorted by isolation (distance to the nearest higher peak; Wikidata-listed peaks get 1.4x). The first N lines are thus the ones that matter at a given zoom: `peakCount()` finds N, one draw call shows them, `layoutLabels()` names up to 16. Heights were checked against terrain tiles. Built by `tools/make-peaks.py`. The list is unpacked the first time someone zooms in. A peak's forecast is requested for the summit's height.

**Two builds:** `weathernerd.html` is the single file with everything inside. `_site/` is the website, where the peaks are a separate `peaks.bin`.

**Staying on the spot (v0.5.1):** `aim()` turns the globe until a ground point is exactly under a screen point; wheel, drag and pinch all use it. Overlays are built slightly above the ground to avoid flicker, and `setLift()` shrinks that gap as the camera comes down; without it, borders and markers slide sideways up close. New overlays must be added to `lifted`. Clicking a place moves the map only when the panel would cover it (`aside`).

**Input rules (v0.3):** city labels don't take the pointer; `click()` asks `labelAt()` which one was hit, so scrolling and dragging work over them. Taps allow 12 px of movement (mouse 5). On the chart, a finger changes the time only when it moves sideways or taps. A place that would open under the panel is moved into view.

**Radar (v0.4.1):** shown on "Rain and snow" only, as the owner asked, and downloaded only once that view opens.

**Right-hand column (v0.5):** "Natural events" (USGS, NASA EONET, GDACS; ranked and capped in `happening.js`) and "Interesting weather" (extremes of the coarse grid, US tornado, flash flood and extreme wind warnings, aurora storms). Below 1180 px wide it moves into the menu. Tsunami alerts come from the US National Weather Service, so they cover US coasts and territories only; tsunami.gov's own feed blocks browsers. If that check fails the app says so: never show "no alerts" without a successful check.

**Panel (v0.3):** `renderPanel()` builds a list of sections and `paint()` touches only those that changed. Folded sections aren't built.

**The owner's crash (open):** a new Acer laptop: "frozen screen and then black, or just black right away", which fits the graphics chip or its driver hanging and resetting `[UNVERIFIED]`. Never reproduced here (software rendering only). **Ask for the crash report first**; "Report a problem" in the feeds list shows it any time.

**Graphics levels (v0.8):** `GFX` 0 full, 1 light (no float textures or render targets, small canvas, chip in low-power mode), 2 no graphics chip: `soft.js` draws the globe pixel by pixel on the processor, `drawSoft()` in `main.js` adds borders and markers. `degrade()` restarts the page one level lower when WebGL is lost or no picture appears for 9 s; an unfinished earlier session (`blackbox.js`) does the same. The level is kept in `?g=` and localStorage. "Use full graphics" goes back to 0. Test a level by opening `?g=1` or `?g=2`.

**Look (v0.8.1):** level 0 is meant to look exactly like v0.6.1 (antialiasing, moving wind); the owner asked for that look back after v0.7. Don't trade it away for speed.

**Address:** the owner wants an address without their username. `weathernerd` on GitHub belongs to someone else, so `weathernerd.github.io` is impossible. The site is also on Vercel (project `weathernerd-live`, https://weathernerd-live-five.vercel.app/), which builds every push using `vercel.json`. GitHub Pages keeps working alongside.

**Updates:** the website compares itself with `version.txt` at start and every 30 minutes, and reloads once when it is an old saved copy. Raise the version in `package.json` with every release.

**v0.7.0 mistake:** a trailing comment swallowed `renderer.setSize()`, so the live globe was drawn at 300x150 for a while. `crash` and `soft` now check the canvas size.

**Call costs** (read from Open-Meteo's open-source server code): each location costs at least 1 call; a request costs (variables x models) / 10 when that is more. Opening a place costs about 16.

**Gaps**
- City labels and global colours use one source (best match), so a label can differ from the blend until that place is opened.
- The models share observations, and some share boundary data, so agreement is not proof. Station readings adjust temperature only.
- Air quality, waves, quakes, aurora and radar each come from a single source.
- The call count is per browser; it can't see other devices on the same connection.
- Real phones and GPUs, Safari and Firefox are `[UNVERIFIED]`. MET Norway asks apps to identify themselves; a `file://` page sends no useful origin `[UNVERIFIED]`. Esri's tile terms for this use are `[UNVERIFIED]`.

**Licensing**
- Open-Meteo's free tier is non-commercial, and RainViewer's is personal/educational with required attribution. Work use needs paid or alternative feeds. Keep the credits in the left panel.

## 7. Next steps

- Find out which device and browser crashed, and whether v0.2.1 or later still does.
- Try it on a real laptop and phone, and in Safari and Firefox.
- `main.js` still holds the scene, feeds and panel together. Split it further when next changing those parts.
