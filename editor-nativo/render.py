import bpy,sys
from pathlib import Path
prefs=bpy.context.preferences.addons['cycles'].preferences
prefs.compute_device_type='OPTIX'; prefs.get_devices()
for gpu in prefs.devices: gpu.use=(gpu.type=='OPTIX')
s=bpy.context.scene
if any(g.use for g in prefs.devices): s.cycles.device='GPU'
s.cycles.samples=int(sys.argv[-2])
s.render.resolution_percentage=int(sys.argv[-1])
s.render.filepath=str(Path(bpy.data.filepath).parent.parent/('Lluvia'+sys.argv[-1]+'.png'))
bpy.ops.render.render(write_still=True)
