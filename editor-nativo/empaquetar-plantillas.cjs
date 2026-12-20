// Herramienta de construcción. El ejecutable de Rau sólo lee los recursos resultantes.
const {app,protocol,BrowserWindow,net}=require('electron')
const fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url')
const root=path.resolve(__dirname,'..'), out=path.resolve(process.argv[2],'Plantillas')
protocol.registerSchemesAsPrivileged([{scheme:'falcon',privileges:{standard:true,secure:true,supportFetchAPI:true}}])
app.whenReady().then(async()=>{
 protocol.handle('falcon',req=>{
  const url=new URL(req.url)
  if(url.pathname==='/')return new Response('<!doctype html><script type="importmap">{"imports":{"three":"/node_modules/three/build/three.module.js","three/addons/":"/node_modules/three/examples/jsm/","three-mesh-bvh":"/node_modules/three-mesh-bvh/build/index.module.js"}}</script>',{headers:{'Content-Type':'text/html'}})
  const f=path.resolve(root,'.'+decodeURIComponent(url.pathname))
  if(!f.startsWith(root+path.sep))return new Response('',{status:403})
  return net.fetch(pathToFileURL(f).href)
 })
 const win=new BrowserWindow({show:false})
 const js=code=>win.webContents.executeJavaScript(code)
 await win.loadURL('falcon://app/')
 await require('./recursos-ui.cjs')(root,path.join(out,'..','Interfaz'),js)
 if(process.argv.includes('--interfaz')){app.quit();return}
 const src=fs.readFileSync(path.join(root,'src/gestor/gestor.js'),'utf8')
 const art=src.slice(src.indexOf('function ilustracion('),src.indexOf('\n}',src.indexOf('function ilustracion('))+2)+
 '\n'+src.slice(src.indexOf('const ILUSTRACION_PLANTILLA'),src.indexOf('\n};',src.indexOf('const ILUSTRACION_PLANTILLA'))+3)
 const data=await js(`(async()=>{
  ${art}
  const {crearProyecto,PLANTILLAS}=await import('/src/motor/plantillas.js')
  const {logo}=await import('/src/ui/iconos.js')
  window.generar=async id=>{
   const archivos={},dirs=[]
   window.falcon={fs:{existe:async()=>false,crearCarpeta:async p=>dirs.push(p),escribir:async(p,b)=>{archivos[p]=b}}}
   await crearProyecto('p','__NOMBRE_FALCON__',id)
   return {archivos,dirs}
  }
  window.bmp=async svg=>{
   const img=new Image()
   img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg.replace('<svg ','<svg xmlns="http://www.w3.org/2000/svg" '))
   await img.decode()
   const c=document.createElement('canvas');c.width=520;c.height=256
   const ctx=c.getContext('2d');ctx.fillStyle='#070807';ctx.fillRect(0,0,520,256)
   ctx.drawImage(img,0,0,520,256)
   return c.toDataURL()
  }
  return [...PLANTILLAS.map(p=>({...p,svg:ILUSTRACION_PLANTILLA[p.id]?.()||ilustracion(p.tipo)})),{id:'variante',svg:ilustracion('3D',1)},{id:'logo',svg:logo(128)}]
 })()`)
 fs.mkdirSync(out,{recursive:true})
 for(const {id,svg,nombre} of data){
  let png=await js('bmp('+JSON.stringify(svg.replace(/ xmlns="[^"]+"/g,''))+')')
  fs.writeFileSync(path.join(out,id+'.bmp'),require('electron').nativeImage.createFromDataURL(png).toBitmap())
  if(!nombre)continue
  if(fs.existsSync(path.join(out,id,'proyecto.falcon')) && process.argv.includes('--continuar'))continue
  const {archivos,dirs}=await js('generar('+JSON.stringify(id)+')')
  const dir=path.join(out,id)
  const file=p=>{const f=path.resolve(dir,p.slice(2));if(f!==dir&&!f.startsWith(dir+path.sep))throw Error(p);return f}
  for(const d of dirs)fs.mkdirSync(file(d),{recursive:true})
  for(const [p,b] of Object.entries(archivos)){
   fs.mkdirSync(path.dirname(file(p)),{recursive:true})
   fs.writeFileSync(file(p),b)
  }
  console.log(id,Object.keys(archivos).length)
 }
 app.quit()
}).catch(e=>{console.error(e);fs.writeFileSync(path.join(out,'error.log'),String(e.stack||e));app.exit(1)})
