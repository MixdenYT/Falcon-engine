// Conversión durante la compilación. El editor nativo lee las fuentes y el atlas desde disco.
const fs = require('node:fs')
const path = require('node:path')
const {inflateSync} = require('node:zlib')

// Reconstruye las tablas sfnt del WOFF original, sin alterar glifos ni métricas.
function fuente(woff) {
  const tablas = woff.readUInt16BE(12)
  const ttf = Buffer.alloc(woff.readUInt32BE(16))
  const potencia = Math.floor(Math.log2(tablas))
  woff.copy(ttf,0,4,8)
  ttf.writeUInt16BE(tablas,4)
  ttf.writeUInt16BE(16 << potencia,6)
  ttf.writeUInt16BE(potencia,8)
  ttf.writeUInt16BE(16*tablas-(16 << potencia),10)
  let pos = 12+16*tablas, sumaCabecera
  for (let i=0;i<tablas;i++) {
    const d = 44+20*i, destino = 12+16*i
    const origen = woff.readUInt32BE(d+4)
    const n = woff.readUInt32BE(d+8), m = woff.readUInt32BE(d+12)
    const datos = woff.subarray(origen,origen+n)
    const bloque = n<m ? inflateSync(datos) : datos
    if (bloque.length !== m) throw Error('Tabla WOFF incompleta')
    woff.copy(ttf,destino,d,d+4)
    woff.copy(ttf,destino+4,d+16,d+20)
    ttf.writeUInt32BE(pos,destino+8)
    ttf.writeUInt32BE(m,destino+12)
    bloque.copy(ttf,pos)
    if (woff.toString('ascii',d,d+4)==='head') sumaCabecera = pos+8
    pos += (m+3)&~3
  }
  if(pos!==ttf.length || !sumaCabecera)throw Error('Fuente incompleta')
  ttf.writeUInt32BE(0,sumaCabecera)
  let suma=0
  for(let i=0;i<ttf.length;i+=4) suma=(suma+ttf.readUInt32BE(i))>>>0
  ttf.writeUInt32BE((0xb1b0afba-suma)>>>0,sumaCabecera)
  return ttf
}

module.exports = async function recursos(root,salida,js) {
  fs.mkdirSync(salida,{recursive:true})
  for(const [familia,pesos] of [['manrope',[500,700,800]],['jetbrains-mono',[400,500,700]]]){
    const dir=path.join(root,'node_modules/@fontsource',familia)
    fs.copyFileSync(path.join(dir,'LICENSE'),path.join(salida,'LICENCIA-'+familia+'.txt'))
    for(const peso of pesos){
      const datos=fs.readFileSync(path.join(dir,'files',familia+'-latin-'+peso+'-normal.woff'))
      fs.writeFileSync(path.join(salida,familia+'-'+peso+'.ttf'),fuente(datos))
    }
  }
  const colores=['#a9b5ae','#e7ede9','#3ddc84','#050605','#f2b85c','#4fd1c5','#808c85','#b39dff']
  const {png,nombres}=await js(`(async()=>{
    const {NOMBRES_ICONOS,icono,logo}=await import('/src/ui/iconos.js')
    const nombres=[...NOMBRES_ICONOS,'falcon']
    const colores=${JSON.stringify(colores)}
    const c=document.createElement('canvas')
    c.width=nombres.length*24
    c.height=24*colores.length
    const ctx=c.getContext('2d')
    for(let i=0;i<nombres.length;i++){
      const imagen=new Image()
      const svg=nombres[i]==='falcon'?logo(24):icono(nombres[i],'',24)
      imagen.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg.replace(/ xmlns="[^"]+"/g,'').replace('<svg ','<svg xmlns="http://www.w3.org/2000/svg" '))
      await imagen.decode()
      for(let j=0;j<colores.length;j++){
        ctx.drawImage(imagen,i*24,j*24,24,24)
        if(nombres[i]!=='falcon'){
          ctx.globalCompositeOperation='source-in'
          ctx.save()
          ctx.beginPath();ctx.rect(i*24,j*24,24,24);ctx.clip()
          ctx.fillStyle=colores[j]
          ctx.fillRect(i*24,j*24,24,24)
          ctx.restore()
          ctx.globalCompositeOperation='source-over'
        }
      }
    }
    return {png:c.toDataURL(),nombres}
  })()`)
  const mapa=require('electron').nativeImage.createFromDataURL(png).toBitmap()
  if(mapa.length!==nombres.length*24*24*4*colores.length)throw Error('Tamaño de atlas incorrecto')
  fs.writeFileSync(path.join(salida,'iconos.bgra'),mapa)
  fs.writeFileSync(path.join(salida,'iconos.txt'),nombres.join('|'))
}
