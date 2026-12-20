"""Blender 4.5 en segundo plano. Genera un proyecto independiente en un directorio nuevo."""
import bpy, bmesh, json, random, sys, copy
from pathlib import Path
from math import sin, cos, pi, tau
from mathutils import Vector
src, out = map(Path, sys.argv[sys.argv.index('--')+1:])
out.mkdir(parents=True,exist_ok=False)
(out/'modelos').mkdir()
(out/'escenas').mkdir()
bpy.ops.wm.read_factory_settings(use_empty=True)
random.seed(76)
R=random.uniform
pick=random.choice
def read(p): return json.loads(p.read_text(encoding="utf8"))
def save(p,d): p.write_text(json.dumps(d,ensure_ascii=False,indent=2),encoding="utf8")
project=read(src/'proyecto.falcon')
scene=read(src/project['escena_principal'])
project.update(nombre="Santuario de las mil flores",escena_principal="escenas/santuario.fscn")
project['editor'].update(abiertas=[project['escena_principal']],blender="Santuario.blend")
project['exportacion']['nombre_ejecutable']=project['nombre']
scene['raiz']['nombre']='Santuario de las mil flores'
nodes=scene['raiz']['hijos']
template=copy.deepcopy(nodes[257])
nodes[:]=[n for n in nodes if n['nombre'] not in ['Ciprés','Cumbre','Alero','Cubierta','Placa','Tapa','Banda','Pie']]
nodes[0]['props'].update(cielo='#263C56',horizonte='#91A5B6',ambiente=.19,densidad=.028,niebla=True)
nodes[1]['props'].update(color='#D5E6FF',intensidad=1.2,rotacion=[-30,145,0])
nodes[:]=[n for n in nodes if n['nombre']!='Luna']
for n in nodes:
    p=n['props']
    if n['nombre']=='Farol': p.update(color='#B87939',emision='#FFAA57',intensidad_emision=1.12)
    if n['nombre']=='Llama': p.update(color='#FFAF63',intensidad=6.7)
    if n['nombre']=='Pilar': p.update(color='#842D16',rugosidad=.42)
    if n['nombre']=='Viajero': p['posicion']=[-.68,.05,12.6]
materials={}
for name,hexcol,metal,glow in [
 ('Laca','A0361E',.05,0),('Tinta','242323',.22,0),('Teja','465054',.16,0),
 ('Oro','AC7B3D',.65,0),('Seda','FFAE62',0,1.1),('Cedro','382F28',0,0),
 ('Carmín','954D58',0,0),('Azalea','CF8891',0,0),('Flor','E7B8B8',0,0),
 ('Nieve','F9E1D8',0,0),('Jade','566333',0,0),('Musgo','374428',0,0),
 ('Roca','474843',0,0),('Cima','313D42',0,0),('Papel','E0D9C6',0,0),
 ('Pino','1C3029',0,0),('Acicula','354437',0,0),('Hoja','635E30',0,0)]:
    mat=bpy.data.materials.new(name); mat.use_nodes=True
    shader=mat.node_tree.nodes.get('Principled BSDF')
    rgb=tuple((x/255)**2.2 for x in bytes.fromhex(hexcol))
    mat.diffuse_color=(*rgb,1)
    for k,v in [('Base Color',(*rgb,1)),('Roughness',.36 if metal else .76),('Metallic',metal),('Emission Color',(*rgb,1)),('Emission Strength',glow)]:
        shader.inputs[k].default_value=v
    materials[name]=mat
V=[]; F=[]; M=[]; library={}
def face(ids,m): F.append(ids); M.append(m)
def loft(rings,m):
    i=len(V); n=len(rings[0])
    for ring in rings: V.extend(ring)
    face(list(range(i,i+n))[::-1],m)
    for a in range(len(rings)-1):
        for j in range(n):
            x=i+j; y=i+(j+1)%n
            face((x,y,y+n,x+n),m)
        i+=n
    face(list(range(i,i+n)),m)
def box(x,y,z,w,d,h,m):
    loft([[(x+a*w/2,y+b*d/2,z+t*h/2) for a,b in [(-1,-1),(1,-1),(1,1),(-1,1)]] for t in [-1,1]],m)
def rod(a,b,r,s,m,n=7):
    a,b=Vector(a),Vector(b); axis=(b-a).normalized()
    u=axis.orthogonal().normalized(); v=axis.cross(u)
    rings=1
    if max(r,s)>.2: n=max(32,n)
    elif max(r,s)>.08: n=max(20,n)
    elif max(r,s)>.02: n=max(10,n)
    wood=m=='Cedro' and max(r,s)>.06 and (a-b).length>.48
    if wood: rings=6
    perfil=[]
    for j in range(rings+1):
        f=j/rings; p=a.lerp(b,f); size=r*(1-f)+s*f
        if wood: p+=sin(pi*f)*size*(u*.32+v*.54)
        ring=[]
        for t in range(n):
            angle=t*tau/n
            irregular=1+.046*sin(5*angle+f)+.024*sin(9*angle+2*f) if wood else 1
            ring.append(p+size*irregular*(cos(angle)*u+sin(angle)*v))
        perfil.append(ring)
    loft(perfil,m)
def disk(x,y,z,r,s,h,m,n=12): rod((x,y,z),(x,y,z+h),r,s,m,n)
def stone(x,y,z,r,d,h,m,n=7):
    offset=R(0,6)
    loft([[(x+r*k*R(.78,1.22)*cos(offset+i*tau/n),y+d*k*R(.8,1.2)*sin(offset+i*tau/n),z+h*(l+R(-.12,.12))) for i in range(n)] for l,k in [(-.7,.45),(0,1),(.72,.53)]],m)
def finish(key):
    mesh=bpy.data.meshes.new(key); mesh.from_pydata(V,[],F)
    names=list(dict.fromkeys(M))
    for name in names: mesh.materials.append(materials[name])
    for p,m in zip(mesh.polygons,M): p.material_index=names.index(m)
    mesh.update()
    # Normales continuas en los perfiles. Las uniones a más de 38 grados quedan marcadas.
    bm=bmesh.new()
    bm.from_mesh(mesh)
    for edge in bm.edges:
        edge.smooth=edge.is_manifold and edge.calc_face_angle(0)<.665
    for poly in bm.faces: poly.smooth=True
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()
    if key.startswith(('Sakura','Cedral','Jardin','Petalos')):
        library[key]=mesh
        V.clear(); F.clear(); M.clear()
        return
    uv=mesh.uv_layers.new(name='UVMap')
    for poly in mesh.polygons:
        axis=max(range(3),key=lambda j:abs(poly.normal[j]))
        for loop in poly.loop_indices:
            x,y,z=mesh.vertices[mesh.loops[loop].vertex_index].co
            uv.data[loop].uv=((y,z),(x,z),(x,y))[axis]
    library[key]=mesh
    V.clear(); F.clear(); M.clear()
def place(key,x,y,z=0,s=1,angle=0):
    ob=bpy.data.objects.new(key,library[key]); bpy.context.collection.objects.link(ob)
    ob.location=(x,y,z); ob.scale=(s,s,s); ob.rotation_euler.z=angle*pi/180
    ob['falcon_glb']='modelos/'+key+'.glb'
    node=copy.deepcopy(template); node.update(id='bloom_'+str(len(nodes)),nombre=key)
    ob['falcon_id']=node['id']
    node['props'].update(posicion=[x,z,-y],rotacion=[0,angle,0],escala=[s]*3,malla=ob['falcon_glb'],colision='ninguna')
    nodes.append(node)
def roof(w,d,z,rise):
    # Tejas de perfil curvo y borde de latón.
    for sign in (-1,1):
        def pos(i,t):
            f=i/32
            return (w*f*(1-.28*t),sign*d*(1-t),z+rise*t+.12*w*f**4*(1-t))
        for i in range(-32,32):
            p,q,a,b=pos(i,0),pos(i+1,0),pos(i,1),pos(i+1,1)
            ring=[p,q,b,a] if sign<0 else [q,p,a,b]
            loft([[(x,y,h+k) for x,y,h in ring] for k in (-.11,0)],'Tinta')
            rod(p,a,.046,.032,'Teja',6); rod(p,q,.048,.048,'Oro',6)
        for side in (-32,32): rod(pos(side,0),pos(side,1),.065,.065,'Oro')
    box(0,0,z+rise,w*1.52,.17,.16,'Teja')
roof(5.35,.86,5.48,.63)
for side in [-1,1]:
    x=side*3
    for z in [.89,1,3.98,4.52,5.05]: disk(x,0,z,.268,.268,.044,'Oro',16)
    for i in range(4): box(x,0,4.62+i*.14,.83+i*.31,.63,.115,'Laca' if i%2 else 'Tinta')
    for j in range(5): box(x+(j-2)*.34,0,5.39,.16,1.26,.15,'Oro')
    for j in range(2):
        a=side*(3.74+j*.62)
        rod((a,0,5.65),(a,0,4.55),.018,.018,'Oro')
        disk(a,0,4.28,.19,.19,.48,'Seda')
        for h in [4.24,4.77]: disk(a,0,h,.195,.195,.06,'Tinta')
        for k in range(7): disk(a,0,4.29+.07*k,.196,.196,.012,'Laca')
        disk(a,0,3.95,.055,.022,.29,'Laca')
for i in range(-30,30):
    def cord(i): return (i*.1,-.28,3.67+.46*(i/30)**2)
    rod(cord(i),cord(i+1),.052,.052,'Oro' if i%2 else 'Cedro')
    if i%5==0:
        x,y,z=cord(i)
        for k in range(3): box(x+.065*(k%2),y,z-.11-k*.108,.105,.024,.15,'Papel')
box(0,-.35,4.79,.67,.13,.9,'Oro'); box(0,-.43,4.79,.56,.05,.79,'Tinta')
for i in range(8):
    a=tau*i/8
    rod((0,-.47,4.79),(.21*cos(a),-.47,4.79+.21*sin(a)),.028,.055,'Oro')
finish('Torii')
for y in [-3,4,11]: place('Torii',0,y)
for h,r,s,d,m in [(1.02,.37,.31,.09,'Tinta'),(1.1,.31,.31,.035,'Oro'),(1.7,.28,.41,.09,'Tinta'),(1.79,.43,.09,.22,'Teja'),(2,.085,.035,.15,'Oro')]:
    disk(0,0,h,r,s,d,m,8)
for i in [-1,1]:
    for j in [-1,1]: box(.193*i,.193*j,1.41,.039,.039,.6,'Tinta')
for z in [1.2,1.26,1.59,1.65]: box(0,0,z,.423,.423,.022,'Cedro')
for side in [-.197,.197]:
    for k in range(-2,3):
        box(side,k*.06,1.43,.012,.009,.34,'Cedro')
        box(k*.06,side,1.43,.009,.012,.34,'Cedro')
finish('Yukimi')
for sign in [-1,1]:
    for y in range(-15,16,2): place('Yukimi',sign*4.65,y)
exec((Path(__file__).parent/'bosque.py').read_text(encoding='utf8'))
for side in (-1,1):
    for i,y in enumerate([-13,-7,0,7,14,21]):
        place('Sakura'+str(i%2),side*R(6.7,7.6),y,0,R(.91,1.25),R(-175,175))
for i in range(5):
    w=3.45-.39*i; h=i*2.4
    box(0,0,h+1,w*1.25,w*1.25,2.25,'Laca')
    for side in [-1,1]:
        for j in range(-4,5):
            box(j*w*.121,side*w*.63,h+1.15,.082*w,.09,1,'Seda')
            box(side*w*.63,j*w*.121,h+1.15,.09,.082*w,1,'Seda')
    roof(w,w*.85,h+1.88,.8)
disk(0,0,12.2,.17,.03,3,'Oro')
for i in range(8): disk(0,0,12.7+.24*i,.44-.04*i,.24-.02*i,.11,'Oro')
finish('Pagoda')
for side in [-1,1]: place('Pagoda',side*10,24,0,1.3,side*26)
for i in range(54):
    x=R(-2.2,2.2); y=R(-2.7,2.7)
    stone(x,y,.04,R(.19,.62),.44,R(.15,.55),pick(['Musgo','Roca']))
    for k in range(6):
        a=k*tau/6
        rod((x,y,.1),(x+.33*cos(a),y+.33*sin(a),R(.25,.65)),.062,.003,'Jade',4)
finish('Jardin')
for side in [-1,1]:
    for y in range(-15,16,6): place('Jardin',side*7.32,y)
for i in range(460):
    x=pick([-1,1])*R(.2,4.5); y=R(-3,3); z=.004 if i<423 else R(.08,5)
    a=R(0,tau); u=Vector((cos(a),sin(a),0))*R(.008,.028); v=Vector((-sin(a),cos(a),R(-.2,.2)))*.009
    p=Vector((x,y,z)); k=len(V); V.extend([p+u,p+v,p-u,p-v,p+Vector((0,0,.003))])
    m=pick(['Azalea','Nieve','Flor'])
    for j in range(4): face((k+j,k+(j+1)%4,k+4),m)
finish('Petalos')
for y in range(-15,16,6): place('Petalos',0,y)
for i in range(22): stone(R(-36,36),R(-5,5),0,7,6,R(6,16),pick(['Cima','Roca']),9)
finish('Sierra'); place('Sierra',0,41)
exec((Path(__file__).parent/'materiales.py').read_text(encoding='utf8'),{'out':out,'nodes':nodes})
save(out/'proyecto.falcon',project); save(out/project['escena_principal'],scene)
exec((Path(__file__).parent/'exportar.py').read_text(encoding='utf8'),{'root':out})
# Referencias de las primitivas que siguen siendo editables en Falcon.
refs=bpy.data.collections.new('Falcon · referencias'); bpy.context.scene.collection.children.link(refs)
for n in nodes:
    p=n['props']
    if n['tipo']!='Malla3D' or p['malla'].endswith('.glb'): continue
    bm=bmesh.new()
    if p['malla']=='cilindro':
        bmesh.ops.create_cone(bm,cap_ends=True,segments=96,radius1=.5,radius2=.5,depth=1)
        for f in bm.faces: f.smooth=len(f.verts)==4
    elif p['malla']=='esfera':
        bmesh.ops.create_uvsphere(bm,u_segments=96,v_segments=48,radius=.5)
        for f in bm.faces: f.smooth=True
    else: bmesh.ops.create_cube(bm,size=1)
    mesh=bpy.data.meshes.new(n['nombre']); bm.to_mesh(mesh); bm.free()
    o=bpy.data.objects.new(n['nombre'],mesh); refs.objects.link(o)
    o['falcon_id']=n['id']
    x,h,z=p['posicion']; o.location=(x,-z,h); x,h,z=p['escala']; o.scale=(x,z,h)
    mesh.materials.append(materials[{'Farol':'Seda','Luna':'Papel','Pilar':'Laca','Viga':'Laca','Dintel':'Laca','Losa':'Teja'}.get(n['nombre'],'Tinta')])
bpy.ops.object.camera_add(location=(0,-12,1.7),rotation=(pi/2+.11,0,0))
cam=bpy.context.object; cam.data.lens=23; bpy.context.scene.camera=cam
bpy.ops.object.light_add(type='SUN',rotation=(.5,-.5,-.5)); bpy.context.object.data.energy=3
bpy.context.scene.world=bpy.data.worlds.new('Crepúsculo'); bpy.context.scene.world.color=(.16,.11,.21)
exec((Path(__file__).parent/'fotografia.py').read_text(encoding='utf8'))
bpy.ops.wm.save_as_mainfile(filepath=str(out/'Santuario.blend'))
