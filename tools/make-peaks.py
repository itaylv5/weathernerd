"""Builds assets/peaks.gz from Overture Maps (needs pyarrow, numpy, scipy, pillow; about 15 minutes, 1 GB of downloads).
Usage: python3 tools/make-peaks.py WORKDIR RELEASE   e.g. /tmp/peaks 2026-12-16.0"""
import sys, os
WORK = os.path.join(sys.argv[1], ''); REL = sys.argv[2]; os.makedirs(WORK, exist_ok=True)
import re,io,urllib.request,pyarrow.parquet as pq,time,collections,threading
B='https://overturemaps-us-west-2.s3.amazonaws.com/';t=urllib.request.urlopen(B+f'?list-type=2&prefix=release/{REL}/theme=base/type=land/').read().decode();K=list(zip(re.findall(r'<Key>([^<]+)',t),map(int,re.findall(r'<Size>(\d+)',t))))
class R(io.RawIOBase):
    def __init__(s,k,n): s.u=B+k;s.n=n;s.p=0;s.got=0
    def seekable(s): return True
    def readable(s): return True
    def seek(s,o,w=0): s.p=o if w==0 else s.p+o if w==1 else s.n+o;return s.p
    def tell(s): return s.p
    def read(s,n=-1):
        if n<0: n=s.n-s.p
        if n==0: return b''
        for k in range(5):
            try: d=urllib.request.urlopen(urllib.request.Request(s.u,headers={'Range':f'bytes={s.p}-{min(s.n,s.p+n)-1}'}),timeout=90).read();break
            except Exception:
                if k==4: raise
                time.sleep(2)
        s.p+=len(d);s.got+=len(d);return d
# 1. fetch only the columns needed
import pickle,os,pyarrow as pa,pyarrow.compute as pc
from concurrent.futures import ThreadPoolExecutor
C=['class','elevation','bbox.xmin','bbox.ymin','names.primary','names.common','wikidata'];S=WORK+'pk/';os.makedirs(S,exist_ok=True)
class F(R):
    def __init__(s,k,n): super().__init__(k,n);s.c=[]
    def read(s,n=-1):
        for a,d in s.c:
            if n>0 and a<=s.p and s.p+n<=a+len(d): x=d[s.p-a:s.p-a+n];s.p+=n;return x
        return super().read(n)
ex=ThreadPoolExecutor(40)
def get(u,a,b):
    for k in range(6):
        try: return a,urllib.request.urlopen(urllib.request.Request(u,headers={'Range':f'bytes={a}-{b-1}'}),timeout=60).read()
        except Exception: time.sleep(1+k)
    raise IOError
def one(i):
    if os.path.exists(S+str(i)): return
    k,n=K[i];f=F(k,n);p=pq.ParquetFile(f);m=p.metadata;out=[]
    for g0 in range(0,m.num_row_groups,16):
        G=list(range(g0,min(g0+16,m.num_row_groups)));rg=[]
        for g in G:
            for c in range(m.num_columns):
                x=m.row_group(g).column(c)
                if any(x.path_in_schema==q or x.path_in_schema.startswith(q+'.') for q in C): a=min(v for v in (x.dictionary_page_offset,x.data_page_offset) if v);rg.append((a,a+x.total_compressed_size))
        rg.sort();mg=[]
        for a,b in rg:
            if mg and a-mg[-1][1]<40000: mg[-1][1]=max(b,mg[-1][1])
            else: mg.append([a,b])
        f.c=list(ex.map(lambda r:get(f.u,*r),mg))
        t=p.read_row_groups(G,columns=C);t=t.filter(pc.is_in(t['class'],pa.array(['peak','volcano'])))
        for r in t.to_pylist(): nn=r['names'] or {};out.append((r['class'],r['elevation'],r['bbox']['xmin'],r['bbox']['ymin'],nn.get('primary'),dict(nn.get('common') or []).get('en'),bool(r['wikidata'])))
    pickle.dump(out,open(S+str(i),'wb'));print(i,len(out),flush=True)
if __name__=='__main__':
    with ThreadPoolExecutor(3) as e2: list(e2.map(one,range(63,-1,-1)))
    print('done')

# 2. check heights against terrain tiles, then measure isolation
import pickle,glob,io,os,math,numpy as np,urllib.request,time,re,unicodedata
from concurrent.futures import ThreadPoolExecutor
from PIL import Image
from scipy.spatial import cKDTree
S=WORK
A=[r for f in glob.glob(S+'pk/*') for r in pickle.load(open(f,'rb'))];print('files',len(glob.glob(S+'pk/*')),'peaks',len(A),flush=True)
A=[r for r in A if r[1] is not None and -400<r[1]<8850];lon=np.array([r[2] for r in A]);lat=np.array([r[3] for r in A]);ele=np.array([r[1] for r in A],float);print('with height',len(A),flush=True)
Z=7;n=2**Z;x=(lon+180)/360*n;s=np.sin(np.radians(np.clip(lat,-85,85)));y=(.5-np.log((1+s)/(1-s))/(4*np.pi))*n;tx=np.clip(x.astype(int),0,n-1);ty=np.clip(y.astype(int),0,n-1);T=sorted(set(zip(tx.tolist(),ty.tolist())));print('tiles',len(T),flush=True)
os.makedirs(S+'dem',exist_ok=True)
def tile(t):
    f=S+'dem/%d_%d.npy'%t
    if os.path.exists(f): return t,np.load(f)
    for k in range(6):
        try: d=urllib.request.urlopen(f'https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{Z}/{t[0]}/{t[1]}.png',timeout=40).read();break
        except Exception: time.sleep(1+k)
    else: return t,None
    a=np.asarray(Image.open(io.BytesIO(d)).convert('RGB')).astype(np.float32);h=(a[...,0]*256+a[...,1]+a[...,2]/256-32768).astype(np.float32);np.save(f,h);return t,h
dem=np.full(len(A),np.nan);order=np.lexsort((ty,tx));key=tx*1000+ty;ks=key[order]
with ThreadPoolExecutor(24) as ex:
    for t,h in ex.map(tile,T):
        a,b=np.searchsorted(ks,[t[0]*1000+t[1],t[0]*1000+t[1]+1]);I=order[a:b]
        if h is None: continue
        px=np.clip(((x[I]-t[0])*256).astype(int),0,255);py=np.clip(((y[I]-t[1])*256).astype(int),0,255);m=np.full(len(I),-9999.)
        for dx in(-1,0,1):
            for dy in(-1,0,1): m=np.maximum(m,h[np.clip(py+dy,0,255),np.clip(px+dx,0,255)])
        dem[I]=m
diff=ele-dem;print('diff percentiles',np.nanpercentile(diff,[.5,2,10,50,90,98,99.5]).round(),flush=True)
ok=(diff<900)&(diff>-400);bad=[(A[i][4],A[i][1],round(float(dem[i]))) for i in np.argsort(-np.nan_to_num(diff))[:12]];print('rejected',(~ok).sum(),bad,flush=True)
# feet typed as metres: fix when the converted value fits the terrain
ft=~ok&(abs(ele*.3048-dem)<250)&(ele>1200);ele=np.where(ft,(ele*.3048).round(),ele);ok|=ft;print('feet fixed',ft.sum())
I=np.where(ok)[0];lat,lon,ele=lat[I],lon[I],ele[I];A=[A[i] for i in I];N=len(I)
la,lo=np.radians(lat),np.radians(lon);P=np.c_[np.cos(la)*np.cos(lo),np.cos(la)*np.sin(lo),np.sin(la)];tr=cKDTree(P);iso=np.full(N,np.inf);left=np.arange(N)
for k in (8,32,128,512):
    for c in range(0,len(left),100000):
        J=left[c:c+100000];d,q=tr.query(P[J],k=min(k,N),workers=-1);hi=ele[q]>ele[J][:,None];f=hi.any(1);iso[J[f]]=d[f,hi[f].argmax(1)]
    left=np.where(np.isinf(iso))[0];print('k',k,'left',len(left),flush=True)
o=left[np.argsort(-ele[left])]
for i in o:
    H=np.where(ele>ele[i])[0]; iso[i]=np.sqrt(((P[H]-P[i])**2).sum(1).min()) if len(H) else 2
iso=2*np.arcsin(np.clip(iso/2,0,1))*6371
pickle.dump((A,lat,lon,ele,iso),open(S+'iso.pkl','wb'))
named=np.array([bool(r[4]) for r in A]);print('named',named.sum());
for v in (100,30,10,5,3,2,1.5,1): print('iso>%s km'%v,((iso>v)&named).sum())
for i in np.argsort(-iso)[:14]: print(A[i][4],A[i][5],ele[i],round(iso[i]))

# 3. name, rank and write
import pickle,gzip,numpy as np,unicodedata,re,sys
S=WORK;A,lat,lon,ele,iso=pickle.load(open(S+'iso.pkl','rb'))
def latin(s): return all(not c.isalpha() or 'LATIN' in unicodedata.name(c,'') or c in 'ʻʼꞌ' for c in s)
def name(r):
    p,e=(r[4] or '').strip(),(r[5] or '').strip(); n=p if p and latin(p) else e or p
    return re.sub(r'\s+',' ',re.sub(r'[|\n]',' ',n))[:48].strip()
nm=[name(r) for r in A];rank=iso*np.array([1.4 if r[6] else 1 for r in A]);keep=[i for i in np.argsort(-rank) if nm[i] and rank[i]>=1.0]
# the same summit mapped twice under one name
seen={};K=[]
for i in keep:
    k=(nm[i].lower(),round(lat[i]*50),round(lon[i]*50))
    if k in seen: continue
    seen[k]=1;K.append(i)
print('kept',len(K))
for N in (250000,):
    t='\n'.join('%s|%d|%d|%d|%d'%(nm[i],round(lat[i]*1000),round(lon[i]*1000),max(0,round(ele[i])),round(min(rank[i],20000)*10)) for i in K[:N]);g=gzip.compress(t.encode(),9,mtime=0);print(N,'iso cut %.1f km'%rank[K[min(N,len(K))-1]],'text %.1f MB gz %.2f MB'%(len(t.encode())/1e6,len(g)/1e6))
    open('assets/peaks.gz','wb').write(g)
