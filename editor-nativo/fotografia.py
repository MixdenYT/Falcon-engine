# Acabado de la escena de autoría. El render interactivo usa el conjunto PBR exportado.
from mathutils import Vector
sc=bpy.context.scene
sc.render.engine='CYCLES'
sc.cycles.samples=48; sc.cycles.use_denoising=True
sc.cycles.max_bounces=6; sc.cycles.diffuse_bounces=2; sc.cycles.glossy_bounces=3
sc.cycles.volume_bounces=0; sc.cycles.sample_clamp_indirect=4
sc.render.resolution_x=1920; sc.render.resolution_y=1080; sc.render.resolution_percentage=100
sc.render.image_settings.file_format='PNG'
sc.view_settings.view_transform='AgX'
sc.view_settings.look='AgX - Medium High Contrast'
sc.view_settings.exposure=.55
sc.render.filepath='//Lluvia.png'
cam.location=(-1.44,-12.65,1.18)
cam.rotation_euler=(Vector((.21,2.4,2.48))-cam.location).to_track_quat('-Z','Y').to_euler()
cam.data.lens=21
cam.data.dof.use_dof=True; cam.data.dof.focus_distance=9.8; cam.data.dof.aperture_fstop=3.5
cam.data.dof.aperture_blades=9
world=sc.world; world.use_nodes=True
bg=world.node_tree.nodes.get('Background')
bg.inputs[0].default_value=(.19,.385,.68,1); bg.inputs[1].default_value=.78
sun=next(o for o in sc.objects if o.type=='LIGHT')
sun.rotation_euler=(1.03,-.57,.82); sun.data.color=(.68,.78,1); sun.data.energy=1.35; sun.data.angle=.22
def luz(name,p,energy,color,r):
    data=bpy.data.lights.new(name,'POINT')
    data.energy=energy; data.color=color; data.shadow_soft_size=r
    obj=bpy.data.objects.new(name,data); sc.collection.objects.link(obj); obj.location=p
for side in [-1,1]:
    for k in range(-15,16,2):
        luz('Luz de papel',(side*4.29,k,1.41),R(42,72),(1,.39,.11),.26)
        if k%4==1: luz('Rebote de jardín',(side*5.09,k,1.72),64,(1,.46,.18),.33)
    for k in [-3,4,11]:
        luz('Votiva',(side*3.89,k-.36,4.47),92,(1,.38,.095),.35)
    luz('Pabellón',(side*2,19.65,2.4),225,(1,.38,.11),.7)
# La luz rasante separa el relieve del granulado de la piedra.
def acabado(mat,col,escala,relieve,asp,metal=0):
    mat.use_nodes=True; nt=mat.node_tree; link=nt.links.new; node=nt.nodes.new
    s=nt.nodes.get('Principled BSDF')
    tex=node('ShaderNodeTexCoord')
    xyz=node('ShaderNodeVectorMath'); xyz.operation='MULTIPLY'; xyz.inputs[1].default_value=escala
    link(tex.outputs['Object'] if mat.name!='Basalto' else nt.nodes.new('ShaderNodeNewGeometry').outputs['Position'],xyz.inputs[0])
    def ruido(scale,detail):
        q=node('ShaderNodeTexNoise')
        q.inputs['Scale'].default_value=scale; q.inputs['Detail'].default_value=detail
        q.inputs['Roughness'].default_value=.62; link(xyz.outputs[0],q.inputs[0])
        return q.outputs[0]
    def grad(src,a,b,f=.28,g=.72):
        r=node('ShaderNodeValToRGB')
        for el,val,co in zip(r.color_ramp.elements,[f,g],[a,b]):
            el.position=val; el.color=(*co,1)
        link(src,r.inputs[0]); return r.outputs[0]
    vena=ruido(3.8,8); grano=ruido(99,4)
    link(grad(vena,[k*.38 for k in col],[k*1.52 for k in col]),s.inputs['Base Color'])
    s.inputs['Metallic'].default_value=metal
    r=grad(grano,[asp*.62]*3,[asp*1.16]*3)
    if mat.name=='Basalto':
        agua=ruido(.79,6)
        r=grad(agua,[.037]*3,[.51]*3,.43,.57)
        link(grad(agua,[.89]*3,[.06]*3,.42,.55),s.inputs['Coat Weight'])
        s.inputs['Coat Roughness'].default_value=.06
        s.inputs['Coat IOR'].default_value=1.333
    link(r,s.inputs['Roughness'])
    b=node('ShaderNodeBump'); b.inputs['Strength'].default_value=.33
    b.inputs['Distance'].default_value=relieve
    link(grano,b.inputs['Height'])
    c=node('ShaderNodeBump'); c.inputs['Strength'].default_value=.34
    c.inputs['Distance'].default_value=relieve*4
    link(vena,c.inputs['Height']); link(b.outputs[0],c.inputs['Normal']); link(c.outputs[0],s.inputs['Normal'])
    for i,nn in enumerate(nt.nodes):
        if nn!=s and nn.type!='OUTPUT_MATERIAL': nn.location=(-1250+220*(i%5),650-380*(i//5))
piedra=bpy.data.materials.new('Basalto')
acabado(piedra,(.074,.08,.091),(1,1,1),.0025,.23)
for name,es,rel,asp in [('Cedro',(5,5,.65),.032,.68),('Laca',(6,6,.37),.002,.32),('Oro',(2,2,2),.001,.33),('Roca',(1,1,1),.016,.71),('Musgo',(3,3,3),.02,.91),('Teja',(1,1,2),.006,.39),('Tinta',(3,3,.5),.004,.3)]:
    mt=materials[name]; acabado(mt,mt.diffuse_color[:3],es,rel,asp,.81 if name=='Oro' else .04)
for k in ['Nieve','Carmín','Flor','Azalea']:
    mt=materials[k]; s=mt.node_tree.nodes.get('Principled BSDF')
    s.inputs['Subsurface Weight'].default_value=.14
    s.inputs['Subsurface Scale'].default_value=.006
s=materials['Seda'].node_tree.nodes.get('Principled BSDF')
s.inputs['Emission Color'].default_value=(1,.36,.069,1)
s.inputs['Emission Strength'].default_value=2.2
for obj in refs.objects:
    key=obj.name.split('.')[0]
    if key=='Losa':
        obj.data.materials[0]=piedra
        # Un bisel redondeado en unidades locales antes de la escala no uniforme.
        mod=obj.modifiers.new('Junta tallada','BEVEL'); mod.width=.011; mod.segments=3
        mod.harden_normals=True
    if key in ['Aro','Dintel','Viga','Pilar','Poste','Baranda','Zócalo']:
        mod=obj.modifiers.new('Canto','BEVEL'); mod.width=.013; mod.segments=3
        mod.harden_normals=True
    if key=='Aro': obj.data.materials[0]=materials['Oro']
    if key in ('Poste','Baranda'): obj.data.materials[0]=materials['Cedro']
    if key=='Farol': obj.visible_shadow=False
# Neblina sobre el sendero.
bpy.ops.mesh.primitive_cube_add(size=2,location=(0,5,9))
aire=bpy.context.object; aire.name='Bruma · solo Cycles'; aire.scale=(52,59,18); aire.display_type='WIRE'
vol=bpy.data.materials.new('Aire húmedo'); vol.use_nodes=True
nt=vol.node_tree; nt.nodes.clear()
v=nt.nodes.new('ShaderNodeVolumeScatter'); v.inputs['Density'].default_value=.019
v.inputs['Color'].default_value=(.77,.86,1,1); v.inputs['Anisotropy'].default_value=.32
nt.links.new(v.outputs[0],nt.nodes.new('ShaderNodeOutputMaterial').inputs['Volume'])
aire.data.materials.append(vol)
sc.use_nodes=True
nt=sc.node_tree; nt.nodes.clear()
rl=nt.nodes.new('CompositorNodeRLayers')
gl=nt.nodes.new('CompositorNodeGlare'); gl.glare_type='FOG_GLOW'; gl.quality='HIGH'
if 'Threshold' in gl.inputs: gl.inputs['Threshold'].default_value=1.6
if 'Strength' in gl.inputs: gl.inputs['Strength'].default_value=.32
nt.links.new(rl.outputs[0],gl.inputs[0]); nt.links.new(gl.outputs[0],nt.nodes.new('CompositorNodeComposite').inputs[0])
bpy.ops.object.select_all(action='DESELECT')
bpy.context.view_layer.objects.active=cam
for area in bpy.context.screen.areas:
    if area.type=='VIEW_3D':
        area.spaces.active.region_3d.view_perspective='CAMERA'
        area.spaces.active.overlay.show_overlays=False
        area.spaces.active.shading.color_type='MATERIAL'
