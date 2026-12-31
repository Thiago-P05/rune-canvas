![Canvas en Rune](docs/canvas-preview.jpg)

Vista del panel Canvas junto al chat.

# rune-canvas — Canvas (extensión local de Rune)

Lienzo vectorial junto al chat. Esta carpeta es una **fuente nueva y autocontenida**
del panel Canvas, separada de Arquitectura. La fuente es **0.9.5**. El fondo oscuro es negro y la interfaz usa grises neutros.

## El agente abre el panel solo

La herramienta no necesita que el panel esté abierto: la llamada lo abre en el chat que la hizo, espera a
que se dibuje y agrega el dibujo. Las llamadas de un subagente cuentan para el chat que lo lanzó. Si la persona
está en otro chat no se la mueve: queda guardado (`onScreen: false`) y el panel se abre cuando vuelve.

## Manifiesto

```toml
id = "rune-canvas"
name = "Canvas"
version = "0.9.5"
contract = "1.22"
entry = "init.js"
capabilities = ["workspace-write", "clipboard-read"]
stores: drawings, architectures, canvasLocks (session)
```

- El **id se conserva** (`rune-canvas`), así que `drawings` y `canvasLocks` siguen
  leyéndose del mismo namespace `plugin.rune-canvas` que usaba la 0.7.3.
- `architectures` se declara **sólo como puente de lectura**: conserva la clave
  heredada y la expone por contrato. Este plugin ya no registra el panel de
  Arquitectura, no declara `architectureLocks`, no escribe diagramas y no borra
  nada de la lista antigua.
- `architectureLocks` sale del manifiesto: los datos que el host ya tenga bajo ese
  nombre pertenecen al namespace viejo y no se eliminan desde acá.

## Dibujo nativo (0.9)

- El tablero se pinta con las primitivas de Rune (`gpu.js`); ya no se genera una imagen SVG en cada
  movimiento. El SVG queda para los íconos y las muestras.
- Al mover o hacer zoom, textos, capas y líneas llegan juntos: el motor anima por separado los nodos
  que conservan su clave, así que la escena la renueva cuando cambian de lugar.
- Las capas de tinta quedan guardadas y se rehacen solo al cruzar un borde de grilla, no en cada
  movimiento.
- La rueda mueve la vista; con **Ctrl** hace zoom donde está el mouse.
- Se abre desde el selector **+** o con **Ctrl+Alt+D**.

## Producción (`plugin/`)

`init.js`, `window.js`, `ink.js` (trazos y rellenos), `gpu.js` (capas nativas), `legacy-architectures.js` y las dependencias transitivas
exactas del Canvas: `model.js`, `draw.js`, `art.js`, `text.js`, `theme.js`,
`icons.js`, `canvas-samples.js`, `frames.js`, `canvas-images.js`,
`canvas-photos.js`, `canvas-lock.js`, `canvas-style.js`, `glyphs.js`. Más las dos
licencias (Gentle Shell MIT y Liberation Sans) que acompañan a `glyphs.js`.

No hay `architecture-*.js`, ni `legacy-import.js`, ni panel/tool de Arquitectura.

`init.js` compone sólo dos contribuciones:

```js
module.exports = plugin.defineWindow(ctx => { window(ctx); legacyArchitectures(ctx); });
```

## Contrato que publica

`rune-canvas.legacyArchitectures` (version 1), desde la window half:

```js
{ version: 1, get(key) -> array | undefined }
```

- `array` es una lista **confirmada** del tablero (puede ser `[]` cuando el
  Store simplemente no tiene datos para esa clave).
- `undefined` es **desconocido**: `Store.Get` lanzó, la clave no es válida o el
  valor guardado no es una lista. El consumidor no debe tratarlo como vacío
  confirmado ni marcar nada; reintenta en el próximo render/Changed.
- `key` debe ser un string no vacío (se ignoran los espacios).
- Devuelve la lista tal como está en `SessionValue("architectures", [])`.
- Nunca escribe, nunca borra, no importa locks y no expone ningún otro Store.
- Sin `Contracts`/`Provide` (host anterior a 1.14) o si `Provide` falla, el puente
  queda desactivado sin afectar el Canvas; la función siempre devuelve sin lanzar.

## Imágenes: «Pegar imagen»

La barra del Canvas tiene un botón **Pegar imagen** junto a Imagen. Sólo aparece si
el host ofrece `System.ClipboardImageAsync` (contrato 1.14); sin esa API no hay
botón y no queda un control inerte. Lee **sólo una imagen** del portapapeles y usa
el mismo flujo `importImage("clipboard")` de Ctrl+V: no requiere que el lienzo
tenga foco de teclado, no lee texto, no escribe en el chat, no agrega ningún atajo
global y no abre archivos externos. Se deshabilita con el candado. Si ya hay una
imagen en curso, el flujo existente avisa «Ya hay una imagen en curso.»; si el
portapapeles no tiene una imagen, muestra «El portapapeles no tiene una imagen.»
en la nota visible sobre la barra.

Ctrl+V sigue funcionando **sólo con el lienzo enfocado**. El portapapeles debe
contener una **imagen** (una captura o una imagen copiada), no un archivo del
Explorador: copiar un archivo copia una ruta, y el host no la convierte en imagen.
Para un archivo del proyecto usá **Imagen**, que abre el selector nativo. Las
capturas pegadas siguen siendo temporales: se pierden al recargar.

El botón entra en la barra existente, sin toolbar inferior. A 720 pt la fila
completa entra con todos los objetivos de 28 pt; con menos espacio se pliegan
primero las cuatro formas raras y luego se reduce a 24 pt; por debajo de 544 pt se
usan las dos barras apiladas que ya existían, y a 350 pt «Pegar imagen» sigue en la
fila con un objetivo de 24 pt.

## Pruebas

```
node --test test/*.test.js
```

Resultado en 0.9.5: **356 pass, 0 fail**.

El test del puente usa un host falso: prueba la forma y las garantías de
`get(key)`, no la activación real entre dos plugins instalados. Eso sólo se puede
verificar al instalar y recargar, fuera de esta unidad.

## Skill

`skill/canvas-draw` es la copia de la skill del Canvas, con la versión del plugin
actualizada a 0.8.1. No se instaló en `~/.config` ni en el perfil de Rune.

## Licencia

El código propio usa [MIT](LICENSE). Lo que es de terceros conserva su licencia: ver [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
