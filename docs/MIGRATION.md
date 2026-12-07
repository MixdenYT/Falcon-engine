# Migración de JS a Rau

Estado del 21-11-2026, rama `motor-ara` (`6117105`). Plan completo y estados en [`REWRITE_ROADMAP.md`](REWRITE_ROADMAP.md).

## Qué está ya en Rau

| Qué | Commits | Estado | Prueba |
|---|---|---|---|
| Scripts de juego (`.rau` → wasm) | Antes de esta rama (fase 8 de Rau, ya en `main`) | Hecho | `pruebas/rau.test.js` |
| Blueprints compilados a Rau | Antes de esta rama | Hecho | `pruebas/blueprints.test.js` |
| Compilador de Blueprints (grafo → Rau) en Rau, único: el de JS se retiró | `1a00017` (bloque 5), retirada de JS en el commit de este cambio | En revisión | `pruebas/blueprints-rau.test.js` (contra la referencia que generó el de JS) |
| Plantillas, Academia, CQB y curso escritos en Rau | Antes de esta rama | Hecho | `pruebas/ejemplos.test.js`, `pruebas/cqb.test.js` |
| Física 2D: `fisica2d`, `mover`, solidez y mosaicos | `bf37180` (B2), `2e4289b` (revisión cruzada) | En revisión | `pruebas/fisica2d-rau.test.js` |
| Matrices de mundo, cajas y pares de `contactos2d` | `c1b2b95` (B3) | En revisión | Ídem, 10 pruebas, iguales bit a bit a JS |
| Seno y coseno de la rotación en Rau (fdlibm) | `abc24d9` | Hecho | Ídem |

- JS sigue como respaldo en `mundo.js` (`fisica2d`, `contactos2d`). Se usa si `nucleo.wasm` no carga.
- El compilador de Blueprints no tiene respaldo en JS: si `blueprints.wasm` no carga, da un error claro ([`BLUEPRINTS.md`](BLUEPRINTS.md)). Solo queda en JS el catálogo de bloques (`NODOS` en `blueprints.js`), que se aplana a Rau al cargar.
- Medidas: [`BENCHMARKS.md`](BENCHMARKS.md).

## Qué queda en JS

Por orden de la fase 2 y después:
1. Temporizadores, partículas y animación de sprites (`mundo.js`: `actualizarTemporizadores`, `actualizarParticulas`, `avanzarAnimacion`).
2. Física 3D, `Controles3D` y la lógica de CQB (`mundo3d.js`, `control3d.js`, `tactico3d.js`).
3. Escena y eventos (`mundo.js`, `tipos.js`). Hoy el árbol es de JS.
4. Capa de plataforma (render, audio, entrada, editor DOM, `principal/`). Se queda en JS hasta que Rau nativo pueda sustituirla (fases 3 a 5). Primer corte: `examples/native-2d`, un `.exe` con ventana, OpenGL 1.1 y teclado que usa la física 2D del núcleo. Ver [`ARCHITECTURE.md`](ARCHITECTURE.md).

## Criterio para mover un bloque

Viene de `REWRITE_ROADMAP.md`, «Cómo se trabaja» y «Reglas de la frontera».

- **Va a Rau** la lógica de simulación (lo que decide el estado). Se queda en la plataforma lo que solo dibuja, suena o lee el sistema.
- **Igual bit a bit.** El resultado tiene que coincidir con la ruta JS en una prueba headless, paso a paso, mientras exista el respaldo.
- **Medir antes y después**, cruces Rau↔JS incluidos. Si Rau sale más lento, se anota y se justifica.
- **Si falta algo en Rau** y es general (como la trigonometría), se añade en Rau. Si solo sirve a Falcon, se queda en Falcon.
- **Revisión cruzada** antes de darlo por completado ([`CONTRIBUTING.md`](CONTRIBUTING.md)).

## Proyectos de usuario

**De Águila a Rau.** Ya existe, desde antes de esta rama.
- Al abrir un proyecto con `.agl` (`necesitaConversion`, `convertir.js:522`), el editor ofrece convertirlo.
- `convertirProyecto` (`convertir.js:541`):
  1. guarda una copia en `.falcon/copia-aguila-<fecha>/`;
  2. comprueba que todo el Rau compila;
  3. cambia las escenas;
  4. manda los `.agl` convertidos a la papelera;
  5. escribe `CONVERSION_RAU.md`.
- Lo que no se puede convertir sigue en Águila: el intérprete (`src/aguila/`) sigue en el motor.
- Detalle del conversor: `ara-etapa5/ara/docs/JUEGOS.md` §5. Prueba: `pruebas/convertir.test.js`.

**Física 2D en Rau.** No hace falta migrar nada:
- los proyectos no cambian de formato;
- el núcleo se usa solo;
- un juego exportado lleva `nucleo.wasm` porque copia `src/motor`.

**Formatos.** Ver [`COMPATIBILITY.md`](COMPATIBILITY.md).
