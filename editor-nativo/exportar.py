"""Blender -b Santuario.blend -P exportar.py. Solo publica geometría, deja intactas las escenas."""
import bpy, os
from pathlib import Path
root=globals().get('root',Path(bpy.data.filepath).parent)
models=(root/'modelos').resolve()
if models.parent!=root.resolve(): raise ValueError('Directorio de modelos fuera del proyecto')
selection=list(bpy.context.selected_objects)
active=bpy.context.view_layer.objects.active
seen={}
for ob in list(bpy.context.scene.objects):
    key=ob.get('falcon_glb')
    if not key: continue
    path=(root/key).resolve()
    if path.parent!=models or path.suffix!='.glb': raise ValueError(key)
    if key in seen:
        if seen[key]!=ob.data: raise ValueError('Mallas independientes con la misma ruta: '+key)
        continue
    seen[key]=ob.data
    tmp=ob.copy(); bpy.context.collection.objects.link(tmp)
    tmp.parent=None; tmp.matrix_world.identity()
    bpy.ops.object.select_all(action='DESELECT'); tmp.select_set(True)
    bpy.context.view_layer.objects.active=tmp
    target=path.with_suffix('.nuevo.glb')
    if target.exists() or target.is_symlink(): raise FileExistsError(target)
    try:
        ret=bpy.ops.export_scene.gltf(filepath=str(target),export_format='GLB',use_selection=True,export_apply=True,export_animations=False,export_yup=True)
        if 'FINISHED' not in ret: raise ValueError(key)
        os.replace(target,path)
    finally: bpy.data.objects.remove(tmp,do_unlink=True)
for ob in selection: ob.select_set(True)
bpy.context.view_layer.objects.active=active
if not seen: raise ValueError('No hay mallas con falcon_glb')
print('FALCON-GLB',len(seen))
