from pathlib import Path
ROOT=Path(__file__).resolve().parent.parent;OUT=ROOT/'test'/'shots';OUT.mkdir(exist_ok=True)
import json,math,time,sys,io,random
from urllib.parse import urlparse,parse_qs
from playwright.sync_api import sync_playwright
from PIL import Image,ImageDraw
now=int(time.time());d0=now//86400*86400
def wx(la,lo,h):
    t=30*math.cos(math.radians(la*1.15))-8-(22 if 50<la<75 and 80<lo<150 else 0)+4*math.sin((h+lo/15)*.26)
    w=6+5*math.sin(la*.11+lo*.05); return dict(temperature_2m=t,apparent_temperature=t-5,relative_humidity_2m=70,dew_point_2m=t-4,precipitation=max(0,2*math.sin(lo*.09+la*.13+h*.1)-1),precipitation_probability=40,snowfall=(.4 if t<0 and math.sin(lo*.09+la*.13+h*.1)>.5 else 0),weather_code=73 if t<0 else 61,cloud_cover=50+50*math.sin(lo*.07+la*.1),pressure_msl=1008+18*math.cos(la*.1+lo*.04+h*.05),wind_speed_10m=w,wind_direction_10m=(lo*2+la*3)%360,wind_gusts_10m=w*1.7,visibility=9000,cape=120,freezing_level_height=400,snow_depth=.34,uv_index=.3,is_day=1 if 8<=(h+lo/15)%24<=16 else 0,soil_temperature_0cm=t-2,wind_speed_180m=w*1.6,shortwave_radiation=20)
calls=[]
def handle(r):
    u=r.request.url;h=urlparse(u).netloc;q={k:v[0] for k,v in parse_qs(urlparse(u).query).items()};H={'access-control-allow-origin':'*'}
    calls.append(h)
    J=lambda o:r.fulfill(status=200,headers=H,json=o)
    if h=='api.open-meteo.com':
        if MODE=='met': return r.fulfill(status=429,headers=H,json={"error":True,"reason":"Daily API request limit exceeded"})
        out=[]
        for la,lo in zip(q['latitude'].split(','),q['longitude'].split(',')):
            la,lo=float(la),float(lo);o=dict(latitude=la,longitude=lo,elevation=741,utc_offset_seconds=36000,timezone_abbreviation='GMT+10')
            if 'current' in q: x=wx(la,lo,(now-d0)/3600);o['current']={k:x[k] for k in q['current'].split(',')}|{'time':now}
            if 'hourly' in q:
                P=24*int(q.get('past_days',0));n=int(q['forecast_days'])*24+P;ts=[d0-P*3600+3600*k for k in range(n)];X=[wx(la,lo,k-P) for k in range(n)];o['hourly']={'time':ts}|{v:[x[v] for x in X] for v in q['hourly'].split(',')}
            if 'daily' in q:
                n=11;D=[d0-86400-36000+86400*k for k in range(n)];o['daily']=dict(time=D,weather_code=[73,3,0,2,71,61,95,45,1,75,80],temperature_2m_max=[-38+k for k in range(n)],temperature_2m_min=[-50+k*1.3 for k in range(n)],precipitation_sum=[k*.4 for k in range(n)],precipitation_probability_max=[40]*n,snowfall_sum=[k*.3 for k in range(n)],wind_speed_10m_max=[8]*n,wind_gusts_10m_max=[15]*n,wind_direction_10m_dominant=[90]*n,sunrise=[t+36000 for t in D],sunset=[t+54000 for t in D],uv_index_max=[.4]*n)
            out.append(o)
        return J(out if len(out)>1 else out[0])
    if h=='api.met.no':
        T=[]
        for k in range(100): T.append(dict(time=time.strftime('%Y-%m-%dT%H:00:00Z',time.gmtime(now+3600*(k if k<50 else 50+(k-50)*6)-now%3600)),data=dict(instant=dict(details=dict(air_temperature=-40+k*.1,wind_speed=3,wind_from_direction=90,relative_humidity=70,dew_point_temperature=-44,cloud_area_fraction=30,air_pressure_at_sea_level=1020)),**{('next_1_hours' if k<50 else 'next_6_hours'):dict(summary=dict(symbol_code='lightsnow'),details=dict(precipitation_amount=.2))})))
        return J(dict(geometry=dict(coordinates=[1,2,741]),properties=dict(timeseries=T)))
    if 'air-quality' in h: return J(dict(current=dict(us_aqi=36,pm2_5=3.8,pm10=4,dust=0,ozone=71,nitrogen_dioxide=2)))
    if 'marine' in h: return J(dict(current=dict(wave_height=None,wave_period=None)))
    if 'geocoding' in h: return J(dict(results=[dict(name='Oymyakon',latitude=63.46217,longitude=142.7949,country='Russia',admin1='Sakha',population=800)]))
    if 'usgs' in h:
        random.seed(3);return J(dict(features=[dict(properties=dict(type='earthquake',mag=2.5+random.random()**2*4,place='77 km WNW of Diego de Almagro, Chile',time=(now-5000*k)*1000,tsunami=0,felt=3,url='https://earthquake.usgs.gov/x'),geometry=dict(coordinates=[random.choice([140,-70,120,160])+random.random()*12,random.random()*90-40,33])) for k in range(45)]))
    if 'eonet' in h:
        t=time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime(now-9000));random.seed(5)
        if 'wildfires' in u: E=[('wildfires','Wildfires','Wildfire %d'%k,[[-100+random.random()*20,30+random.random()*15]],550,'acres') for k in range(80)]
        else: E=[('severeStorms','Severe Storms','Tropical Cyclone 08P',[[128+k*.9,10+k*.8] for k in range(9)],65,'kts'),('volcanoes','Volcanoes','Sheveluch Volcano, Russia',[[161.36,56.65]],None,None),('seaLakeIce','Sea and Lake Ice','Iceberg A81',[[-40,-65]],400,'NM^2')]
        return J(dict(events=[dict(title=n,link='https://eonet',categories=[dict(id=c,title=C)],sources=[],geometry=[dict(date=t,type='Point',coordinates=p,magnitudeValue=m,magnitudeUnit=mu) for p in g]) for c,C,n,g,m,mu in E]))
    if h=='api.rainviewer.com': return J(dict(host='https://tilecache.rainviewer.com',radar=dict(past=[dict(time=now-now%600,path='/v2/radar/abc')])))
    if 'ovation' in u: return J(dict(coordinates=[[lo,la,max(0,40-abs(la-68)*5)] for lo in range(360) for la in range(-90,91)]))
    if 'k-index' in u: return J([dict(time_tag='x',Kp=2.33)])
    def img(im,f='PNG'):
        b=io.BytesIO();im.save(b,f);r.fulfill(status=200,headers=H|{'content-type':'image/'+f.lower()},body=b.getvalue())
    if 'tilecache' in h:
        im=Image.new('RGBA',(512,512));z,x,y=map(int,u.split('/512/')[1].split('/')[:3])
        if (x,y) in((6,3),(2,3)): ImageDraw.Draw(im).ellipse((250,250,290,275),fill=(0,120,200,255))
        return img(im)
    if 'arcgis' in h:
        z=int(u.split('/')[-3]);im=Image.new('RGB',(256,256),(90,100,70));D=ImageDraw.Draw(im);D.rectangle((0,0,255,255),outline=(130,140,110));D.text((100,120),'/'.join(u.split('/')[-3:]),fill='white');return img(im,'JPEG')
    if 'gibs' in h: return img(Image.new('RGB',(64,32),(120,130,150)),'JPEG')
    r.abort()
MODE='ok'
with sync_playwright() as p:
    b=p.chromium.launch(args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
    c=b.new_context(viewport=dict(width=1360,height=800),locale='en-US',timezone_id='America/New_York');pg=c.new_page();errs=[]
    pg.on('pageerror',lambda e:errs.append(str(e)));pg.on('console',lambda m:errs.append(m.text) if m.type=='error' else None)
    pg.route(lambda u:u.startswith('http'),handle);pg.set_default_timeout(90000)
    F=(ROOT/'weathernerd.html').as_uri()
    def shot(n): pg.screenshot(path=str(OUT/n),timeout=120000)
    pg.goto(F);pg.wait_for_selector('body.ready');pg.wait_for_function("document.querySelectorAll('#extremes button').length==4");pg.wait_for_timeout(9000);shot('a.png')
    pg.fill('#q','oymyak');pg.wait_for_timeout(1500);pg.keyboard.press('Enter');pg.wait_for_timeout(9000);print(errs[:5],pg.inner_text('#body')[:300]);pg.wait_for_selector('.week',timeout=20000);pg.wait_for_timeout(9000);shot('b.png')
    print(pg.inner_text('#body')[:1500]);pg.evaluate("document.querySelector('#panel').scrollTop=560");shot('c.png')
    pg.click('#layers [data-k=rain]');pg.click('#units');pg.evaluate("t=>{const e=document.querySelector('#time');e.value=20;e.dispatchEvent(new Event('input'));e.dispatchEvent(new Event('change'))}",1);pg.click('#zout');pg.wait_for_timeout(1500);pg.click('#zout');pg.evaluate("document.querySelector('#panel').scrollTop=0");pg.wait_for_timeout(5000);shot('d.png')
    pg.click('#layers [data-k=none]');pg.click('#nowb');pg.wait_for_timeout(1000);pg.evaluate("__wn.flyTo(20,125,1.3)");pg.click('#close');pg.wait_for_timeout(6000);pg.click('.lab.ev span >> nth=0',force=True);pg.wait_for_selector('.event');pg.wait_for_timeout(3000);shot('d.png');print(pg.inner_text('.event'));pg.click('#close');pg.click('#kinds label:has([data-k=sat])');pg.wait_for_timeout(1500);print('SAT',pg.inner_text('#toast'));pg.mouse.click(700,330);pg.wait_for_selector('.week');print('CLICK',pg.inner_text('#body h1'),pg.evaluate("location.hash"))
    c2=b.new_context(viewport=dict(width=390,height=844),device_scale_factor=2,has_touch=True);pg=c2.new_page();pg.on('pageerror',lambda e:errs.append(str(e)));MODE='met';pg.route(lambda u:u.startswith('http'),handle);pg.set_default_timeout(90000)
    pg.goto(F);pg.wait_for_selector('body.ready');pg.wait_for_timeout(6000);shot('e.png');pg.touchscreen.tap(200,350);pg.wait_for_selector('.week');pg.wait_for_timeout(5000);shot('f.png');print(pg.inner_text('.src'),pg.inner_text('.hero'))
    from collections import Counter;print(Counter(calls));print(errs[:10])
