"""Panel temporal registrado al abrir Blender desde Falcon. No modifica preferencias."""
import bpy, runpy
from pathlib import Path
import time, json, math, os, tempfile, sys
exportador=Path(__file__).with_name('exportar.py')
proyecto=Path(bpy.data.filepath).parent
config=json.loads((proyecto/'proyecto.falcon').read_text(encoding='utf-8-sig'))
escena=config['escena_principal']
if '--' in sys.argv:
    escena=sys.argv[sys.argv.index('--')+1]
archivo=(proyecto/escena).resolve()
if not archivo.is_relative_to(proyecto.resolve()) or archivo.suffix!='.fscn':
    raise ValueError('Escena fuera del proyecto')
base={}
pendientes=set()
ultima_lectura=0
def distinto(a,b):
    return any(abs(x-y)>1e-5 for x,y in zip(a,b))
def vinculados():
    objetos={}
    for obj in bpy.context.scene.objects:
        uid=obj.get('falcon_id')
        if not uid: continue
        if uid in objetos: raise ValueError('ID repetido en Blender: '+uid)
        if obj.parent: raise ValueError('Se requiere una instancia sin padre en Blender: '+obj.name)
        objetos[uid]=obj
    return objetos

def obtener(obj):
    x,y,z=obj.location
    rx,ry,rz=map(math.degrees,obj.rotation_euler)
    sx,sy,sz=obj.scale
    return dict(posicion=[x,z,-y],rotacion=[rx,rz,-ry],escala=[sx,sz,sy])

def recibir(automatico=False):
    global ultima_lectura
    revision=archivo.stat().st_mtime_ns
    datos=json.loads(archivo.read_text(encoding='utf-8-sig'))
    objetos=vinculados()
    modelos={o.get('falcon_glb'):o.data for o in objetos.values() if o.get('falcon_glb')}
    if not automatico:
        base.clear()
        pendientes.clear()
    cantidad=0
    conflictos=0
    for nodo in datos['raiz']['hijos']:
        uid=nodo['id']
        p=nodo['props']
        if uid not in objetos:
            ruta=p.get('malla')
            if ruta not in modelos: continue
            nuevo=bpy.data.objects.new(nodo['nombre'],modelos[ruta])
            nuevo['falcon_glb']=ruta
            nuevo['falcon_id']=uid
            bpy.context.scene.collection.objects.link(nuevo)
            objetos[uid]=nuevo
        obj=objetos[uid]
        if automatico and uid in base:
            origen,inicial=base[uid]
            local=obtener(obj)
            if not any(distinto(p[c],origen[c]) for c in local):
                pendientes.discard(uid)
                continue
            if uid in pendientes or obj.rotation_mode!='YXZ' or any(distinto(local[c],inicial[c]) for c in local):
                conflictos+=1
                continue
        x,y,z=p['posicion']; obj.location=(x,-z,y)
        x,y,z=p['escala']; obj.scale=(x,z,y)
        x,y,z=p['rotacion']; obj.rotation_mode='YXZ'
        obj.rotation_euler=tuple(map(math.radians,(x,-z,y)))
        base[uid]=(p,obtener(obj))
        cantidad+=1
    ultima_lectura=revision
    bpy.context.scene['falcon_conflictos']=conflictos
    return cantidad

def observar():
    if Path(bpy.data.filepath).parent!=proyecto: return None
    try:
        if bpy.context.scene.falcon_auto and bpy.context.mode=='OBJECT' and archivo.stat().st_mtime_ns!=ultima_lectura:
            recibir(True)
    except (OSError,ValueError,KeyError,TypeError) as exc:
        print('Falcon no pudo sincronizar',exc)
    return 1.0

def publicar():
    cambios={}
    for uid,obj in vinculados().items():
        if uid not in base: continue
        if obj.rotation_mode!='YXZ': raise ValueError('Usa el orden YXZ en '+obj.name)
        origen,inicial=base[uid]
        for campo,valor in obtener(obj).items():
            if distinto(inicial[campo],valor):
                cambios.setdefault(uid,{})[campo]=[origen[campo],[round(v,6) for v in valor]]
    marca=proyecto/'modelos'/'.falcon-sync'
    paquete=dict(escena=archivo.relative_to(proyecto.resolve()).as_posix(),version=time.time_ns(),cambios=cambios)
    with tempfile.NamedTemporaryFile(mode='w',encoding='utf8',dir=marca.parent,delete=False) as tmp:
        json.dump(paquete,tmp,allow_nan=False)
    os.replace(tmp.name,marca)
    pendientes.update(cambios)
    for uid,obj in vinculados().items():
        if uid in base:
            base[uid]=(obtener(obj),obtener(obj))
    return len(cambios)

class FALCON_OT_recibir(bpy.types.Operator):
    bl_idname="falcon.recibir"
    bl_label="Leer posiciones de Falcon"
    bl_options={'REGISTER','UNDO'}
    def invoke(self,context,event):
        return context.window_manager.invoke_confirm(self,event)
    def execute(self,context):
        cantidad=recibir()
        self.report({'INFO'},f"{cantidad} instancias actualizadas")
        return {'FINISHED'}

class FALCON_OT_exportar(bpy.types.Operator):
    bl_idname="falcon.publicar"
    bl_label="Publicar mallas en Falcon"
    def execute(self,context):
        if Path(bpy.data.filepath).parent!=proyecto:
            self.report({'ERROR'},'Abre el archivo del proyecto desde Falcon')
            return {'CANCELLED'}
        try:
            if context.mode!='OBJECT': bpy.ops.object.mode_set(mode='OBJECT')
            result=runpy.run_path(str(exportador))
            cantidad=publicar()
            self.report({'INFO'},f"{len(result['seen'])} GLB y {cantidad} instancias. Vuelve a Falcon")
        except Exception as exc:
            self.report({'ERROR'},str(exc))
            return {'CANCELLED'}
        return {'FINISHED'}
class FALCON_PT_publicar(bpy.types.Panel):
    bl_label="Falcon Engine 1.8"
    bl_idname="FALCON_PT_publicar"
    bl_space_type='VIEW_3D'
    bl_region_type='UI'
    bl_category='Falcon'
    def draw(self,context):
        self.layout.prop(context.scene,'falcon_auto')
        conflictos=context.scene.get('falcon_conflictos',0)
        if conflictos: self.layout.label(text=f'{conflictos} cambios locales protegidos',icon='ERROR')
        self.layout.operator('falcon.publicar',icon='EXPORT')
        self.layout.label(text="F6 en Falcon para recargar")
        self.layout.operator('falcon.recibir',icon='IMPORT')
def menu(self,context):
    self.layout.operator('falcon.publicar',icon='EXPORT')
    self.layout.operator('falcon.recibir',icon='IMPORT')
for cls in (FALCON_OT_exportar,FALCON_OT_recibir,FALCON_PT_publicar): bpy.utils.register_class(cls)
bpy.types.Scene.falcon_auto=bpy.props.BoolProperty(name='Recibir al guardar en Falcon',default=True)
bpy.types.TOPBAR_MT_editor_menus.append(menu)
for area in bpy.context.screen.areas:
    if area.type=='VIEW_3D':
        space=area.spaces.active
        space.overlay.show_overlays=False
        space.shading.color_type='MATERIAL'
        space.region_3d.view_perspective='CAMERA'
print("FALCON-PANEL-OK",recibir())
bpy.app.timers.register(observar,first_interval=1.0)
