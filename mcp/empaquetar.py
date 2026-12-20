"""Empaquetado reproducible con la biblioteca estándar. Nunca incluye proyectos ni claves."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import hashlib,shutil,json
from urllib.request import urlopen
import sys
base=Path(__file__).resolve().parent
repo=base.parents[1]
tools=repo/'rau/target/falcon-mcp'
out=repo/'Falcon-1.8-Alpha'
dest=out/'Falcon-MCP'
bundle=dest/'Falcon-Engine.mcpb'
cli=tools/'tunnel-client.zip'
digest='9a6916c05318ec1eca4caeb2b1706e6f888560476633784aa93b887519bc5e36'
if not cli.exists() and '--descargar' in sys.argv:
    data=urlopen('https://github.com/openai/tunnel-client/releases/download/v0.0.23/tunnel-client-v0.0.23-windows-amd64.zip',timeout=50).read()
    if hashlib.sha256(data).hexdigest()!=digest:raise ValueError('Revisa el paquete oficial de OpenAI')
    cli.write_bytes(data)
if not cli.is_file() or hashlib.sha256(cli.read_bytes()).hexdigest()!=digest:
    raise ValueError('Falta el cliente oficial o su huella no coincide. Consulta README.md')
dest.mkdir(parents=True,exist_ok=True)
files=['README.md','Conectar-ChatGPT.cmd','Configurar-Claude.cmd','Comprobar.cmd']
for f in files:shutil.copyfile(base/f,dest/f)
shutil.copyfile(base/'bin/FalconMCP.exe',dest/'FalconMCP.exe')
with ZipFile(bundle,'w',compression=ZIP_DEFLATED) as z:
    z.write(base/'manifest.json','manifest.json')
    z.write(dest/'FalconMCP.exe','server/FalconMCP.exe')
files.extend([bundle.name,'FalconMCP.exe'])
with ZipFile(cli) as z:
    for item in z.namelist():
        if item=='cloudflared.exe' or item=='cloudflared-manifest.json':continue
        if Path(item).name!=item:raise ValueError('Nombre inesperado')
        z.extract(item,dest/'OpenAI')
        files.append('OpenAI/'+item)
def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()
(dest/'SHA256SUMS.txt').write_text(''.join(f'{sha(dest/f)}  {f}\n' for f in files),encoding='ascii')
files.append('SHA256SUMS.txt')
package=out/'Falcon-MCP-Windows-x64.zip'
with ZipFile(package,'w',compression=ZIP_DEFLATED) as z:
    for f in files:z.write(dest/f,'Falcon-MCP/'+f)
for path in [package,bundle]:
    with ZipFile(path) as z:
        if z.testzip() is not None:raise ValueError(path)
    print(path.name,path.stat().st_size,sha(path))

# Solo se instalan los archivos enumerados. El historial y los proyectos quedan fuera.
if '--editor' in sys.argv:
    target=Path(sys.argv[sys.argv.index('--editor')+1]).resolve()
    if not (target/'FalconEditor.exe').is_file():raise ValueError('Destino sin editor de Falcon')
    for f in files:
        destfile=target/'MCP'/f
        destfile.parent.mkdir(exist_ok=True,parents=True)
        if destfile.is_symlink():raise ValueError(destfile)
        shutil.copyfile(dest/f,destfile)
        if sha(destfile)!=sha(dest/f):raise ValueError(destfile)
    print('MCP integrado en',target)
