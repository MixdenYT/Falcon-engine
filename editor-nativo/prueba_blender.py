"""Ejecutar sobre un directorio de prueba creado expresamente con el santuario."""
import bpy, json, runpy
from pathlib import Path
raiz=Path(bpy.data.filepath).parent
assert raiz.name.startswith('prueba-puente-')
mod=runpy.run_path(str(Path(__file__).with_name('puente.py')))
archivo=mod['archivo']
datos=json.loads(archivo.read_text(encoding='utf8'))
obj=bpy.data.objects['Torii']
nodo=next(n for n in datos['raiz']['hijos'] if n['id']==obj['falcon_id'])
nodo['props']['posicion'][0]=2.625
archivo.write_text(json.dumps(datos),encoding='utf8')
mod['observar']()
assert obj.location.x==2.625
obj.location.x=3.0
nodo['props']['posicion'][0]=4.0
archivo.write_text(json.dumps(datos),encoding='utf8')
mod['observar']()
assert obj.location.x==3.0 and bpy.context.scene['falcon_conflictos']==1
bpy.ops.falcon.recibir()
assert obj.location.x==4.0
obj.location.z=1.5
obj.scale.y=.5
obj.rotation_euler.x=.25
bpy.ops.falcon.publicar()
paquete=json.loads((raiz/'modelos'/'.falcon-sync').read_text())
c=paquete['cambios'][obj['falcon_id']]
assert c['posicion'][1]==[4,1.5,3] and c['escala'][1]==[1,1,.5] and abs(c['rotacion'][1][0]-14.323945)<.00001
print('FALCON-AUTO-SYNC-OK')
