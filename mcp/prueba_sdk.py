"""Pruebas con el SDK oficial MCP. Los cambios se hacen solo en copias temporales."""
from pathlib import Path
import asyncio
import json
import os
import shutil
import subprocess
import sys
import tempfile

import anyio
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from mcp.shared.exceptions import McpError
from jsonschema import Draft202012Validator

base = Path(__file__).resolve().parent
exe = Path(sys.argv[1]).resolve() if len(sys.argv)>1 else base/'bin/FalconMCP.exe'
editor = base.parents[1]/'Falcon-1.8-Alpha/Falcon-QHD'
templates = editor/'Plantillas'
seen = set()

async def check(root, flags, expected, dim=None):
    cmd = StdioServerParameters(command=str(exe), args=['--proyecto='+str(root), *flags])
    async with stdio_client(cmd) as (r, w), ClientSession(r,w) as c:
        info = await c.initialize()
        assert info.serverInfo.name == 'falcon-engine'
        await c.send_ping()
        tools = (await c.list_tools()).tools
        assert len(tools)==expected, (root, len(tools), expected)
        for t in tools:
            Draft202012Validator.check_schema(t.inputSchema)
        async def call(name, error=False, **args):
            name = 'falcon_'+name
            result = await c.call_tool(name,args)
            assert bool(result.isError)==error, (name,result.content[0].text[:360])
            if not error:
                assert json.loads(result.content[0].text)==result.structuredContent
                seen.add(name)
                return result.structuredContent
        pj = await call('proyecto')
        assert pj['edicion']==(expected>7) and pj['edicion_scripts']==(expected==13)
        scene = await call('nodos',limite=2)
        assert scene['total']>=1 and scene['dimension']==pj['tipo']
        report = await call('validar')
        assert report['total_nodos']==scene['total']
        print(root.name,pj['tipo'],scene['total'],'nodos,',report['total_avisos'],'avisos,',expected,'herramientas',flush=True)
        if expected<13:
            try:
                await c.call_tool('falcon_guardar_rau' if expected==11 else 'falcon_crear_escena',{})
            except McpError as e:
                assert e.error.code==-32602
            else:
                raise AssertionError('No se bloqueo la herramienta')
        if not dim:
            if root.name=='Ejemplo':
                print('GLB:',(await call('archivos',buscar='.glb'))['total'])
                print('Luces:',(await call('optimizar'))['luces'])
            return
        assert len((await call('archivos',buscar='.fscn'))['archivos'])>0
        await call('optimizar')
        await call('nodos',True,limite=101)
        await call('nodos',True,extra=1)
        await call('nodo',True,id='inexistente')
        await call('nodos',True,escena='../../fuera.fscn')
        ruta='escenas/prueba.fscn'
        destino=root/ruta
        args=dict(ruta=ruta,nombre='Visión '+dim,tipo=dim)
        assert not (await call('crear_escena',**args))['guardado'] and not destino.exists()
        a=await call('crear_escena',**args,aplicar=True)
        await call('crear_escena',True,**args,aplicar=True)
        assert a['guardado'] and not a['copia_bak']
        s=await call('nodos',escena=ruta)
        assert s['revision']==a['revision_propuesta'] and s['total']==1
        antes=destino.read_bytes()
        tres=dim=='3D'
        pos=[2,4,0] if tres else [2,4]
        node=dict(escena=ruta,revision=s['revision'],padre='raiz',nombre='Halcón',tipo='Malla3D' if tres else 'Sprite',posicion=pos)
        await call('crear_nodo',True,**{**node,'tipo':'Sprite' if tres else 'Malla3D'})
        await call('crear_nodo',True,**{**node,'posicion':pos[:2] if tres else [1,2,3]})
        b=await call('crear_nodo',**node)
        assert not b['guardado'] and antes==destino.read_bytes()
        a=await call('crear_nodo',**node,aplicar=True)
        assert a['copia_bak'] and a['revision_propuesta']==b['revision_propuesta']
        assert any(z.read_bytes()==antes for z in destino.parent.glob('prueba.fscn.*.bak'))
        await call('crear_nodo',True,**node,aplicar=True)
        idn=a['cambio']['id']
        n=await call('nodo',escena=ruta,id=idn)
        assert n['nodo']['props']['posicion']==pos
        e=dict(escena=ruta,id=idn,revision=n['revision'],visible=False,nombre='Fénix',color='#AABBCC')
        await call('editar_nodo',True,**e,aplicar='true')
        await call('editar_nodo',True,**e,escala=[0]*len(pos))
        a=await call('editar_nodo',**e,aplicar=True,**({'malla':'esfera','rugosidad':0.5} if tres else {'ancho':32}))
        s=(await call('nodos',escena=ruta,buscar='nix'))
        assert s['total']==1 and not s['nodos'][0]['visible']
        a=await call('perfil',escena=ruta,revision=s['revision'],fps=60,texturas=512,limitar=True,aplicar=True)
        assert json.loads(destino.read_bytes())['opt_fps']==60
        script='scripts/prueba.rau'
        data=dict(ruta=script,revision='nuevo',contenido='# Fénix\n')
        out=root/script
        for bad in ['../fuera.rau','scripts/../fuera.rau','scripts/ejemplo.js.rau','scripts/prueba.cpp','scripts/CON.rau','D:/invalido.rau','scripts/archivo.rau:otro.rau','scripts/.privado.rau']:
            await call('guardar_rau',True,**{**data,'ruta':bad},aplicar=True)
            await call('leer',True,ruta=bad)
        await call('guardar_rau',**data)
        assert not out.exists()
        await call('guardar_rau',**data,aplicar=True)
        await call('guardar_rau',True,**data,aplicar=True)
        l=await call('leer',ruta=script,limite=1)
        assert l['lineas'][0]=='# Fénix'
        await call('guardar_rau',ruta=script,revision=l['revision'],contenido='# Fénix 2\n',aplicar=True)
        assert out.read_bytes()=='# Fénix 2\n'.encode()
        os.link(out,root/'scripts/enlace.rau')
        await call('leer',True,ruta=script)
        (root/'scripts/enlace.rau').unlink()
        await call('vincular_rau',escena=ruta,id=idn,ruta=script,revision=a['revision_propuesta'],aplicar=True)
        assert (await call('nodo',escena=ruta,id=idn))['nodo']['script']==script
        assert (await call('validar',escena=ruta))['total_avisos']==0
        assert (await call('optimizar',escena=ruta))['mallas' if tres else 'sprites']==1
        assert not (root/'fuera.rau').exists()

def rpc(root):
    meta={'io.modelcontextprotocol/protocolVersion':'2026-07-28','io.modelcontextprotocol/clientCapabilities':{}}
    def req(method,**params):
        return json.dumps(dict(jsonrpc='2.0',id='prueba',method=method,params=params))
    lines=['{x',req('no_existe'),'{"jsonrpc":"2.0","method":"notifications/initialized"}',
           req('server/discover',_meta=meta),req('tools/list',_meta=meta),
           req('tools/call',_meta=meta,name='falcon_proyecto'),
           req('tools/call',name='falcon_crear_escena',arguments=dict(nombre='🚀',ruta='escenas/unicode.fscn',tipo='2D')),
           req('ping'),req('tools/call',name='falcon_guardar_rau',arguments=dict(ruta='scripts/largo.rau',revision='nuevo',contenido='#'+'x'*47000))]
    out=subprocess.run([exe,'--proyecto='+str(root),'--editar','--scripts'],input=('\n'.join(lines)+'\n').encode(),capture_output=True,timeout=12,check=True)
    res=list(map(json.loads,out.stdout.splitlines()))
    assert len(res)==8 and res[0]['error']['code']==-32700 and res[1]['error']['code']==-32601
    assert res[2]['result']['resultType']=='complete' and len(res[3]['result']['tools'])==13
    assert res[4]['result']['structuredContent']['edicion']
    assert res[5]['result']['structuredContent']['cambio']['nombre']=='🚀'
    assert res[6]['result']=={} and not res[7]['result']['isError']
    assert not (root/'scripts/largo.rau').exists()
    print('JSON-RPC, descubrimiento, Unicode, mensaje largo y errores OK')

async def main():
    scratch=base/'local'
    scratch.mkdir(exist_ok=True)
    with anyio.fail_after(120), tempfile.TemporaryDirectory(dir=scratch) as work:
        for dim,template in [('2D','plataformas'),('3D','vacio3d')]:
            root=Path(work)/('Prueba área '+dim)
            shutil.copytree(templates/template,root)
            (root/'scripts').mkdir(exist_ok=True)
            await check(root,['--editar=true','--scripts=true'],13,dim)
            await check(root,['--editar','--scripts=false'],11)
            await check(root,['--editar=false','--scripts=true'],7)
            rpc(root)
        for root in sorted(templates.iterdir()):
            if (root/'proyecto.falcon').is_file():
                await check(root,[],7)
        await check(editor/'Ejemplo',[],7)
    assert len(seen)==13
    print('OK:',len(seen),'herramientas ejecutadas por el SDK MCP')
if __name__=='__main__':
    asyncio.run(main())
