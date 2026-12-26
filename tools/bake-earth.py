# NASA Blue Marble 8192x4096 + NASA topography -> relief-shaded day image
import numpy as np
from PIL import Image
Image.MAX_IMAGE_PIXELS=None
A=S='/tmp/claude-0/s/590089829994/scratchpad/tex/fr/src/assets/'
a=np.asarray(Image.open(A+'Albedo.jpg').convert('RGB')).astype(np.float32)
b=np.asarray(Image.open(A+'Bump.jpg').convert('L').resize((8192,4096),Image.LANCZOS)).astype(np.float32)
gx=np.roll(b,-1,1)-np.roll(b,1,1);gy=np.roll(b,-1,0)-np.roll(b,1,0);gy[0]=gy[-1]=0
lat=np.cos((np.arange(4096)+.5)/4096*np.pi-np.pi/2)[:,None];gx=gx/np.maximum(lat,.2)
sh=np.clip(1+(gx+gy)*.016,.7,1.3)[...,None]
old=Image.open('node_modules/three-globe/example/img/earth-blue-marble.jpg')
from PIL import ImageFilter
a0=a;sea=((a0[...,2]>a0[...,0]*1.25+12)&(b<b[1364,3413]+3)).astype(np.uint8)*255
sea=np.asarray(Image.fromarray(sea).filter(ImageFilter.GaussianBlur(1))).astype(np.float32)[...,None]/255
o=np.asarray(old.convert('RGB').resize((8192,4096),Image.BICUBIC)).astype(np.float32)
g=a0.mean(2,keepdims=True);land=(g+(a0-g)*.74)*.9*np.array([1,.97,.98])
shallow=np.clip((a0[...,1:2]-10)/120,0,1)
so=o@np.array([.3,.5,.2],dtype=np.float32);so=so[...,None]
water=np.array([8,38,62])+so*np.array([.10,.42,.62])+shallow*np.array([10,60,60])
a=land*sh*(1-sea)+water*sea;sh=1
im=Image.fromarray(np.clip(a*sh,0,255).astype(np.uint8));im.save('assets/earth-day-8k.jpg',quality=82,subsampling=2,progressive=False,optimize=True)
old=Image.open('node_modules/three-globe/example/img/earth-blue-marble.jpg')
def crop(i,lon,lat,w=30):
    k=i.width/360;x=(lon+180)*k;y=(90-lat)*k;return i.crop((int(x),int(y),int(x+w*k),int(y+w*.6*k))).resize((900,540),Image.LANCZOS)
o=Image.new('RGB',(1800,1080));o.paste(crop(old,75,42),(0,0));o.paste(crop(im,75,42),(900,0));o.paste(crop(old,-5,50),(0,540));o.paste(crop(im,-5,50),(900,540));o.save('/tmp/claude-0/s/590089829994/scratchpad/cmp.png')
# The app ships this resized to 4096x2048 as assets/earth-day.jpg: more is wasted at the zoom where it shows, and costs 130 MB of graphics memory
