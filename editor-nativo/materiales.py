"""Texturas periódicas generadas en Blender para las losas de basalto y el latón."""
import bpy, json
import numpy as np
from math import tau
lib=out/'materiales'
lib.mkdir(exist_ok=True)
N=512
y,x=np.mgrid[0:N,0:N]/N
rng=np.random.default_rng(413)
def ondas(n):
    v=np.zeros_like(x)
    for k in range(10):
        a,b=rng.integers(-n,n+1,2)
        v+=np.cos(tau*(a*x+b*y+rng.random()))
    return v/5
def png(name,rgb):
    if rgb.ndim==2: rgb=np.stack([rgb]*3,axis=-1)
    img=bpy.data.images.new(name,width=N,height=N,alpha=False)
    img.colorspace_settings.name='Non-Color'
    rgba=np.concatenate([np.clip(rgb,0,1),np.ones((N,N,1))],axis=2)
    img.pixels.foreach_set(np.ascontiguousarray(rgba[::-1],dtype=np.float32).reshape(-1))
    img.file_format='PNG'; img.filepath_raw=str(lib/(name+'.png')); img.save()
    bpy.data.images.remove(img)
    return 'materiales/'+name+'.png'
for key in ('basalto','laton'):
    oro=key=='laton'
    grano=ondas(53)*.045+ondas(110)*.018
    flujo=ondas(4)+ondas(9)*.3+grano
    veta=np.exp(-np.abs(flujo)*43)
    anillo=np.abs(np.hypot(x-.5,y-.5)-.32)
    sello=np.exp(-anillo*300)*(.5+.5*np.cos(8*np.arctan2(y-.5,x-.5)))**2
    h=.5+.045*flujo+grano*.19-.037*veta+.014*sello
    dx=np.roll(h,1,1)-np.roll(h,-1,1)
    dy=np.roll(h,-1,0)-np.roll(h,1,0)
    normal=np.stack([dx,dy,np.ones_like(h)],axis=2)
    normal=.5+.5*normal/np.linalg.norm(normal,axis=2,keepdims=True)
    albedo=(1+.23*flujo+grano+.16*veta)[:,:,None]*np.array([.95,.64,.21] if oro else [.225,.231,.31])
    metal=(.89 if oro else .025)+grano
    rough=(.32 if oro else .058+.29*np.clip((ondas(3)-.04)*3,0,1))+.025*flujo+.055*veta+grano*.5
    emision=np.zeros_like(albedo)
    canales=dict(albedo=albedo,normal=normal,rugosidad=rough,metalico=metal,oclusion=.95-.37*veta,emision=emision,altura=h)
    mat={'nombre':key,'superficie':'opaca','pbr':{n:png(key+'_'+n,data) for n,data in canales.items()}}
    (lib/(key+'.mat')).write_text(json.dumps(mat,indent=2),encoding='utf8')
for node in nodes:
    p=node['props']
    if node['nombre']=='Losa':
        p.update(material='materiales/basalto.mat',escala_textura=1.475)
    if node.get('nombre') in ('Torii','Pagoda','Yukimi'):
        p['ranuras']=[dict(nombre='Oro',material='materiales/laton.mat')]
