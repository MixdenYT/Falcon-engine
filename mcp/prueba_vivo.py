"""Pruebas con un editor real por proyecto y dos clientes MCP stdio.
Solo se escriben copias temporales. No usan credenciales ni servicios externos.
"""
import asyncio, json, os, shutil, tempfile, time, ctypes as ct, subprocess as sp
from pathlib import Path
from ctypes import wintypes as wt
from contextlib import asynccontextmanager
import anyio
from mcp import ClientSession,StdioServerParameters
from mcp.client.stdio import stdio_client

base=Path(__file__).resolve().parent
repo=base.parents[1]
dist=repo/'Falcon-1.8-Alpha/Falcon-QHD'
editor=Path(os.environ.get('FALCON_EDITOR',dist/'FalconEditor.exe')).resolve()
server=Path(os.environ.get('FALCON_MCP',dist/'MCP/FalconMCP.exe')).resolve()
u=ct.windll.user32
u.SetProcessDPIAware()

def find_window(proc):
    hwnd=0
    while True:
        hwnd=u.FindWindowExW(0,hwnd,'FalconRau18',None)
        if not hwnd:raise RuntimeError('No se encontró la ventana del editor')
        pid=wt.DWORD()
        u.GetWindowThreadProcessId(hwnd,ct.byref(pid))
        if pid.value==proc.pid:return hwnd

def edit_control(hwnd):
    h=u.GetDlgItem(hwnd,103)
    assert h
    return h

def click_apply(hwnd):
    rect=wt.RECT()
    u.GetClientRect(hwnd,ct.byref(rect))
    pt=((rect.bottom-67)<<16)+(rect.right-100)
    for m in (513,514):u.PostMessageW(hwnd,m,0,pt)

def launch(proj,perm):
    st=sp.STARTUPINFO()
    st.dwFlags |= sp.STARTF_USESHOWWINDOW
    st.wShowWindow=0
    return sp.Popen([str(editor),str(proj/'proyecto.falcon'),'--mcp='+perm],cwd=proj.parent,startupinfo=st)

def finish(proc):
    if proc.poll() is None:
        try:u.PostMessageW(find_window(proc),16,0,0)
        except RuntimeError:pass
        try:proc.wait(1.5)
        except sp.TimeoutExpired:
            proc.terminate()
            proc.wait(5)

@asynccontextmanager
async def sdk(proj,*flags):
    params=StdioServerParameters(command=str(server),args=['--proyecto='+str(proj),*flags])
    async with stdio_client(params) as (r,w), ClientSession(r,w) as c:
        await c.initialize()
        async def run(name,error=False,**args):
            res=await c.call_tool('falcon_'+name,args)
            if error:
                assert res.isError,(name,res)
                return res.content[0].text
            if res.isError:raise AssertionError((name,res.content[0].text))
            assert res.structuredContent==json.loads(res.content[0].text)
            return res.structuredContent
        yield c,run

async def ready(c,proc):
    for _ in range(125):
        assert proc.poll() is None,proc.returncode
        val=await c.call_tool('falcon_editor',{})
        if not val.isError:return val.structuredContent
        await asyncio.sleep(.1)
    raise RuntimeError(val.content)

async def test(proj,dim,vk=False):
    started=time.perf_counter()
    proc=launch(proj,'rau')
    try:
        async with sdk(proj,'--vivo','--editar','--scripts') as (c,a),sdk(proj,'--vivo','--editar') as (peer,b):
            first=await ready(c,proc)
            hwnd=find_window(proc)
            assert first['dimension']==dim and not first['sin_guardar']
            assert len((await c.list_tools()).tools)==19
            assert len((await peer.list_tools()).tools)==17
            assert (await a('proyecto'))['escena_activa']==first['escena']
            files=await a('archivos',buscar='.fscn')
            assert first['escena'] in files['archivos']
            assert 'repetidos' in await b('optimizar')
            # El visor se adapta al redimensionado de la ventana conectada.
            rect=wt.RECT()
            u.GetClientRect(hwnd,ct.byref(rect))
            width,height=rect.right,rect.bottom
            if u.IsZoomed(hwnd):
                u.ShowWindow(hwnd,9)
            assert u.MoveWindow(hwnd,8,8,1280,720,True)
            u.PostMessageW(hwnd,0,0,0)
            await asyncio.sleep(.12)
            u.GetClientRect(hwnd,ct.byref(rect))
            print('Área de cliente',rect.right,rect.bottom,flush=True)
            small=await a('editor')
            assert rect.right==1280 and rect.bottom==720
            assert small['visor'][0]>300 and 100<small['visor'][1]<720,small
            u.ShowWindow(hwnd,3)
            u.PostMessageW(hwnd,0,0,0)
            await asyncio.sleep(.12)
            first=await a('editor')
            print('Visor',dim,'en ventana 720p',small['visor'],'y al ampliar',first['visor'],flush=True)
            scene=proj/first['escena']
            original=scene.read_bytes()
            rev=first['revision']
            nodes=await b('nodos',limite=2)
            assert nodes['revision']==rev
            root_id=nodes['nodos'][0]['id']
            pos=[1,2,3] if dim=='3D' else [255,170]
            data=dict(padre=root_id,revision=rev,nombre='Estrella MCP',tipo='Malla3D' if dim=='3D' else 'Sprite',posicion=pos)
            preview=await a('crear_nodo',**data)
            assert not preview['aplicado'] and (await b('editor'))==dict(first,edicion_scripts=False)
            if vk:
                u.PostMessageW(hwnd,256,116,0)
                for _ in range(80):
                    await asyncio.sleep(.2)
                    view=await b('editor')
                    if view['cuadro_vulkan']>0:break
                assert view['vulkan'] and view['cuadro_vulkan']>0,view
                print('Vulkan activo',view['cuadro_vulkan'],flush=True)
            edit=await a('crear_nodo',**data,aplicar=True)
            key=edit['cambio']['id']
            assert edit['revision_propuesta']==preview['revision_propuesta']
            state=await b('editor')
            rev=state['revision']
            assert state['sin_guardar'] and state['deshacer']==1 and state['seleccion']==key and state['nodos']==first['nodos']+1
            assert rev==edit['revision_propuesta'] and scene.read_bytes()==original
            assert (await b('leer',ruta=first['escena'],limite=1))['revision']==rev
            await b('crear_nodo',True,**data,aplicar=True)
            assert (await b('nodo',id=key))['nodo']['props']['posicion']==pos
            assert (await a('validar'))['total_nodos']==state['nodos']
            if vk:
                for _ in range(80):
                    await asyncio.sleep(.2)
                    view=await b('editor')
                    if view['vulkan'] and view['cuadro_vulkan']>0:break
                assert view['vulkan'] and view['cuadro_vulkan']>0,view
                print('Vulkan tras modificar la escena',view['cuadro_vulkan'],flush=True)
                u.PostMessageW(hwnd,256,116,0)
                await asyncio.sleep(.8)
            await b('seleccionar',revision=rev,id=key,encuadrar=True,aplicar=True)
            assert (await a('editor'))['camara']['centro']==pos
            center=[4,5,6] if dim=='3D' else [100,90]
            await a('camara',revision=rev,centro=center,distancia=87,aplicar=True)
            assert (await b('editor'))['camara']['centro']==center
            await b('historial',revision=rev,accion='deshacer',aplicar=True)
            assert not (await a('editor'))['sin_guardar']
            await a('historial',revision=first['revision'],accion='rehacer',aplicar=True)
            assert (await b('editor'))['revision']==rev
            await b('seleccionar',revision=rev,id=key,aplicar=True)
            # Campo EDIT de la ventana real. El asistente debe respetar la edición pendiente.
            assert u.SendMessageW(edit_control(hwnd),12,0,ct.c_wchar_p('Edición local'))
            assert (await a('editor'))['inspector_pendiente']
            await a('editar_nodo',True,revision=rev,id=key,nombre='No aplicar',aplicar=True)
            click_apply(hwnd)
            await asyncio.sleep(.15)
            local=await b('nodo',id=key)
            assert local['nodo']['nombre']=='Edición local',local
            assert rev!=local['revision']
            await a('editar_nodo',True,revision=rev,id=key,color='#001122',aplicar=True)
            result=await b('editar_nodo',revision=local['revision'],id=key,color='#12AB34',visible=False,aplicar=True)
            rev=result['revision_propuesta']
            changed=(await a('nodo',id=key))['nodo']
            assert changed['nombre']=='Edición local' and changed['props']['color']=='#12AB34' and not changed['visible']
            assert scene.read_bytes()==original
            # Dos operaciones casi simultáneas con la misma revisión. Solo una puede ganar.
            async def race(client,color):
                return await client.call_tool('falcon_editar_nodo',dict(revision=rev,id=key,color=color,aplicar=True))
            pair=await asyncio.gather(race(c,'#778899'),race(peer,'#120056'))
            assert sum(bool(r.isError) for r in pair)==1
            rev=(await a('editor'))['revision']
            await a('crear_escena',ruta='escenas/alterna.fscn',tipo=dim,nombre='Segunda',aplicar=True)
            await a('abrir_escena',True,revision=rev,ruta='escenas/alterna.fscn',aplicar=True)
            await a('guardar_rau',ruta='scripts/vivo.rau',revision='nuevo',contenido='# Prueba\n',aplicar=True)
            x=await a('vincular_rau',ruta='scripts/vivo.rau',id=key,revision=rev,aplicar=True)
            x=await a('perfil',revision=x['revision_propuesta'],fps=90,limitar=True,aplicar=True)
            rev=x['revision_propuesta']
            assert scene.read_bytes()==original
            scene.write_bytes(original+b' ')
            await b('guardar_escena',True,revision=rev,aplicar=True)
            assert scene.read_bytes()==original+b' ' and (await a('editor'))['sin_guardar']
            scene.write_bytes(original)
            saved=await b('guardar_escena',revision=rev,aplicar=True)
            assert not saved['editor']['sin_guardar']
            assert key in scene.read_text(encoding='utf-8') and json.loads(scene.read_bytes())['opt_fps']==90
            assert any(q.read_bytes()==original for q in scene.parent.glob(scene.name+'.*.bak'))
            assert (await a('editor'))['deshacer']>=4
            x=await a('abrir_escena',revision=rev,ruta='escenas/alterna.fscn',aplicar=True)
            assert x['editor']['escena']=='escenas/alterna.fscn' and (await b('nodos'))['total']==1
            assert (await b('proyecto'))['escena_activa']=='escenas/alterna.fscn'
            await b('editar_nodo',True,id='raiz',revision=rev,nombre='Revisión antigua',aplicar=True)
            print(dim,'OK | dos clientes, inspector, historial, carrera, guardado y cambio de escena',round(time.perf_counter()-started,2),'s',flush=True)
            finish(proc)
            await b('editor',True)
            await a('crear_escena',True,ruta='escenas/sin_conexion.fscn',nombre='No',tipo=dim,aplicar=True)
            assert not (proj/'escenas/sin_conexion.fscn').exists()
    finally:finish(proc)

async def permissions(proj):
    proc=launch(proj,'lectura')
    try:
        async with sdk(proj,'--vivo','--editar','--scripts') as (c,a),sdk(proj,'--vivo') as (read,b):
            r=await ready(c,proc)
            assert not r['edicion'] and not r['edicion_scripts']
            assert len((await read.list_tools()).tools)==8
            await a('crear_escena',True,tipo='2D',ruta='escenas/no.fscn',nombre='No',aplicar=True)
            async with sdk(proj,'--editar') as (_,disk):
                await disk('crear_escena',True,tipo='2D',ruta='escenas/no.fscn',nombre='No',aplicar=True)
            assert not (proj/'escenas/no.fscn').exists()
            print('OK | permisos efectivos y bloqueo de escrituras paralelas por archivo')
    finally:finish(proc)

async def main():
    scratch=base/'local'
    scratch.mkdir(exist_ok=True)
    with anyio.fail_after(145), tempfile.TemporaryDirectory(dir=scratch) as work:
        for dim,t in [('2D','plataformas'),('3D','vacio3d')]:
            proj=Path(work)/('Proyecto ágil '+dim)
            shutil.copytree(dist/'Plantillas'/t,proj)
            (proj/'scripts').mkdir(exist_ok=True)
            await test(proj,dim,dim=='3D' and '--vulkan' in __import__('sys').argv)
            if dim=='2D':await permissions(proj)
if __name__=='__main__':asyncio.run(main())
