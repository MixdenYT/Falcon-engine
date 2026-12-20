"""Prueba solo de bucle local. No usa cuentas ni credenciales de OpenAI."""
from pathlib import Path
import tempfile,threading,os,subprocess,time,json,signal
from prueba_vivo import launch,finish as close_editor,dist
import shutil
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
base=Path(__file__).resolve().parent
root=base.parents[1]
server=root/'Falcon-1.8-Alpha/Falcon-MCP'
(base/'local').mkdir(exist_ok=True)
from datetime import datetime, timezone
version='2025-11-25'
queue=[dict(id=1,jsonrpc='2.0',method='initialize',params=dict(protocolVersion=version,capabilities={},clientInfo=dict(name='local-test',version='1'))),
       dict(id=2,jsonrpc='2.0',method='tools/list',params={}),
       dict(id=3,jsonrpc='2.0',method='tools/call',params=dict(name='falcon_editor',arguments={})),
       dict(id=4,jsonrpc='2.0',method='tools/call',params=dict(name='falcon_crear_nodo',arguments=dict(nombre='Túnel local',tipo='Malla3D',aplicar=True))),
       dict(id=5,jsonrpc='2.0',method='tools/call',params=dict(name='falcon_editor',arguments={}))]
responses=[]
done=threading.Event()
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*a): pass
    def do_POST(self):
        data=self.rfile.read(int(self.headers.get('Content-Length',0)))
        try:
            if '/response' in self.path:
                o=json.loads(data)
                responses.append(o.get('resp_json'))
                print(o.get('request_id'),str(o.get('resp_json'))[:130])
                if len(responses)==len(queue):done.set()
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b'{}')
                return
            if '/poll' in self.path and len(queue)>len(responses) and Handler.sent==len(responses):
                msg=queue[len(responses)]
                if msg['id']==4:
                    state=responses[2].get('result',{}).get('structuredContent',{})
                    msg['params']['arguments'].update(padre=state.get('seleccion','?'),revision=state.get('revision','?'))
                Handler.sent+=1
                cmd=dict(request_id='test'+str(msg['id']),shard_token='local',command_type='jsonrpc',channel='main',created_at=datetime.now(timezone.utc).isoformat(),headers={},jsonrpc=msg)
                payload=json.dumps(dict(commands=[cmd])).encode()
                self.send_response(200)
                self.send_header('Content-Type','application/json')
                self.send_header('Content-Length',str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)
                return
            time.sleep(0.12)
            self.send_response(204)
            self.end_headers()
        except (ConnectionResetError,BrokenPipeError):
            return
    sent=0
    do_GET=do_POST

with tempfile.TemporaryDirectory(dir=base/'local') as path:
    local=ThreadingHTTPServer(('127.0.0.1',0),Handler)
    threading.Thread(target=local.serve_forever,daemon=True).start()
    env={k:os.environ[k] for k in ('SystemRoot','TEMP','TMP','PATH','WINDIR','COMSPEC') if k in os.environ}
    env.update(PATH=str(server)+';'+env['PATH'],CONTROL_PLANE_API_KEY='local-test',USERPROFILE=path,HOME=path,NO_PROXY='127.0.0.1')
    env.update(CONTROL_PLANE_BASE_URL='http://127.0.0.1:'+str(local.server_port),HTTPS_PROXY='http://127.0.0.1:9')
    project=Path(path)/'Prueba de conexión'
    shutil.copytree(dist/'Plantillas/vacio3d',project)
    scene=project/'escenas/principal.fscn'
    original=scene.read_bytes()
    proc=launch(project,'edicion')
    for _ in range(60):
        x=subprocess.run([server/'FalconMCP.exe','--proyecto='+str(project),'--vivo'],capture_output=True,input=b'{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"falcon_editor","arguments":{}}}\n',timeout=10)
        if b'structuredContent' in x.stdout:break
        time.sleep(.15)
    args=[str(server/'FalconMCP.exe'),'--chatgpt=tunnel_0123456789abcdef0123456789abcdef','--proyecto='+str(project),'--editar']
    p=subprocess.Popen(args,cwd=path,env=env,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,creationflags=subprocess.CREATE_NEW_PROCESS_GROUP)
    def finish():
        done.wait(5)
        if p.poll() is None:
            p.send_signal(signal.CTRL_BREAK_EVENT)
    threading.Thread(target=finish,daemon=True).start()
    try:
        out=p.communicate(timeout=12)[0]
    finally:
        local.shutdown()
        close_editor(proc)
    if len(responses)!=5 or not all('result' in (v or {}) for v in responses):
        print(out.decode(errors='replace')[-950:])
    assert len(responses)==5
    assert responses[0]['result']['serverInfo']['name']=='falcon-engine'
    assert len(responses[1]['result']['tools'])==17
    assert responses[2]['result']['structuredContent']['edicion'] is True
    assert responses[3]['result']['structuredContent']['aplicado']
    assert responses[4]['result']['structuredContent']['nodos']==responses[2]['result']['structuredContent']['nodos']+1
    assert responses[4]['result']['structuredContent']['sin_guardar']
    assert scene.read_bytes()==original
    print('OK · lanzador Rau → OpenAI tunnel-client → Falcon MCP, edición en vivo, 5 solicitudes y 5 respuestas por bucle local')
