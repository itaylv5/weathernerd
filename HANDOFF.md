# weathernerd: handoff

Handoff date: 2026-12-26. Moved from a Claude chat. `[UNVERIFIED]` means it was assumed or never confirmed against the real service.

## 1. App overview

- Live 3D Earth. Click or search any point to get current conditions, a 48 h chart, a ~10 day outlook, wind, and secondary stats (air quality, waves, CAPE, frostbite risk, daylight, nearest event).
- Global layers: temperature, precipitation, wind, cloud, pressure, humidity, animated wind, rain radar, aurora, yesterday's satellite image. Event markers: quakes, storms with tracks, volcanoes, wildfires, other.
- For: the owner's personal use, by someone who wants serious weather detail for anywhere, including remote Siberian mountain towns. "Not dumb": it should stay a real tool, not a toy.
- The name is **weathernerd**, all lowercase.
- State: v0.1. It builds, and the end-to-end script completes on desktop and phone viewports **against mocked feeds**. It has not been observed running on live forecast data.

Live feed status when checked by opening the URLs in a browser on 2026-12-26:

| Feed | Result |
|---|---|
| Open-Meteo forecast (core feed) | **Never returned data**: one timeout, then "Daily API request limit exceeded" on a shared test IP |
| NOAA aurora grid (`ovation_aurora_latest.json`) | **Never fetched** |
| MET Norway (fallback) | **Never fetched** |
| Open-Meteo geocoding, marine, air quality | Returned expected JSON |
| USGS quakes, NASA EONET storms, NOAA Kp index | Returned expected JSON |
| RainViewer index and a tile, NASA GIBS image, Esri tile | Returned expected data |

Those checks were page loads, so CORS from the app is `[UNVERIFIED]` for every feed, including from a `file://` page (origin `null`).

## 2. Stack and key dependencies

- Vanilla JS, Three.js, custom GLSL. No framework, backend, database or auth.
- Tested with Node 22.24.0, Python 3.13, Playwright 1.63.0 (Python) and Pillow 13. npm versions are pinned in `package.json`.
- Output is one self-contained ~6.4 MB `weathernerd.html`. At runtime it needs only the feeds above, plus Google Fonts (falls back to system fonts).

```bash
npm install
npm run build        # city list, then bundle -> weathernerd.html
open weathernerd.html   # macOS; otherwise open the file in a browser

# tests
pip install playwright pillow && playwright install chromium
npm test             # about 2 min on a CPU-only machine; screenshots in test/shots/
```

There is no dev server, watch mode, linter or type checker.

## 3. Environment and setup quirks

- **Environment variables: none.** All feeds are keyless.
- `weathernerd.html`, `out.js` and `cities.gz` are generated and gitignored. Edit `src/`, never the HTML output.
- Don't develop inside a claude.ai artifact or chat preview: its content security policy blocks every feed. The app shows a "can't reach the live feeds" dialog there.
- `three-globe` is a dependency only for its Earth textures; its code isn't used.
- The browser needs WebGL and `DecompressionStream`.
- Tests use Chromium with SwiftShader, so their frame rate says nothing about real GPUs.
- Client state: `localStorage` keys prefixed `wn.` (units, layer, toggles, camera, daily call count) and the IndexedDB database `weathernerd` (forecast grid). Clear both when testing first load.

## 4. Architecture decisions and trade-offs

- **Single static file:** opens with a double-click, no hosting. Cost: a large file, and each user calls the feeds from their own IP.
- **Shows existing forecast models rather than running one:** point values are model estimates, not station readings. The UI says so; keep that.
- **Coarse global grid (8° lat × 7.5° lon, thinned near the poles, 768 points × 72 h):** sized for Open-Meteo's free limits of 600/min, 5,000/h and 10,000/day. The code assumes each location counts as one call `[UNVERIFIED]`.
  - It loads in two halves about 62 s apart, refreshes after 3 h, and is cached in IndexedDB.
  - Hourly data is fetched up front, so moving the time slider makes no requests.
- **Local detail comes from per-point requests**, not from the grid. City-label temperatures are batched, cached for 1 h, and stop at about 8,200 estimated calls per day.
- **MET Norway fallback** is reshaped into Open-Meteo's field names so there is one panel renderer. It has fewer fields, and local time is estimated from longitude.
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

## 6. Known bugs and incomplete parts

**Bugs found by reading the code, not yet fixed**
- `loadGrid()`: if the second half fails, the retry about 70 s later refetches the first half too. Repeated failures can burn the daily allowance.
- A reload before the second half finishes also refetches the whole grid, even though half is cached.
- When grid loading fails but older data exists, the feed status can still say "updated".
- After more than 40 failed close-up imagery tiles, imagery stops loading until the page is reloaded.

**Gaps**
- The daily call count is an estimate kept per browser. It doesn't see other devices on the same IP or the server's own count.
- Grid colors miss mountains and small storms; "most extreme" means among grid points only. Values beyond 80° latitude are held at the 80° row.
- The test script has almost no assertions. It catches timeouts and crashes, but prints console errors without failing.
- Performance on real phones and GPUs, and behavior in Safari and Firefox, are `[UNVERIFIED]`.
- MET Norway's identification rules and Esri's tile terms for this use are `[UNVERIFIED]`.

**Licensing**
- Open-Meteo's free tier is non-commercial, and RainViewer's is personal/educational with required attribution. Work use needs paid or alternative feeds. Keep the credits in the left panel.

## 7. Next 3 milestones

1. **Prove it on live data.** Open the built file on a normal connection and confirm every source under "All feeds live" connects. Check Open-Meteo, aurora and forced MET Norway fallback first. Compare three places (such as Oymyakon, a coastal city and a Southern Hemisphere city) with another forecast source. Record CORS results here.
2. **Fix grid loading and quota use.** Resume from the cached half, retry only failed batches with backoff, and show stale data honestly. Compare actual usage with the one-call-per-location assumption.
3. **Make it safe to change.** Split `main.js` into feeds, grid, globe and panel modules. Add real assertions to the end-to-end test, fail it on unexpected console errors, and unit-test unit conversion, sun position, grid interpolation and MET Norway reshaping.
