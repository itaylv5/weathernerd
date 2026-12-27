"""Builds assets/stations.json: every airport weather station (METAR) that Iowa State's Mesonet lists as online.
Rows are [id, network, name, lat, lon, elevation in m]. Takes a few minutes; it asks slowly on purpose."""
import json, time, urllib.request, urllib.error
B = 'https://mesonet.agron.iastate.edu/geojson/'
def get(u):
    for k in range(6):
        try: return json.load(urllib.request.urlopen(B + u, timeout=60))
        except urllib.error.HTTPError as e:
            if e.code != 429: raise
            time.sleep(10 * (k + 1))
nets = sorted(f['id'] for f in get('networks.geojson')['features'] if f['id'].endswith('_ASOS')); out = {}
for n in nets:
    for f in (get(f'network/{n}.geojson') or {'features': []})['features']:
        p = f['properties']; lo, la = f['geometry']['coordinates']
        if p['online'] and not p['archive_end'] and p['elevation'] is not None and p['elevation'] > -450: out[p['sid']] = [p['sid'], n, (p['sname'] or p['sid']).strip(), round(la, 3), round(lo, 3), round(p['elevation'])]
    time.sleep(.4)
json.dump(sorted(out.values()), open('assets/stations.json', 'w'), separators=(',', ':'), ensure_ascii=False); print(len(nets), 'networks', len(out), 'stations')
