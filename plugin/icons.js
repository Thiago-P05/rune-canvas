// Small bundled line icons for both panels, drawn as SVG on a 24 pt grid and shown with
// ui.image. Nothing from a document reaches the markup: `name` must be a key of `paths` and
// `color` a #RRGGBB value from our own palettes. Rune's own glyph set is not assumed.
"use strict";
const paths = {
  cursor: "M6 3l12 8-5.2 1.3L10.5 18z",
  hand: "M8 12V6a1.5 1.5 0 0 1 3 0v5 M11 11V4.5a1.5 1.5 0 0 1 3 0V11 M14 11V6a1.5 1.5 0 0 1 3 0v7c0 4-2.2 7-5.5 7-2.6 0-4-1.4-5.4-4l-1.8-3.3a1.5 1.5 0 0 1 2.5-1.6L8 13",
  pen: "M4 20l1-4L16.5 4.5a2 2 0 0 1 3 3L8 19z M14 7l3 3",
  line: "M5 19L19 5",
  arrow: "M5 19L19 5 M10 5h9v9",
  rect: "M4 6h16v12H4z",
  ellipse: "M3.5 12a8.5 6 0 1 0 17 0 8.5 6 0 1 0-17 0",
  text: "M5 6V4h14v2 M12 4v16 M9 20h6",
  eraser: "M3.5 16.5l8-9a2 2 0 0 1 3 0l4.5 4.5a2 2 0 0 1 0 3L15.5 18.5H8z M8 12l6.5 6.5 M10 20.5h10",
  // Lazo: a freehand loop with its trailing tail. Marcador: a chisel highlighter over its line.
  // Nota adhesiva: a card with the folded corner. Check: confirm an edit.
  lasso: "M12 4.5c4.7 0 8 1.7 8 4.2s-3.3 4.2-8 4.2-8-1.7-8-4.2 3.3-4.2 8-4.2z M9.2 12.7c-.6 1.9.1 3.2 1.4 4.1 1.1.8 1.1 1.9.1 2.7",
  marker: "M14.5 4l5.5 5.5-8 8-5.5-5.5z M6.5 12L4 19.5 11.5 17 M13 21h8",
  sticky: "M5 4.5h14v9.5l-5.5 5.5H5z M19 14h-5.5v5.5",
  check: "M5 12.5l4.5 4.5L19 7",
  // Imagen: a framed picture with a hill line and a sun dot.
  clipboard: "M9 5H5v16h14V5h-4 M9 3h6v4H9z M9 12h6 M9 16h4",
  image: "M4 5h16v14H4z M4 16l5-5 4 4 2.5-2.5L20 17 M15.5 9.5h.01",
  undo: "M9 6L4 11l5 5 M4 11h9.5a5.5 5.5 0 0 1 0 11H11",
  redo: "M15 6l5 5-5 5 M20 11h-9.5a5.5 5.5 0 0 0 0 11H13",
  minus: "M5 12h14",
  plus: "M12 5v14 M5 12h14",
  more: "M5.5 12h.01 M12 12h.01 M18.5 12h.01",
  trash: "M5 7h14 M9.5 7V4.5h5V7 M7 7l1 13h8l1-13",
  lock: "M7.5 11V8a4.5 4.5 0 0 1 9 0v3 M5 11h14v10H5z M12 15v2.5",
  unlock: "M7.5 11V8a4.5 4.5 0 0 1 8.6-1.8 M5 11h14v10H5z M12 15v2.5",
  fit: "M4 9V4h5 M20 9V4h-5 M4 15v5h5 M20 15v5h-5",
  share: "M4 8.5h4l1.8-3h4.4l1.8 3h4v10.5H4z M12 17.2a3.4 3.4 0 1 0 0-6.8 3.4 3.4 0 0 0 0 6.8z",
  down: "M7 10l5 5 5-5",
  up: "M7 14l5-5 5 5",
  close: "M6 6l12 12 M18 6L6 18",
};
const HEX = /^#[0-9a-fA-F]{6}$/;
function svg(name, color, size) {
  const known = Object.prototype.hasOwnProperty.call(paths, name) ? name : "more";
  const d = paths[known];
  const c = HEX.test(color) ? color : "#888888";
  const width = known === "more" ? 3.2 : 1.8;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24"><path d="${d}" fill="none" stroke="${c}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

/**
 * One image per (icon, color, size), bounded; released with the panel.
 *
 * The host can answer a decode request with a handle that later reports `failed` (measured in
 * Rune: the first icons a panel asks for in its first frames, e.g. undo / redo / trash / minus /
 * plus / lock, stayed `failed` for good, and a cache that never asks again left blank buttons).
 * So the handle is checked on EVERY use, not once: the host can report `loaded` right after the
 * request and flip to `failed` later (a first check that trusted "loaded" forever left the six
 * icons blank in the first Rune probe). A failed one is released and requested again, at most
 * RETRIES more times; when it still fails `image()` returns null so the caller draws its text
 * glyph instead of an empty button. A handle still loading is left alone. Hosts without `State`
 * (or whose State throws) keep the old behavior. `fresh()` says, once, that new handles were
 * requested since the last call: the panel then schedules one short re-render so a decode that
 * fails after the first frame is noticed without waiting for a click.
 */
const RETRIES = 2;
function createIcons(images) {
  const cache = new Map();      // key -> handle
  const tries = new Map();      // key -> requests made
  let requested = false;
  const MAX = 160;
  const status = (id) => {
    if (typeof images.State !== "function") return "loaded";
    try {
      const s = images.State(id);
      const v = s && s.status;
      return v === "failed" || v === "missing" ? "failed" : v === "loading" ? "loading" : "loaded";
    } catch (_) { return "loaded"; }
  };
  function request(key, name, color, size) {
    tries.set(key, (tries.get(key) || 0) + 1);
    requested = true;
    cache.set(key, images.FromSvg(svg(name, color, size)));
  }
  function image(name, color, size = 18) {
    const key = name + "|" + color + "|" + size;
    if (!cache.has(key)) {
      if (cache.size >= MAX) release();
      request(key, name, color, size);
    }
    let id = cache.get(key);
    if (id === null || id === undefined) return id;
    let s = status(id);
    while (s === "failed" && tries.get(key) <= RETRIES) {
      images.Release(id);
      request(key, name, color, size);
      id = cache.get(key);
      if (id === null || id === undefined) return id;
      s = status(id);
    }
    if (s === "failed") {                       // retries exhausted: the caller shows its glyph
      images.Release(id);
      cache.set(key, null);
      return null;
    }
    return id;
  }
  function release() {
    for (const id of cache.values()) if (id !== null && id !== undefined) images.Release(id);
    cache.clear(); tries.clear(); requested = false;
  }
  function fresh() { const r = requested; requested = false; return r; }
  return { image, release, fresh, size: () => cache.size };
}

/**
 * An icon button: a focusable box with a stable key, an accessible name and a tooltip.
 * `on` draws the pressed state, `disabled` takes no presses and dims.
 * props: {key, icon, label, help, on, disabled, onPress, size=28, glyph=16, color, fill, onFill, ring, hover, text}
 */
function iconButton(ui, icons, p) {
  const size = p.size || 28, glyph = p.glyph || 16;
  const icon = icons.image(p.icon, p.color, glyph);
  const mark = icon === null || icon === undefined
    ? ui.text(p.text || "·", { size: 12, color: ui.hex(p.color) })
    : ui.image({ image: icon, w: glyph, h: glyph, fit: "fill" });
  const props = {
    key: p.key, w: p.w || size, h: size, radius: p.radius === undefined ? 8 : p.radius, center: true, role: "button", focusable: true,
    label: p.exact ? p.label : p.label + (p.on ? " (activo)" : ""), help: p.help || p.label,
    fill: ui.hex(p.on ? p.onFill : p.fill || "#00000000"), hover: ui.hex(p.hover),
    border: ui.hex(p.on ? p.ring : "#00000000"), borderWidth: 1, disabled: !!p.disabled, opacity: p.disabled ? 0.38 : 1,
  };
  if (!p.disabled && p.onPress) props.onPress = p.onPress;
  return ui.box(props, [mark]);
}
module.exports = { paths, svg, createIcons, iconButton };
