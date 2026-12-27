"""End-to-end checks against mocked feeds. Scenarios are independent; with no arguments they all run in parallel."""
import subprocess, sys, tempfile, time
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
    pg = open_page(b, errs, LOW); pg.wait_for_function("__wn.grid"); expect(pg.locator('#gnote')).to_contain_text('approximate')
    expect(pg.locator('#kinds')).to_be_hidden(); shot(pg, 'first.png')
    pg.fill('#q', 'oymyak'); expect(pg.locator('#results')).to_contain_text('pop. 800'); pg.keyboard.press('Enter'); pg.wait_for_selector('.cmp', state='attached')
    eq(pg.inner_text('#body h1'), 'Oymyakon', 'title'); expect(pg.locator('.cmp')).to_be_hidden(); expect(pg.locator('#body dl')).to_be_hidden(); pg.click('text=Compare 8 forecasts'); rows = pg.locator('.cmp tbody tr'); eq(rows.count(), 9, 'one blend row + 8 sources (one retired)')
    eq(pg.inner_text('.cmp .mid th'), 'Blend of 8', 'blend label'); assert pg.inner_text('.cmp .mid td >> nth=0')[:-1] in pg.inner_text('.hero strong'), 'big number is the blend'
    assert 'far' in (pg.locator('.cmp tr', has_text='CMA').locator('td').first.get_attribute('class') or ''), 'outlier is flagged'
    pg.locator('.chart').scroll_into_view_if_needed(); b0 = pg.locator('.chart').bounding_box(); y = b0['y'] + 60; x = lambda f: b0['x'] + b0['width'] * f
    pg.mouse.move(x(.05), y); pg.mouse.down(); pg.mouse.move(x(.3), y, steps=4); pg.mouse.move(x(.5), y, steps=4); pg.mouse.up(); pg.wait_for_timeout(300)
    off = pg.evaluate('__wn.offset'); assert 21 < off < 25, off; expect(pg.locator('.when')).to_contain_text('Forecast for'); expect(pg.locator('#tlabel')).to_contain_text('your time')
    expect(pg.locator('.lab.city b')).to_have_count(0, timeout=5000)
    pg.click('#save'); expect(pg.locator('#saved')).to_contain_text('Oymyakon'); pg.click('#units'); expect(pg.locator('.hero strong')).to_contain_text('°C'); pg.keyboard.press('Escape'); expect(pg.locator('#panel')).to_be_hidden()
    pg.click('#nowb'); pg.reload(); pg.wait_for_selector('body.ready'); pg.click('#saved button'); pg.wait_for_selector('.cmp', state='attached'); eq(pg.inner_text('#save'), 'Saved ✓', 'saved survives reload'); shot(pg, 'panel.png')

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
    mock.MODE = 'ok'; pg.click('#retry'); pg.wait_for_selector('.cmp', state='attached')

def resume(b, errs):  # one failed batch: only the missing batches are fetched again, even after a reload
    mock.MODE = 'gridfail'; ALLOWED.append('503'); pg = open_page(b, errs, LOW); pg.wait_for_function("__wn.feeds['Global forecast']?.state=='bad'"); first = len(mock.gridcalls); eq(first, 4, 'first burst stays under the per-minute cap')
    pg.wait_for_timeout(500); pg.evaluate("localStorage.setItem('wn.calls','[]')"); pg.reload(); pg.evaluate(FAST); pg.wait_for_function('__wn.gridSaved'); eq(len(mock.gridcalls), 9, 'grid requests in total'); eq(len(set(mock.gridcalls)), 8, 'distinct batches')
    pg.reload(); pg.wait_for_function('__wn.grid?.full'); pg.wait_for_timeout(1000); eq(len(mock.gridcalls), 9, 'cached grid is reused')

def old(b, errs):  # a day later with the grid service down: colours are marked old, time stops where the data stops, then colours go
    pg = open_page(b, errs, LOW); pg.wait_for_function('__wn.grid'); pg.evaluate("localStorage.setItem('wn.calls','[]')"); pg.reload(); pg.evaluate(FAST); pg.wait_for_function('__wn.gridSaved')
    H = 36e5; at = pg.evaluate('__wn.grid.t0*1000'); mock.MODE = 'none'; ALLOWED.extend(['429', '503'])
    shift = lambda h: "(()=>{const N=Date.now.bind(Date),D=Date,o=%d-N();Date.now=()=>N()+o;window.Date=class extends D{constructor(...a){a.length?super(...a):super(N()+o)}}})()" % (at + h * H)
    p2 = pg.context.new_page(); p2.set_default_timeout(45000); p2.add_init_script(shift(40)); p2.route(lambda u: u.startswith('http'), mock.handle); p2.goto(F); p2.wait_for_selector('body.ready'); p2.wait_for_function('__wn.grid')
    expect(p2.locator('#gnote')).to_contain_text('Old data'); m = float(p2.get_attribute('#time', 'max')); assert 30 < m <= 31, m
    p2.evaluate("(()=>{const e=document.querySelector('#time');e.value=47;e.dispatchEvent(new Event('change'))})()"); assert p2.evaluate('__wn.offset') <= 31
    expect(p2.locator('#live')).not_to_contain_text('All'); shot(p2, 'old.png')
    p3 = pg.context.new_page(); p3.set_default_timeout(45000); p3.add_init_script(shift(90)); p3.route(lambda u: u.startswith('http'), mock.handle); p3.goto(F); p3.wait_for_selector('body.ready'); p3.wait_for_timeout(2500); assert not p3.evaluate('!!__wn.grid'), 'a forecast that has run out must not be shown'

def crash(b, errs):  # the browser takes the graphics away, then the tab dies: the page recovers and starts lighter
    ALLOWED.append('does not belong to this context')  # three.js tidying up objects of the lost context
    pg = open_page(b, errs); pg.wait_for_function('__wn.grid'); pg.evaluate("__wn.flyTo(40,-100,.3)"); pg.wait_for_function('[...__wn.tiles.values()].some(t=>t.mesh)')
    pg.evaluate("(()=>{window.x=__wn.renderer.getContext().getExtension('WEBGL_lose_context');x.loseContext()})()"); expect(pg.locator('#toast')).to_contain_text('save memory'); eq(pg.evaluate("localStorage['wn.low']"), 'true', 'low power')
    pg.wait_for_timeout(500); n = pg.evaluate('__wn.draws'); pg.evaluate('x.restoreContext()'); pg.wait_for_function(f'__wn.draws>{n}+3 && [...__wn.tiles.values()].some(t=>t.mesh)'); shot(pg, 'restored.png')
    pg.evaluate("localStorage['wn.low']='false'"); pg.reload(); pg.wait_for_selector('body.ready'); eq(pg.evaluate("localStorage['wn.low']"), 'false', 'an ordinary reload is not a crash')
    pg.evaluate("addEventListener('pagehide',()=>sessionStorage.setItem('wn.open','1'))"); pg.reload(); expect(pg.locator('#toast')).to_contain_text('closed unexpectedly'); eq(pg.evaluate("localStorage['wn.low']"), 'true', 'starts light after a crash')

ALL = dict(crash=crash, desktop=desktop, globe=globe, phone=phone, offline=offline, resume=resume, old=old)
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
