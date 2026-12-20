from pathlib import Path
import tempfile,hashlib,subprocess as sp,sys,json,zipfile
base=Path(__file__).resolve().parent
(base/'local').mkdir(exist_ok=True)
repo=base.parents[1]
p=repo/'Falcon-1.8-Alpha/Falcon-MCP-Windows-x64.zip'
with tempfile.TemporaryDirectory(dir=base/'local') as tmp:
    with zipfile.ZipFile(p) as z:
        print(z.namelist())
        z.extractall(tmp)
    root=Path(tmp)/'Falcon-MCP'
    for l in (root/'SHA256SUMS.txt').read_text().splitlines():
        h,f=l.split('  ',1)
        assert h==hashlib.sha256((root/f).read_bytes()).hexdigest()
    with zipfile.ZipFile(root/'Falcon-Engine.mcpb') as z:
        z.extractall(root/'claude')
    manifest=json.loads((root/'claude/manifest.json').read_text(encoding='utf-8'))
    cfg=manifest['server']['mcp_config']
    command=cfg['command'].replace(chr(36)+'{__dirname}',str(root/'claude'))
    assert Path(command).read_bytes()==(root/'FalconMCP.exe').read_bytes()
    for editar,scripts,vivo,count in [('false','false','true',8),('true','false','true',17),('true','true','true',19),('true','true','false',13)]:
        args=[a.replace(chr(36)+'{user_config.proyecto}',str((repo/"Falcon-1.8-Alpha/Falcon-QHD/Ejemplo").resolve())).replace(chr(36)+'{user_config.editar}',editar).replace(chr(36)+'{user_config.scripts}',scripts).replace(chr(36)+'{user_config.vivo}',vivo) for a in cfg['args']]
        assert len(json.loads(sp.check_output([command,*args],input=b'{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n'))['result']['tools'])==count
    sp.run([sys.executable,'-X','utf8',str(base/'prueba_sdk.py'),command],check=True)
    print("SHA256, ZIP y MCPB verificados")
