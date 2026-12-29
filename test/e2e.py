"""End-to-end checks against mocked feeds. Scenarios are independent; with no arguments they all run in parallel."""
import functools, http.server, subprocess, sys, tempfile, threading, time
import mock
from playwright.sync_api import sync_playwright, expect

F = (mock.ROOT / 'weathernerd.html').as_uri(); ALLOWED = []; PROFILE = ''  # a real profile directory for scenarios about cached data
GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']

def open_page(b, errs, init='', **kw):
    kw = ({'viewport': dict(width=1100, height=720), 'locale': 'en-US', 'timezone_id': 'America/New_York'} | kw); c = PROFILE and b.browser_type.launch_persistent_context(PROFILE, args=GL, **kw) or b.new_context(**kw); pg = c.new_page()
    if init: pg.add_init_script(init)
    pg.on('pageerror', lambda e: errs.append('PAGE ' + str(e)))
    pg.on('console', lambda m: errs.append(m.text + ' ' + (m.location or {}).get('url', '')) if m.type == 'error' or 'INVALID' in m.text else None)
    pg.route(lambda u: u.startswith('http'), mock.handle); pg.set_default_timeout(45000); pg.goto(F); pg.wait_for_selector('body.ready'); return pg
shot = lambda pg, n: pg.screenshot(path=str(mock.OUT / n), timeout=60000)
FAST = "setInterval(()=>localStorage.setItem('wn.calls','[]'),200)"  # don't sit out the per-minute cap
def eq(a, b, m): assert a == b, f'{m}: got {a!r}, wanted {b!r}'
LOW = "localStorage.getItem('wn.low')??localStorage.setItem('wn.low','true')"

def desktop(b, errs):  # the main path: search, blend, chart, units, saved places
    pg = open_page(b, errs, LOW); pg.wait_for_function("__wn.grid"); expect(pg.locator('#gnote')).to_contain_text('approximate'); eq(pg.locator('#time, #play').count(), 0, 'the time slider is gone')
    expect(pg.locator('#kinds')).to_be_hidden(); shot(pg, 'first.png')
    pg.fill('#q', 'oymyak'); expect(pg.locator('#results')).to_contain_text('pop. 800'); pg.keyboard.press('Enter'); pg.wait_for_function('__wn.data?.checked')
    eq(pg.inner_text('#body h1'), 'Oymyakon', 'title'); expect(pg.locator('.cmp')).to_have_count(0); expect(pg.locator('#body dl')).to_have_count(0); pg.click('text=Compare 7 forecasts'); pg.click('text=More details'); expect(pg.locator('#body dl')).to_contain_text('Humidity'); pg.click('text=More details'); expect(pg.locator('#body dl')).to_have_count(0); rows = pg.locator('.cmp tbody tr'); eq(rows.count(), 8, 'one blend row + 7 sources (one retired)')
    eq(pg.inner_text('.cmp .mid th'), 'Blend of 7', 'blend label'); assert pg.inner_text('.cmp .mid td >> nth=0')[:-1] in pg.inner_text('.hero strong'), 'big number is the blend'
    assert 'far' in (pg.locator('.cmp tr', has_text='NOAA').locator('td').first.get_attribute('class') or ''), 'outlier is flagged'
    pg.locator('.chart').scroll_into_view_if_needed(); b0 = pg.locator('.chart').bounding_box(); y = b0['y'] + 60; x = lambda f: b0['x'] + b0['width'] * f
    pg.mouse.move(x(.05), y); pg.mouse.down(); pg.mouse.move(x(.3), y, steps=4); pg.mouse.move(x(.5), y, steps=4); pg.mouse.up(); pg.wait_for_timeout(300)
    off = pg.evaluate('__wn.offset'); assert 10 < off < 12.6, off; expect(pg.locator('.when')).to_contain_text('Forecast for'); expect(pg.locator('#gnote')).to_contain_text('Colors for +'); pg.click('#backnow'); eq(pg.evaluate('__wn.offset'), 0, 'back to now'); expect(pg.locator('.when')).to_contain_text('Now'); pg.wait_for_timeout(400); pg.locator('.chart').scroll_into_view_if_needed(); b0 = pg.locator('.chart').bounding_box(); y = b0['y'] + 60; pg.mouse.move(x(.05), y); pg.mouse.down(); pg.mouse.move(x(.5), y, steps=4); pg.mouse.up(); pg.wait_for_timeout(300); assert pg.evaluate('__wn.offset') > 8
    expect(pg.locator('.lab.city b')).to_have_count(0, timeout=5000)
    pg.click('#save'); expect(pg.locator('#saved')).to_contain_text('Oymyakon'); pg.click('#units'); expect(pg.locator('.hero strong')).to_contain_text('°C'); pg.keyboard.press('Escape'); expect(pg.locator('#panel')).to_be_hidden()
    eq(pg.evaluate('__wn.offset'), 0, 'closing the place returns to now'); pg.reload(); pg.wait_for_selector('body.ready'); pg.click('#saved button'); pg.wait_for_function('__wn.data?.checked'); eq(pg.inner_text('#save'), 'Saved ✓', 'saved survives reload'); shot(pg, 'panel.png')

def globe(b, errs):  # layers, events, smooth zoom, satellite, clicking the map; idle means no redraws
    pg = open_page(b, errs, LOW); pg.wait_for_function("__wn.grid && document.querySelectorAll('.lab.city').length>3")
    px = "(()=>{const b=new Uint8Array(4);__wn.renderer.readRenderTargetPixels(__wn.FIELD,512,256,1,1,b);return [...b].join()})()"; seen = set()
    for k in ('temp', 'wind', 'press', 'humid'): pg.click(f'#layers [data-k={k}]'); pg.wait_for_timeout(150); seen.add(pg.evaluate(px))
    eq(len(seen), 4, 'each layer paints its own colours')
    a0 = pg.evaluate('__wn.view.alt'); pg.mouse.move(600, 330); pg.mouse.wheel(0, -120); pg.wait_for_function(f'__wn.view.alt<{a0*.8}')
    pg.wait_for_timeout(2500); n = pg.evaluate('__wn.draws'); pg.wait_for_timeout(2500); n = pg.evaluate('__wn.draws') - n; assert n <= 2, f'{n} redraws while idle in low power'
    pg.click('#d1 summary'); pg.click('#kinds label:has([data-k=sat])'); expect(pg.locator('#toast')).to_contain_text('NOAA-20'); pg.click('#kinds label:has([data-k=sat])')
    pg.evaluate('__wn.flyTo(20,125,1.3)'); pg.wait_for_timeout(4500); pg.locator('.lab.ev span').first.click(force=True); expect(pg.locator('.event')).to_contain_text('Tropical Cyclone 08P'); pg.click('#close')
    pg.evaluate('__wn.flyTo(20,125,.2)'); pg.wait_for_function('[...__wn.tiles.values()].some(t=>t.mesh)'); pg.wait_for_timeout(1500); shot(pg, 'close.png')
    pg.mouse.click(600, 330); pg.wait_for_selector('.week'); assert pg.evaluate('location.hash').startswith('#')

def phone(b, errs):  # Open-Meteo has hit its limit: MET Norway carries on and the page says so
    mock.MODE = 'met'; ALLOWED.append('429')
    pg = open_page(b, errs, viewport=dict(width=390, height=844), device_scale_factor=2, has_touch=True)
    pg.wait_for_timeout(1500); pg.touchscreen.tap(200, 350); pg.wait_for_selector('.week'); expect(pg.locator('.src')).to_contain_text('MET Norway'); expect(pg.locator('#body')).to_contain_text('one source')
    expect(pg.locator('#gnote')).to_contain_text('No global colors right now'); expect(pg.locator('#feeds')).to_contain_text('free limit reached'); shot(pg, 'phone.png')

def offline(b, errs):  # every forecast service down
    mock.MODE = 'none'; ALLOWED.extend(['429', '503']); pg = open_page(b, errs, LOW); pg.evaluate("__wn.openPoint(10,10)"); expect(pg.locator('#body')).to_contain_text('No forecast service answered')
    mock.MODE = 'ok'; pg.click('#retry'); pg.wait_for_function('__wn.data?.checked')

def resume(b, errs):  # one failed batch: only the missing batches are fetched again, even after a reload
    mock.MODE = 'gridfail'; ALLOWED.append('503'); pg = open_page(b, errs, LOW); pg.wait_for_function("__wn.feeds['Global forecast']?.state=='bad'"); first = len(mock.gridcalls); eq(first, 4, 'first burst stays under the per-minute cap')
    pg.wait_for_timeout(500); pg.evaluate("localStorage.setItem('wn.calls','[]')"); pg.reload(); pg.evaluate(FAST); pg.wait_for_function('__wn.gridSaved'); eq(len(mock.gridcalls), 9, 'grid requests in total'); eq(len(set(mock.gridcalls)), 8, 'distinct batches')
    pg.reload(); pg.wait_for_function('__wn.grid?.full'); pg.wait_for_timeout(1000); eq(len(mock.gridcalls), 9, 'cached grid is reused')

def old(b, errs):  # a day later with the grid service down: colours are marked old, time stops where the data stops, then colours go
    pg = open_page(b, errs, LOW); pg.wait_for_function('__wn.grid'); pg.evaluate("localStorage.setItem('wn.calls','[]')"); pg.reload(); pg.evaluate(FAST); pg.wait_for_function('__wn.gridSaved')
    H = 36e5; at = pg.evaluate('__wn.grid.t0*1000'); mock.MODE = 'none'; ALLOWED.extend(['429', '503'])
    shift = lambda h: "(()=>{const N=Date.now.bind(Date),D=Date,o=%d-N();Date.now=()=>N()+o;window.Date=class extends D{constructor(...a){a.length?super(...a):super(N()+o)}}})()" % (at + h * H)
    p2 = pg.context.new_page(); p2.set_default_timeout(45000); p2.add_init_script(shift(55)); p2.route(lambda u: u.startswith('http'), mock.handle); p2.goto(F); p2.wait_for_selector('body.ready'); p2.wait_for_function('__wn.grid')
    expect(p2.locator('#gnote')).to_contain_text('Old data'); p2.evaluate('__wn.setOffset(47)'); m = p2.evaluate('__wn.offset'); assert 15 < m <= 16, m
    expect(p2.locator('#live')).not_to_contain_text('All'); shot(p2, 'old.png')
    p3 = pg.context.new_page(); p3.set_default_timeout(45000); p3.add_init_script(shift(90)); p3.route(lambda u: u.startswith('http'), mock.handle); p3.goto(F); p3.wait_for_selector('body.ready'); p3.wait_for_timeout(2500); assert not p3.evaluate('!!__wn.grid'), 'a forecast that has run out must not be shown'

LOSE = "(()=>{__wn.renderer.getContext().getExtension('WEBGL_lose_context').loseContext()})()"
def crash(b, errs):  # graphics die: restart lighter, then without the chip. A killed tab is noticed at the next start.
    import os, signal, psutil
    pg = open_page(b, errs, "localStorage.getItem('wn.low')??localStorage.setItem('wn.low','false')"); pg.wait_for_function('__wn.grid'); eq(pg.evaluate("document.querySelector('#globe').width/innerWidth"), 1, 'the globe is drawn at the size it is shown'); D = pg.locator('#crash')
    pg.evaluate(LOSE); pg.wait_for_function('window.__wn?.GFX===1'); expect(D).to_contain_text('graphics stopped working'); expect(D).to_contain_text('lighter graphics'); assert 'graphics reset' in pg.input_value('#crashr'); pg.click('#crashx'); pg.wait_for_function('__wn.grid && __wn.draws>5'); pg.wait_for_timeout(1500); shot(pg, 'light.png')
    pg.evaluate(LOSE); pg.wait_for_function('window.__wn?.GFX===2'); expect(D).to_contain_text('without using your graphics chip'); pg.click('#crashx'); assert pg.evaluate('!!__wn.soft'); pg.reload(); pg.wait_for_function('window.__wn?.GFX===2'); expect(D).to_be_hidden(); pg.locator('#live').click(); expect(pg.locator('#full')).to_be_visible(); pg.click('#rep'); assert 'graphics: not used' in pg.input_value('#crashr'); pg.click('#crashx'); pg.click('#full'); pg.wait_for_function('window.__wn?.GFX===0')
    pg.wait_for_function('__wn.grid'); pg.evaluate("__wn.openPoint(10,10)"); pg.wait_for_timeout(5500); c = pg.context
    for q in psutil.Process().children(recursive=True):
        try:
            if '--type=renderer' in ' '.join(q.cmdline()): os.kill(q.pid, signal.SIGKILL)
        except psutil.Error: pass
    pg.wait_for_timeout(500) if not pg.is_closed() and False else time.sleep(.5)
    pg = c.new_page(); pg.set_default_timeout(45000); pg.add_init_script("(()=>{const n=Date.now.bind(Date);Date.now=()=>n()+200000})()"); pg.route(lambda u: u.startswith('http'), mock.handle); pg.goto(F); pg.wait_for_function('window.__wn?.GFX===1'); D = pg.locator('#crash')
    expect(D).to_contain_text('stopped unexpectedly'); rep = pg.input_value('#crashr'); assert 'opened a place' in rep and 'frames drawn' in rep, rep

def soft(b, errs):  # the globe without the graphics chip does everything that matters
    global F; F0 = F; F = F + '?g=2'
    try: pg = open_page(b, errs, viewport=dict(width=1200, height=720))
    finally: F = F0
    pg.wait_for_function('__wn.grid'); eq(pg.evaluate('[__wn.soft.cv.width,__wn.soft.cv.height]'), [1200, 720], 'canvas size'); P = "([x,y])=>[...__wn.soft.ctx.getImageData(x,y,1,1).data].slice(0,3).join()"
    pg.wait_for_timeout(1200); seen = set()
    for k in ('temp', 'wind', 'press', 'none'): pg.click(f'#layers [data-k={k}]'); pg.wait_for_timeout(700); seen.add(pg.evaluate(P, [600, 300]))
    eq(len(seen), 4, 'each layer paints its own colours'); pg.click('#layers [data-k=rain]'); pg.wait_for_function('__wn.radar && __wn.soft.radar')
    pg.evaluate("__wn.flyTo(45.9,7.2,.05)"); pg.wait_for_selector('.lab.peak', state='attached'); pg.wait_for_function('[...__wn.tiles.values()].some(t=>t.px)'); pg.wait_for_timeout(1500); shot(pg, 'soft.png'); pg.evaluate('__wn.flyTo(30,-42,.4)'); pg.wait_for_timeout(3500); pg.mouse.click(560, 300); pg.wait_for_selector('.chart'); pg.wait_for_timeout(600); m = pg.evaluate(RING); assert abs(m[0] - 560) < 1.5 and abs(m[1] - 300) < 1.5, m
    a = pg.evaluate('__wn.view.alt'); pg.mouse.move(600, 300); pg.mouse.wheel(0, 300); pg.wait_for_function(f'__wn.view.alt>{a * 1.2}'); pg.wait_for_timeout(1500); n = pg.evaluate('__wn.draws'); pg.wait_for_timeout(1500); assert pg.evaluate('__wn.draws') - n <= 2, 'keeps drawing while idle'

LABEL = "(()=>{for(const e of document.querySelectorAll('.lab.city span')){const b=e.getBoundingClientRect();if(b.left>%d&&b.right<%d&&b.top>%d&&b.bottom<%d)return [b.left+b.width/2,b.top+b.height/2,e.firstChild.textContent.trim()]}})()"
def mouse(b, errs):  # city names must not block the globe: scroll, drag and click on them
    pg = open_page(b, errs, LOW); pg.wait_for_function("document.querySelectorAll('.lab.city b').length>5"); L = LABEL % (330, 1000, 60, 480)
    x, y, n = pg.evaluate(L); a = pg.evaluate('__wn.view.alt'); pg.mouse.move(x, y); eq(pg.evaluate("document.querySelector('#globe').style.cursor"), 'pointer', 'hand over a city name'); pg.mouse.wheel(0, -120); pg.wait_for_function(f'__wn.view.alt<{a * .85}')
    pg.wait_for_timeout(1500); x, y, n = pg.evaluate(L); lon = pg.evaluate('__wn.view.lon'); pg.mouse.move(x, y); pg.mouse.down(); pg.mouse.move(x - 90, y, steps=6); pg.wait_for_timeout(120); pg.mouse.up(); assert abs(pg.evaluate('__wn.view.lon') - lon) > 1, 'drag starting on a label'
    expect(pg.locator('#panel')).to_be_hidden(); pg.wait_for_timeout(1200); x, y, n = pg.evaluate(L); pg.mouse.click(x, y); eq(pg.inner_text('#body h1'), n, 'clicking a city name opens it'); pg.wait_for_selector('.chart')
    pg.set_viewport_size(dict(width=1000, height=640)); pg.wait_for_timeout(400); pg.click('#q'); pg.keyboard.type('sao pau'); eq('São Paulo' in pg.inner_text('#results'), True, 'search ignores accents')

def touch(b, errs):  # fingers: shaky taps count, the tapped spot stays visible, scrolling past the chart keeps the time
    pg = open_page(b, errs, LOW, viewport=dict(width=390, height=844), device_scale_factor=2, has_touch=True, is_mobile=True); pg.wait_for_timeout(1500); c = pg.context.new_cdp_session(pg)
    def swipe(x, y, dx, dy, n=6):
        c.send('Input.dispatchTouchEvent', dict(type='touchStart', touchPoints=[dict(x=x, y=y)]))
        for i in range(1, n + 1): c.send('Input.dispatchTouchEvent', dict(type='touchMove', touchPoints=[dict(x=x + dx * i / n, y=y + dy * i / n)])); pg.wait_for_timeout(16)
        c.send('Input.dispatchTouchEvent', dict(type='touchEnd', touchPoints=[]))
    swipe(200, 560, 5, 5); pg.wait_for_selector('.chart'); pg.wait_for_timeout(2500); m = pg.evaluate("(()=>{const m=document.querySelector('.lab.sel').getBoundingClientRect();return m.top})()"); assert 100 < m < 380, f'marker at {m}, hidden by the panel'
    pg.wait_for_function('__wn.data.checked'); pg.locator('.chart').scroll_into_view_if_needed(); pg.wait_for_timeout(300); k = pg.locator('.chart').bounding_box(); s0 = pg.evaluate("document.querySelector('#panel').scrollTop")
    swipe(200, k['y'] + 90, 0, -80); pg.wait_for_timeout(400); eq(pg.evaluate('__wn.offset'), 0, 'time after scrolling past the chart')
    pg.locator('.chart').scroll_into_view_if_needed(); pg.wait_for_timeout(300); k = pg.locator('.chart').bounding_box(); swipe(80, k['y'] + 60, 150, 0); pg.wait_for_timeout(300); o = pg.evaluate('__wn.offset'); assert 12 < o < 19, f'dragging sideways gave {o}'; shot(pg, 'touch.png')

def refill(b, errs):  # over the per-minute limit: show what there is, then fill in the rest without being asked
    mock.MODE = 'met'; ALLOWED.append('429'); pg = open_page(b, errs, LOW + ";window.__wnRetry=2500"); pg.evaluate("void __wn.openPoint(63.46,142.79,{title:'Oymyakon'})"); expect(pg.locator('#body')).to_contain_text('one source')
    mock.MODE = 'ok'; expect(pg.locator('#body')).to_contain_text('Compare 7 forecasts', timeout=15000)

def station(b, errs):  # a nearby station is warmer than the forecast: say so, and nudge the temperature towards it
    mock.ELEV = 40; pg = open_page(b, errs, LOW + ";localStorage.setItem('wn.imperial','false')"); go = "([a,o])=>void __wn.openPoint(a,o,{title:'Tel Aviv'})"; pg.evaluate(go, [32.03, 34.88]); pg.wait_for_function('__wn.data?.checked'); raw = pg.evaluate("__wn.data.h.temperature_2m.slice()")
    mock.STATION_TEMP = lambda s: 40.0 if s != 'LLBG' else pg_temp; pg_temp = pg.evaluate("(()=>{const h=__wn.data.h,i=h.time.findIndex(t=>t>Date.now()/1e3)-1;return h.temperature_2m[i]})()") + 3
    pg.reload(); pg.wait_for_selector('body.ready'); pg.evaluate(go, [32.03, 34.88]); pg.wait_for_function('__wn.data?.shift'); expect(pg.locator('.obs')).to_contain_text('measured at Tel-aviv'); d = pg.evaluate("(r=>{const h=__wn.data.h,i=h.time.findIndex(t=>t>Date.now()/1e3)-1;return [h.temperature_2m[i]-r[i],h.temperature_2m[i+20]-r[i+20]]})", raw)
    assert 1 < d[0] < 3.2, d; assert abs(d[1]) < .01, d; expect(pg.locator('#body')).to_contain_text('Next 24 hours')

def radar(b, errs):  # rain radar shows on "Rain and snow" only, and isn't downloaded before that
    pg = open_page(b, errs, LOW); pg.wait_for_function('__wn.grid'); pg.wait_for_timeout(1500); eq([c for c in mock.calls if 'rainviewer' in c], [], 'radar requests on Temperature'); eq(pg.evaluate('__wn.radar'), False, 'radar on Temperature')
    pg.click('#layers [data-k=rain]'); pg.wait_for_function('__wn.radar'); shot(pg, 'rain.png')
    for k in ('temp', 'humid', 'wind', 'none'): pg.click(f'#layers [data-k={k}]'); pg.wait_for_function('!__wn.radar')
    pg.click('#d1 summary'); L = pg.locator('#kinds label:has([data-k=radar])'); L.click(); L.click(); pg.wait_for_function('__wn.radar'); eq(pg.get_attribute('#layers [data-k=rain]', 'aria-pressed'), 'true', 'turning radar on opens its view')

def now(b, errs):  # the right-hand column: events, weather, tsunami status told honestly
    mock.TSUNAMI = True; pg = open_page(b, errs, LOW, viewport=dict(width=1360, height=800)); N = pg.locator('#natural'); expect(N).to_contain_text('Tsunami Warning'); expect(N).to_contain_text('Flood in Testland'); expect(N).to_contain_text('Red alert'); expect(N).not_to_contain_text('No US tsunami')
    eq(N.locator('button', has_text='08P').count(), 1, 'one cyclone, not two'); expect(pg.locator('#extremes')).to_contain_text('Coldest'); expect(pg.locator('#extremes')).to_contain_text('Tornado Warning'); pg.wait_for_timeout(1500); shot(pg, 'now.png')
    N.locator('button', has_text='Flood').click(); expect(pg.locator('.event')).to_contain_text('Flood in Testland'); expect(pg.locator('#now')).to_be_hidden(); z, k = pg.locator('#zoomb').bounding_box(), pg.locator('#dock').bounding_box(); assert z['y'] + z['height'] < k['y'] or z['x'] > k['x'] + k['width'], 'zoom buttons are covered by the bar'; pg.click('#close'); expect(pg.locator('#now')).to_be_visible(); pg.locator('#extremes button').first.click(); pg.wait_for_selector('.chart'); pg.click('#close')
    pg.set_viewport_size(dict(width=900, height=650)); expect(N).to_be_hidden(); z, k = pg.locator('#zoomb').bounding_box(), pg.locator('#dock').bounding_box(); assert z['y'] + z['height'] < k['y'], 'zoom buttons are covered by the bar'
    pg.set_viewport_size(dict(width=390, height=800)); expect(N).to_be_hidden(); pg.click('#menu'); expect(N).to_contain_text('Flood'); shot(pg, 'now-phone.png'); mock.TSUNAMI = False; pg.reload(); expect(pg.locator('.tsn').first).to_contain_text('No US tsunami alerts'); mock.MODE = 'none'; ALLOWED.extend(['503', '429']); pg.reload(); expect(pg.locator('.tsn').first).to_contain_text('Couldn’t check')

RING = "(()=>{const e=document.querySelector('.lab.sel i').getBoundingClientRect();return [e.left+e.width/2,e.top+e.height/2]})()"
def anchor(b, errs):  # the marker is where you clicked, and stays under the mouse while zooming and dragging
    pg = open_page(b, errs, LOW, viewport=dict(width=1360, height=800)); pg.wait_for_timeout(800); off = lambda x, y: max(abs(p - q) for p, q in zip(pg.evaluate(RING), (x, y)))
    for x, y, lat, lon in ((420, 440, 45, 10), (820, 250, -33, 150), (600, 380, 68, 25)):
        pg.evaluate("v=>Object.assign(__wn.view,v)", dict(lat=lat, lon=lon, alt=.6)); pg.mouse.move(x, y); pg.mouse.wheel(0, 1); pg.wait_for_timeout(700); pg.mouse.click(x, y); pg.wait_for_selector('.chart'); pg.wait_for_timeout(1200); d = off(x, y); assert d < 1.5, f'marker {d:.1f}px from the click'
        for _ in range(3):
            for _ in range(4): pg.mouse.wheel(0, -150); pg.wait_for_timeout(60)
            pg.wait_for_timeout(800); d = off(x, y); assert d < 1.5, f'marker drifted {d:.1f}px at altitude {pg.evaluate("__wn.view.alt")}'
        for _ in range(8): pg.mouse.wheel(0, 150); pg.wait_for_timeout(60)
        pg.wait_for_timeout(800); d = off(x, y); assert d < 1.5, f'marker drifted {d:.1f}px zooming out'
        pg.mouse.down(); pg.mouse.move(x + 60, y - 50, steps=6); pg.wait_for_timeout(300); d = off(x + 60, y - 50); pg.mouse.up(); assert d < 1.5, f'marker {d:.1f}px from the pointer while dragging'; pg.click('#close'); pg.wait_for_timeout(500)
    bad = pg.evaluate('''()=>{let bad=[],n=0;for(let i=0;i<400;i++){Object.assign(__wn.view,{lat:(Math.random()-.5)*150,lon:Math.random()*360-180,alt:.01*250**Math.random()});__wn.place();const x=300+Math.random()*760,y=60+Math.random()*560,a=__wn.groundAt(x,y);if(!a)continue;n++;__wn.view.alt*=.6;const ok=__wn.aim(a,x,y),q=__wn.groundAt(x,y);if(ok&&q.distanceTo(a)>__wn.view.alt*.003||!isFinite(__wn.view.lat+__wn.view.lon))bad.push([i,ok])}return [n,bad.length]}'''); assert bad[0] > 150 and bad[1] == 0, bad

def peaks(b, errs):  # mountains appear when zooming in, open with the summit's own forecast, and can be searched or switched off
    urls = []; pg = open_page(b, errs, LOW); pg.on('request', lambda r: urls.append(r.url)); pg.wait_for_function("document.querySelectorAll('.lab.city').length>3"); eq(pg.evaluate('!!__wn.peaks'), False, 'peaks loaded before zooming in')
    pg.evaluate("__wn.flyTo(45.9,7.2,.05)"); pg.wait_for_function("[...document.querySelectorAll('.lab.peak')].some(e=>e.textContent.includes('Mont Blanc'))"); pg.wait_for_timeout(2500); n = pg.locator('.lab.peak').count(); assert 5 < n <= 16, n; assert pg.locator('.lab.city').count() >= 6, 'cities are still there'; shot(pg, 'peaks.png')
    pg.locator('.lab.peak span', has_text='Mont Blanc').click(force=True); expect(pg.locator('#body h1')).to_contain_text('Mont Blanc'); expect(pg.locator('.where')).to_contain_text('Mountain peak'); pg.wait_for_function('__wn.data?.checked'); expect(pg.locator('#body')).to_contain_text('summit')
    assert any('elevation=48' in u and 'models=' in u for u in urls) and any('altitude=48' in u for u in urls), 'forecast is asked for at the summit height'; pg.click('#close')
    pg.click('#q'); pg.keyboard.type('matterhorn'); expect(pg.locator('#results li', has_text='Mountain peak').first).to_contain_text('14,692 ft'); pg.keyboard.press('Escape')
    pg.click('#d1 summary'); pg.click('#kinds label:has([data-k=peaks])'); expect(pg.locator('.lab.peak')).to_have_count(0); eq(pg.evaluate('__wn.peakCount()'), 0, 'peaks drawn when off')
    # the website build keeps the peaks in their own file
    h = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(type('Q', (http.server.SimpleHTTPRequestHandler,), dict(log_message=lambda *a: None)), directory=str(mock.ROOT / '_site'))); threading.Thread(target=h.serve_forever, daemon=True).start(); base = f'http://127.0.0.1:{h.server_port}/'
    p2 = b.new_page(); got = []; p2.on('request', lambda r: got.append(r.url)); p2.route(lambda u: u.startswith('http') and not u.startswith(base), mock.handle); p2.add_init_script(LOW); p2.goto(base); p2.wait_for_selector('body.ready'); p2.wait_for_timeout(1500); eq([u for u in got if 'peaks' in u], [], 'peaks file fetched too early')
    # an old saved copy of the page replaces itself with the current version, once
    p3 = b.new_page(); p3.route(lambda u: u.startswith('http') and not u.startswith(base), mock.handle); p3.route('**/version.txt*', lambda r: r.fulfill(status=200, body='99.0.0')); nav = []; p3.on('framenavigated', lambda f: nav.append(f.url)); p3.goto(base); p3.wait_for_timeout(5000); eq(len([u for u in nav if '#' not in u]), 2, f'reloads for a new version {nav}'); p3.close()
    p2.evaluate("__wn.flyTo(45.9,7.2,.05)"); p2.wait_for_selector('.lab.peak', state='attached', timeout=30000); eq(len([u for u in got if 'peaks.bin' in u]), 1, 'peaks file requests')

ALL = dict(soft=soft, peaks=peaks, anchor=anchor, now=now, radar=radar, station=station, refill=refill, mouse=mouse, touch=touch, crash=crash, desktop=desktop, globe=globe, phone=phone, offline=offline, resume=resume, old=old)
if __name__ == '__main__':
    if len(sys.argv) == 2:
        errs = []; t = time.time()
        if sys.argv[1] in ('resume', 'old'): PROFILE = tempfile.mkdtemp()
        with sync_playwright() as p: ALL[sys.argv[1]](p.chromium.launch(args=GL), errs)
        errs = [e for e in errs if 'fonts.googleapis' not in e and not ('400' in e and 'models=' in e) and not any(a in e for a in ALLOWED)]
        assert not errs, errs[:5]; print(f'ok   {sys.argv[1]} ({time.time() - t:.0f} s)'); sys.exit()
    todo = list(ALL); bad = 0; run = []
    while todo or run:  # three at a time: software rendering is heavy on the CPU
        while todo and len(run) < 3: n = todo.pop(0); run.append((n, subprocess.Popen([sys.executable, __file__, n], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)))
        n, pr = run.pop(0); out = pr.communicate()[0]; bad += pr.returncode != 0; print(out.strip() if not pr.returncode else f'FAIL {n}\n{out[-1500:]}', flush=True)
    sys.exit(bad and 1)
