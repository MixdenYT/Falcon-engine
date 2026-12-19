import { visor, instanciaEditor } from '../editor-rau.js';
// Panel inferior: Salida, Depurador, consola de Águila, Animación y Audio.
import { est, bus, documento, archivosDeTipo, registros } from '../estado.js';
import { abrirArchivo } from '../acciones.js';
import { icono } from '../../ui/iconos.js';
import { el, esc, $, $$, hora, pintarDeslizador } from '../../ui/componentes.js';
import { nucleoRau } from '../../motor/nucleo-rau.js';
import { crearInterprete, aTexto } from '../../aguila/index.js';

const multimedia = instanciaEditor('Multimedia');
let erroresJuego = 0;

const TITULOS = { salida: 'Salida', depurador: 'Depurador', rendimiento: 'Rendimiento', aguila: 'Consola', animacion: 'Animación', audio: 'Audio' };
let interpConsola = null;
const historialConsola = [];

export function crearInferior(contenedor, op = {}) {
  const pestanas = op.pestanas || ['salida', 'depurador', 'aguila', 'animacion', 'audio'];
  const extra = op.extra || {};
  let actual = op.inicial || pestanas[0];
  let plegado = !!op.plegado;
  const raiz = el(`<section class="panel inferior ${plegado ? 'plegado' : ''}">
    <div class="cab-panel"><div class="pestanas"></div><div class="derecha"></div></div>
    <div class="panel-cont"></div></section>`);
  contenedor.append(raiz);
  const cabP = raiz.querySelector('.pestanas'), der = raiz.querySelector('.derecha'), cont = raiz.querySelector('.panel-cont');
  let limpiezas = [];

  const pintarCabecera = () => {
    cabP.innerHTML = pestanas.map(p => {
      const t = extra[p]?.titulo ?? TITULOS[p];
      const n = extra[p]?.insignia ? extra[p].insignia() : 0;
      return `<button data-p="${p}" class="${p === actual && !plegado ? 'activo' : ''}">${esc(t)}${n ? `<span class="insignia">${n}</span>` : ''}</button>`;
    }).join('');
    $$('button', cabP).forEach(b => b.onclick = () => { actual = b.dataset.p; if (plegado) plegar(false); pintar(); });
  };

  const pintarDerecha = () => {
    der.innerHTML = '';
    if (extra[actual]?.derecha) extra[actual].derecha(der);
    if (plegado) {
      const n = registros.depurador.filter(r => r.tipo === 'error').length + registros.salida.filter(r => r.tipo === 'error').length;
      der.append(el(n ? `<span class="sin-errores" style="color:var(--error)">${n} error${n > 1 ? 'es' : ''}</span>` : '<span class="sin-errores">Sin errores</span>'));
    } else if (actual === 'salida' || actual === 'depurador') {
      const b = el('<button class="btn fantasma peq">Limpiar</button>');
      b.onclick = () => { registros[actual].length = 0; if (actual === 'depurador') erroresJuego = 0; pintar(); };
      der.append(b);
    }
    const pl = el(`<button class="btn-icono peq" data-ayuda="${plegado ? 'Mostrar' : 'Ocultar'}">${icono(plegado ? 'flechaArriba' : 'flechaAbajo', '', 16)}</button>`);
    pl.onclick = () => plegar(!plegado);
    der.append(pl);
  };

  function plegar(si) { plegado = si; raiz.classList.toggle('plegado', si); op.alPlegar && op.alPlegar(si); pintar(); }

  function pintar() {
    limpiezas.forEach(f => f()); limpiezas = [];
    pintarCabecera();
    pintarDerecha();
    cont.innerHTML = '';
    if (plegado) return;
    if (extra[actual]?.pintar) { const r = extra[actual].pintar(cont); if (typeof r === 'function') limpiezas.push(r); return; }
    if (actual === 'salida' || actual === 'depurador') pintarRegistro(cont, actual);
    else if (actual === 'rendimiento') limpiezas.push(pintarRendimiento(cont));
    else if (actual === 'aguila') pintarConsola(cont);
    else if (actual === 'animacion') limpiezas.push(op.visor3D ? animarRig(cont, op.visor3D) : pintarAnimacion(cont));
    else if (actual === 'audio') limpiezas.push(pintarAudio(cont));
  }

  function pintarRendimiento(c) {
    const panel = el(`<div class="rendimiento desplazable">
      <div class="rend-cab">
        <span class="rend-titulo">Diagnóstico del visor 3D</span>
        <span class="rend-meta"><b data-k="calidad">—</b><span data-k="estado">Esperando métricas…</span><span data-k="gi">GI —</span><span data-k="pixel">Escala —</span></span>
      </div>
      <div class="rend-control">
        <label>Objetivo <select class="campo" aria-label="Objetivo de fotogramas por segundo">
          <option value="30">30 FPS</option><option value="60" selected>60 FPS</option><option value="120">120 FPS</option>
        </select></label>
        <output data-k="margen">Esperando el primer segundo…</output>
        <button type="button" class="btn peq" disabled>Congelar métricas</button>
        <button type="button" class="btn peq" data-base disabled>Fijar referencia</button>
      </div>
      <div data-k="comparacion" class="rend-pie"></div>
      <div class="rend-grid">
        <div class="rend-metrica"><span>Ritmo del bucle</span><b data-k="fps">—</b></div>
        <div class="rend-metrica"><span>Llamadas de dibujo</span><b data-k="calls">—</b></div>
        <div class="rend-metrica"><span>Triángulos</span><b data-k="triangulos">—</b></div>
        <div class="rend-metrica"><span>Geometrías</span><b data-k="geometrias">—</b></div>
        <div class="rend-metrica"><span>Texturas</span><b data-k="texturas">—</b></div>
        <div class="rend-metrica"><span>Programas GPU</span><b data-k="programas">—</b></div>
        <div class="rend-metrica"><span>Captura CPU / sonda</span><b data-k="cpu">—</b></div>
        <div class="rend-metrica"><span>Captura GPU / sonda</span><b data-k="gpu">—</b></div>
        <div class="rend-metrica rend-ancha"><span>Pases (CPU · dibujos)</span><b data-k="pases">—</b></div>
      </div>
      <div class="rend-pie">El objetivo compara el ritmo del visor y no limita los FPS. Los contadores son del último cuadro de la muestra. El tiempo GPU solo aparece si el navegador admite temporización asíncrona.</div>
    </div>`);
    c.append(panel);
    const numero = (v) => Number.isFinite(v) ? v.toLocaleString('es-ES', { maximumFractionDigits: 1 }) : '—';
    const fijar = (k, v) => { const e = panel.querySelector(`[data-k="${k}"]`); if (e) e.textContent = v; };
    const objetivo = panel.querySelector('select'), boton = panel.querySelector('button');
    const margen = panel.querySelector('output');
    let ultimo, mostrado, congelado = false, visual;
    const fijarBase = panel.querySelector('[data-base]');
    let referencia;
    fijarBase.onclick = () => {
      referencia = referencia ? null : { ...mostrado };
      fijarBase.textContent = referencia ? 'Borrar referencia' : 'Fijar referencia';
      comparar();
    };
    function comparar() {
      fijar('comparacion', '');
      fijarBase.disabled = !referencia && !(mostrado?.fpsVisor > 0);
      const fps = mostrado?.fpsVisor;
      if (!(fps > 0) || !Number.isFinite(fps)) {
        margen.textContent = 'Esperando el primer segundo…';
        margen.removeAttribute('data-estado');
        return;
      }
      if (referencia) {
        const delta = v => (v > 0 ? '+' : '') + numero(v);
        fijar('comparacion', 'Frente a ' + numero(referencia.fpsVisor) + ' FPS · ' +
          delta(visor.diferencia_ms(fps, referencia.fpsVisor)) + ' ms/cuadro · ' +
          delta(mostrado.llamadasDibujo - referencia.llamadasDibujo) + ' dibujos · ' +
          delta(mostrado.triangulos - referencia.triangulos) + ' triángulos');
      }
      const meta = Number(objetivo.value);
      const ms = visual ? visual.margenMs(fps, meta) : 1000 / meta - 1000 / fps;
      margen.dataset.estado = ms < -0.05 ? 'lento' : 'bien';
      const estado = Math.abs(ms) < 0.05 ? 'En el objetivo' : (ms < 0 ? 'Exceso' : 'Margen') + ' de ' + numero(Math.abs(ms)) + ' ms';
      margen.textContent = numero(1000 / fps) + ' ms por cuadro · ' + estado;
    }
    nucleoRau().then(n => { visual = n.visual3d; comparar(); }).catch(() => { /* cálculo local */ });
    objetivo.onchange = comparar;
    boton.onclick = () => {
      congelado = !congelado;
      boton.textContent = congelado ? 'Reanudar métricas' : 'Congelar métricas';
      if (!congelado) actualizar(ultimo);
    };
    const actualizar = (d) => {
      if (!d) return;
      ultimo = d;
      if (congelado) return;
      mostrado = d;
      boton.disabled = false;
      comparar();
      fijar('calidad', d.calidad ? `Calidad ${d.calidad}` : 'Calidad —');
      fijar('estado', d.estado || 'Renderizador activo');
      fijar('gi', d.giDisponible ? 'GI disponible' : 'GI no disponible');
      fijar('pixel', `Escala ${numero(d.pixelRatio)}×`);
      fijar('fps', d.fpsVisor > 0 ? numero(d.fpsVisor) + ' FPS' : '—');
      fijar('calls', numero(d.llamadasDibujo));
      fijar('triangulos', numero(d.triangulos));
      fijar('geometrias', numero(d.geometrias));
      fijar('texturas', numero(d.texturas));
      fijar('programas', numero(d.programas));
      fijar('cpu', d.msSondaCPU == null ? '—' : `${numero(d.msSondaCPU)} ms`);
      fijar('gpu', d.msSondaGPU == null ? 'No disponible' : `${numero(d.msSondaGPU)} ms`);
      // Solo los pases que hicieron algo en el fotograma (los vacíos, como un reflejo que no tocaba, se omiten).
      const pases = (d.pases || []).filter(p => p.llamadasDibujo > 0 || p.cpuMs >= 0.05);
      const etiquetas = pases.map(p => el(`<span>${esc(p.nombre)} <i>${numero(p.cpuMs)} ms · ${numero(p.llamadasDibujo)}</i></span>`));
      panel.querySelector('[data-k="pases"]')?.replaceChildren(...(etiquetas.length ? etiquetas : [document.createTextNode('—')]));
    };
    const quitar = bus.on('grafico:diagnostico', actualizar);
    return () => quitar();
  }

  function pintarRegistro(c, canal) {
    const lista = el('<div class="registro desplazable"></div>');
    c.append(lista);
    const linea = (r) => {
      const d = el(`<div class="linea ${r.tipo} ${r.archivo ? 'enlace' : ''}"><span class="hora">${r.hora}</span><span class="txt">${esc(r.texto)}</span></div>`);
      if (r.archivo) d.onclick = () => irAError(r.archivo, r.linea);
      return d;
    };
    if (!registros[canal].length) lista.append(el(`<div class="linea"><span class="txt" style="color:var(--texto-3)">${canal === 'depurador' ? 'Pulsa Probar (F5) para ver aquí los mensajes del juego.' : 'Todo tranquilo por aquí.'}</span></div>`));
    for (const r of registros[canal]) lista.append(linea(r));
    lista.scrollTop = lista.scrollHeight;
    limpiezas.push(bus.on('registro', ({ canal: c2, r }) => {
      if (c2 !== canal) { pintarCabecera(); return; }
      if (lista.querySelector('.linea:only-child .txt[style]')) lista.innerHTML = '';
      const abajo = lista.scrollTop + lista.clientHeight >= lista.scrollHeight - 30;
      lista.append(linea(r));
      if (abajo) lista.scrollTop = lista.scrollHeight;
    }));
  }

  function pintarConsola(c) {
    const lista = el('<div class="registro desplazable"></div>');
    const entrada = el(`<div class="consola-entrada"><span class="prompt">›</span><input placeholder="Escribe una cuenta o una orden y pulsa Intro · por ejemplo  2 + 2  o  mostrar(&quot;hola&quot;)" aria-label="Consola: escribe una cuenta o una orden" spellcheck="false"></div>`);
    c.append(lista, entrada);
    const input = entrada.querySelector('input');
    const escribir = (t, tipo = '') => { lista.append(el(`<div class="linea ${tipo}"><span class="txt">${esc(t)}</span></div>`)); lista.scrollTop = lista.scrollHeight; };
    const lenguaje = el('<select class="campo" style="width:auto" aria-label="Lenguaje de consola"><option value="rau">Rau local</option><option value="aguila">Águila</option></select>');
    entrada.prepend(lenguaje);
    lenguaje.onchange = () => {
      const local = lenguaje.value === 'rau';
      input.placeholder = local ? '2 + 2  o  imprimir("hola")' : '2 + 2  o  mostrar("hola")';
      escribir(local ? 'Rau · Cada orden se ejecuta por separado, sin acceso al proyecto.' :
        est.juego.activo ? 'Águila · Conectado al nodo observado.' : 'Águila · Consola local.', 'ok');
    };
    lenguaje.onchange();
    let worker, limite;
    const terminar = () => {
      clearTimeout(limite);
      worker?.terminate();
      worker = null;
      input.disabled = lenguaje.disabled = false;
    };
    limpiezas.push(terminar);
    const resolver = ({ texto, error }) => {
      terminar();
      escribir(error || texto || 'Listo', error ? 'error' : 'ok');
      input.focus();
    };
    let idx = historialConsola.length;
    let espera = new Map();
    limpiezas.push(bus.on('juego:resultado', (m) => {
      if (!espera.has(m.id)) return;
      espera.delete(m.id);
      if (m.error) escribir(m.error, 'error'); else if (m.texto) escribir(m.texto, 'ok');
    }));
    input.onkeydown = (e) => {
      if (e.key === 'ArrowUp') { idx = Math.max(0, idx - 1); input.value = historialConsola[idx] || ''; e.preventDefault(); }
      if (e.key === 'ArrowDown') { idx = Math.min(historialConsola.length, idx + 1); input.value = historialConsola[idx] || ''; e.preventDefault(); }
      if (e.key !== 'Enter' || !input.value.trim()) return;
      const codigo = input.value;
      historialConsola.push(codigo); idx = historialConsola.length;
      input.value = '';
      escribir('› ' + codigo);
      if (lenguaje.value === 'rau') {
        try {
          worker = new Worker(new URL('../consola-rau.js', import.meta.url), { type: 'module' });
          input.disabled = lenguaje.disabled = true;
          worker.onmessage = e => resolver(e.data);
          worker.onerror = e => resolver({ error: e.message || 'No se pudo iniciar Rau.' });
          limite = setTimeout(() => resolver({ error: 'Tiempo de ejecución agotado (5 s).' }), 5000);
          worker.postMessage(codigo);
        } catch (e) { resolver({ error: e.message }); }
        return;
      }
      if (est.juego.activo) {
        const id = Math.random().toString(36).slice(2);
        espera.set(id, true);
        window.falcon.juego.enviar({ tipo: 'evaluar', codigo, id });
        return;
      }
      interpConsola ||= crearInterprete({ salida: (t) => escribir(t, 'juego') });
      try {
        const r = interpConsola.ejecutar(codigo, 'consola');
        if (r !== undefined) escribir(aTexto(r, true), 'ok');
      } catch (err) { escribir(err.mensajeCompleto || err.message, 'error'); if (err.explicacion) escribir(err.explicacion); }
    };
    setTimeout(() => input.focus());
  }

  pintar();
  const quitar = [bus.on('seleccion', () => { if (actual === 'animacion') pintar(); }), bus.on('juego:estado', () => { if (actual === 'aguila') pintar(); })];
  return {
    el: raiz, pintar, mostrar: (p) => { actual = p; plegar(false); },
    destruir: () => { limpiezas.forEach(f => f()); quitar.forEach(f => f()); },
  };
}

export async function irAError(archivo, linea) {
  if (!archivo) return;
  let rel = archivo;
  if (archivo.startsWith('generado/')) {
    const bp = archivo.slice('generado/'.length).replace(/\.(rau|agl)$/, '.bp');
    if (est.archivos.some(a => a.rel === bp)) rel = bp;
  }
  await abrirArchivo(rel);
  if (linea) setTimeout(() => bus.emit('codigo:ir', { rel, linea }), 80);
}

// ---------- Animación ----------
function animarRig(c, vista) {
  let rig, accion, jugando = false, instante = performance.now(), cursor, etiqueta;
  const detener = () => {
    if (accion) {
      rig.mixer.stopAllAction();
      rig.mixer.update(0);
      vista.redibujar();
    }
    accion = null;
  };
  function preparar() {
    detener();
    rig = vista.animador();
    jugando = false;
    if (!rig?.acciones.size) {
      c.replaceChildren(el('<div class="vacio-texto">Selecciona un personaje 3D con un modelo y clips de animación configurados.</div>'));
      return;
    }
    const fila = el(`<div class="fila-anim"><select class="campo" aria-label="Clip del personaje" style="width:160px">${[...rig.acciones.keys()].map(k => `<option value="${esc(k)}">${esc(k)}</option>`).join('')}</select>
      <button class="btn peq">Reproducir</button><input type="range" min="0" step="0.001" style="flex:1" aria-label="Tiempo de animación">
      <output></output><span>${rig.bones.length} huesos</span></div>`);
    c.replaceChildren(fila);
    const clips = fila.querySelector('select'), boton = fila.querySelector('button');
    cursor = fila.querySelector('input');
    etiqueta = fila.querySelector('output');
    const pausa = () => { jugando = false; boton.textContent = 'Reproducir'; };
    boton.onclick = () => {
      if (jugando) pausa();
      else { jugando = true; instante = performance.now(); boton.textContent = 'Pausar'; }
    };
    clips.onchange = () => {
      detener();
      accion = rig.acciones.get(clips.value);
      accion.reset().play();
      cursor.max = accion.getClip().duration;
      mostrar(0);
    };
    cursor.oninput = () => { pausa(); mostrar(Number(cursor.value)); };
    clips.onchange();
  }
  function mostrar(t) {
    accion.time = t;
    rig.mixer.update(0);
    cursor.value = t;
    etiqueta.textContent = t.toFixed(2) + ' / ' + Number(cursor.max).toFixed(2) + ' s';
    vista.redibujar();
  }
  preparar();
  const reloj = setInterval(() => {
    if (rig !== vista.animador()) preparar();
    const ahora = performance.now();
    if (jugando && accion) mostrar(multimedia.avanzar(accion.time, 0, Number(cursor.max), (ahora - instante) / 1000));
    instante = ahora;
  }, 33);
  return () => { clearInterval(reloj); detener(); };
}

function pintarAnimacion(c) {
  const doc = est.activo;
  const n = doc && doc.nodoSel;
  const sprite = n && (n.tipo === 'Sprite' ? n : n.hijos.find(h => h.tipo === 'Sprite'));
  if (!sprite || !sprite.props.imagen) {
    c.append(el('<div class="vacio-texto">Selecciona un Sprite con una imagen (o un nodo que tenga uno) para crear sus animaciones a partir de la hoja de sprites.</div>'));
    return () => {};
  }
  const p = est.proyecto;
  const rel = sprite.props.imagen;
  const aj = p.ajustesImportacion(rel);
  const total = aj.columnas * aj.filas;
  const anims = (p.importacion[rel] ||= {}).animaciones ||= {};
  let elegida = Object.keys(anims)[0] || null;
  let cuadro = 0, jugando = true;
  const img = new Image();
  img.src = p.url(rel);
  const caja = el('<div class="desplazable"></div>');
  c.append(caja);
  const pintarTodo = () => {
    const rango = elegida ? anims[elegida] : [0, total - 1];
    caja.innerHTML = `
      <div class="fila-anim"><b>${esc(sprite.nombre)}</b><span style="color:var(--texto-2)">${esc(rel)} · ${total} cuadros</span>
        <button class="btn peq" data-a="reproducir">${jugando ? 'Pausar' : 'Reproducir'}</button>
        <select class="campo" style="width:150px;height:28px;margin-left:12px" data-a="anim">${Object.keys(anims).map(k => `<option ${k === elegida ? 'selected' : ''}>${esc(k)}</option>`).join('')}<option value="__nueva">+ Nueva animación…</option></select>
        ${elegida ? `<span style="color:var(--texto-2)">de</span><input class="campo mono" type="number" min="0" max="${total - 1}" value="${esc(rango[0])}" data-a="ini" style="width:64px;height:28px"><span style="color:var(--texto-2)">a</span><input class="campo mono" type="number" min="0" max="${total - 1}" value="${esc(rango[1])}" data-a="fin" style="width:64px;height:28px"><button class="btn fantasma peq" data-a="borrar">${icono('papelera', '', 14)}</button>` : ''}
        <span style="margin-left:auto;color:var(--texto-2);font-family:var(--mono)">animar("${esc(elegida || 'nombre')}")</span></div>
      <div class="tira-cuadros">${Array.from({ length: total }, (_, i) => `<div class="cuadro-anim ${i >= rango[0] && i <= rango[1] ? 'en-rango' : ''}" data-i="${i}"><canvas width="56" height="56"></canvas><span>${i}</span></div>`).join('')}</div>`;
    const dibujar = () => {
      $$('.cuadro-anim', caja).forEach(cv => {
        const i = Number(cv.dataset.i);
        const ctx = cv.querySelector('canvas').getContext('2d');
        ctx.clearRect(0, 0, 56, 56);
        if (!img.complete || !img.width) return;
        const fw = img.width / aj.columnas, fh = img.height / aj.filas;
        const e = Math.min(48 / fw, 48 / fh);
        ctx.imageSmoothingEnabled = aj.filtro !== 'pixel';
        ctx.drawImage(img, (i % aj.columnas) * fw, Math.floor(i / aj.columnas) * fh, fw, fh, 28 - fw * e / 2, 28 - fh * e / 2, fw * e, fh * e);
        cv.classList.toggle('actual', i === Math.floor(cuadro));
      });
    };
    const boton = caja.querySelector('[data-a=reproducir]');
    boton.onclick = () => { jugando = !jugando; boton.textContent = jugando ? 'Pausar' : 'Reproducir'; };
    for (const cv of $$('.cuadro-anim', caja)) {
      cv.tabIndex = 0;
      cv.setAttribute('role', 'button');
      cv.setAttribute('aria-label', 'Cuadro ' + cv.dataset.i);
      cv.onclick = () => { if (jugando) boton.click(); cuadro = Number(cv.dataset.i); dibujar(); };
      cv.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); cv.click(); } };
    }
    img.onload = dibujar;
    dibujar();
    caja.querySelector('[data-a=anim]').onchange = async (e) => {
      if (e.target.value === '__nueva') {
        const { pedirTexto } = await import('../../ui/componentes.js');
        const nombre = await pedirTexto({ titulo: 'Nueva animación', etiqueta: 'Nombre (por ejemplo «andar»)', valor: 'andar' });
        if (nombre) { anims[nombre] = [0, total - 1]; elegida = nombre; await p.guardarImportacion(); }
      } else elegida = e.target.value;
      pintarTodo();
    };
    const cambiarRango = async () => {
      anims[elegida] = [Number(caja.querySelector('[data-a=ini]').value), Number(caja.querySelector('[data-a=fin]').value)].map(v => multimedia.cuadro(v, total)).sort((a,b) => a-b);
      await p.guardarImportacion();
      pintarTodo();
    };
    caja.querySelector('[data-a=ini]')?.addEventListener('change', cambiarRango);
    caja.querySelector('[data-a=fin]')?.addEventListener('change', cambiarRango);
    caja.querySelector('[data-a=borrar]')?.addEventListener('click', async () => { delete anims[elegida]; elegida = Object.keys(anims)[0] || null; await p.guardarImportacion(); pintarTodo(); });
    pintarTodo.dibujar = dibujar;
  };
  pintarTodo();
  let ult = performance.now();
  const t = setInterval(() => {
    const ahora = performance.now();
    const rango = elegida ? anims[elegida] : [0, total - 1];
    const paso = (ahora - ult) / 1000 * (sprite.props.fps || 8);
    ult = ahora;
    if (!jugando) return;
    if (cuadro < rango[0] || cuadro >= rango[1] + 1) cuadro = rango[0];
    cuadro = multimedia.avanzar(cuadro, rango[0], rango[1] + 1, paso);
    $$('.cuadro-anim', caja).forEach(cv => cv.classList.toggle('actual', Number(cv.dataset.i) === Math.floor(cuadro)));
  }, 60);
  return () => clearInterval(t);
}

// ---------- Audio ----------
function pintarAudio(c) {
  const p = est.proyecto;
  const vol = p.datos.volumen ||= { general: 1, musica: 0.7, efectos: 1 };
  const sonidos = archivosDeTipo('sonido');
  const caja = el(`<div class="desplazable">
    <div class="mezclador">${[['general', 'Volumen general'], ['musica', 'Música'], ['efectos', 'Efectos']].map(([k, t]) => `<div class="canal"><span>${t} <b class="mono" data-n="${k}">${Math.round(vol[k] * 100)} %</b></span><input type="range" class="deslizador" min="0" max="1" step="0.01" value="${esc(vol[k])}" data-k="${k}"></div>`).join('')}</div>
    <div class="lista-sonidos">${sonidos.length ? sonidos.map(s => `<button class="chip-sonido" data-r="${esc(s.rel)}" title="${esc(s.rel)}">${icono('play', '', 13)}${esc(s.nombre)}</button>`).join('') : '<span class="vacio-texto">No hay sonidos en el proyecto. Impórtalos desde Recursos.</span>'}</div></div>`);
  c.append(caja);
  const control = el('<div class="fila-anim"><button class="btn peq" disabled>Detener</button><button class="btn peq" aria-pressed="false">Silenciar</button><output aria-live="polite"></output></div>');
  caja.prepend(control);
  const [detener, silenciar] = control.querySelectorAll('button'), estado = control.querySelector('output');
  let audio, canal, nombre, silencio = false;
  function actualizar() {
    if (!audio) return;
    audio.volume = multimedia.volumen(vol.general, vol[canal], silencio);
    estado.textContent = nombre + ' · ' + canal + ' · ' + Math.round(audio.volume * 100) + ' %';
  }
  const parar = () => {
    if (audio) { audio.onended = audio.onerror = null; audio.pause(); audio.removeAttribute('src'); audio = null; }
    detener.disabled = true;
    estado.textContent = '';
  };
  detener.onclick = parar;
  silenciar.onclick = () => {
    silencio = !silencio;
    silenciar.setAttribute('aria-pressed', String(silencio));
    silenciar.textContent = silencio ? 'Activar sonido' : 'Silenciar';
    actualizar();
  };
  $$('.deslizador', caja).forEach(i => {
    pintarDeslizador(i);
    i.setAttribute('aria-label', 'Volumen ' + i.dataset.k);
    i.oninput = () => {
      vol[i.dataset.k] = Number(i.value);
      caja.querySelector(`[data-n=${i.dataset.k}]`).textContent = Math.round(i.value * 100) + ' %';
      actualizar();
    };
    i.onchange = () => p.guardar();
  });
  $$('.chip-sonido', caja).forEach(ch => ch.onclick = () => {
    parar();
    canal = multimedia.musica(ch.dataset.r) ? 'musica' : 'efectos';
    nombre = ch.dataset.r;
    const muestra = audio = new Audio(p.url(nombre));
    const fallo = () => { if (audio === muestra) { parar(); estado.textContent = 'No se pudo reproducir ' + nombre; } };
    audio.onended = parar;
    audio.onerror = fallo;
    detener.disabled = false;
    actualizar();
    audio.play().catch(fallo);
  });
  return parar;
}
