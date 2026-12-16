![Canvas en Rune](docs/canvas-preview.jpg)

Vista del panel Canvas junto al chat.

# rune-canvas — Canvas (extensión local de Rune)

Lienzo vectorial junto al chat. Esta carpeta es una **fuente nueva y autocontenida**
del panel Canvas, separada de Arquitectura. La fuente es **0.8.4**. El fondo oscuro es negro y la interfaz usa grises neutros. El panel conserva la imagen anterior debajo de la nueva durante el repintado de cuadros opacos.

## Manifiesto

```toml
id = "rune-canvas"
name = "Canvas"
version = "0.8.4"
contract = "1.14"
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

## Gestos en OpenCode Dev (0.8.4)

- **Paneo** (rueda/trackpad, Mano o botón medio): muestra el último bitmap decodificado desplazado
  (`canvas-preview` en tableros simples; `ink-preview` como capa de tinta en tableros con fotos)
  sin volver a rasterizar SVG por evento. Al soltar o tras 120 ms sin input pide un frame completo
  en la cámara final; mientras tanto el hit-test y la edición usan la cámara viva.
- **Zoom (+/− y restablecer)** y **arrastre de piezas/trazos**: usan un ráster transitorio acotado
  (~80 000 px lógicos, escala 0.25–0.65) con `viewBox`, y al asentarse restauran el frame completo.
  Con fotos, el ráster de puntos del papel conserva su tamaño durante el burst para evitar el
  parpadeo del host; al terminar sigue visible hasta que decodifica el papel del zoom nuevo.
- Cualquier gesto que quede pendiente al perder foco o cambiar de tablero se invalida y vuelve a
  full; el host sin timers (`task.delay`) pide el frame completo de inmediato.

## Producción (`plugin/`)

`init.js`, `window.js`, `legacy-architectures.js` y las dependencias transitivas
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

Set Canvas (sin architecture y sin demos), 20 archivos:

```
node --test test/art.test.js test/brush.test.js test/canvas-editor.test.js ^
  test/canvas-focus.test.js test/canvas-image-placement.test.js ^
  test/canvas-image-ui.test.js test/canvas-images.test.js test/canvas-paper.test.js ^
  test/canvas-style.test.js test/draw.test.js test/frames.test.js test/icons.test.js ^
  test/marker.test.js test/model.test.js test/sticky.test.js test/text-lasso.test.js ^
  test/theme.test.js test/window-ui.test.js test/window.test.js ^
  test/legacy-architectures.test.js
```

Resultado de esta unidad: **347 pass, 0 fail** (343 de la unidad anterior + 4 de
«Pegar imagen»: visible a 350 y 720 en claro/oscuro, sin `ClipboardImageAsync` no
hay botón, una sola lectura del portapapeles deja la captura en memoria sin tocar
campos ni chat —y un segundo clic lo frena el flujo existente—, y el candado
deshabilita el botón mientras un clic obsoleto no lee nada).
`node --check` pasa en los 16 archivos JS de producción.

El test del puente usa un host falso: prueba la forma y las garantías de
`get(key)`, no la activación real entre dos plugins instalados. Eso sólo se puede
verificar al instalar y recargar, fuera de esta unidad.

## Skill

`skill/canvas-draw` es la copia de la skill del Canvas, con la versión del plugin
actualizada a 0.8.1. No se instaló en `~/.config` ni en el perfil de Rune.
