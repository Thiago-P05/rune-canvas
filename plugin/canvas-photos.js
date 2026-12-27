// Visual composition of placed photos for the Canvas panel (no host calls, no state of its own).
//
// Layer order, bottom to top, which window.js assembles:
//   1. paper + dot grid   (art.svg layer "paper", one ui.image)
//   2. photos             (one ui.image per placed piece, from here)
//   3. transparent vector surface (art.svg layer "ink") that owns every pointer and key event
//   4. inspector, overlays, toolbar (unchanged)
// A photo is therefore always under the ink, and no photo node can take a press: the surface above
// it receives them. Positions come from the same pan/zoom the vector layer uses (screen = world *
// zoom + pan); a photo that only partly shows is cut by the panel's own clip, never tiled or
// re-sampled, and one that is entirely outside the panel produces no node at all.
//
// A piece that has no picture yet shows a plain card saying why (loading / file not available /
// not loaded), so a missing file is a visible state and not an empty hole. Nothing here knows an
// ImageId except what `forRender` hands over for ui.image, and it is never logged or stored.
"use strict";

const TEMP_NOTE = "Captura temporal: se pierde al recargar";
const MIN_SIDE = 1;

function screenBox(p, s) {
    return { left: p.x * s.zoom + s.x, top: p.y * s.zoom + s.y, w: p.w * s.zoom, h: p.h * s.zoom };
}
function overlaps(b, w, h) {
    return b.w >= MIN_SIDE && b.h >= MIN_SIDE && b.left < w && b.top < h && b.left + b.w > 0 && b.top + b.h > 0;
}
function shortPath(path, max) {
    const text = String(path || "");
    if (text.length <= max) return text;
    return "…" + text.slice(text.length - (max - 1));
}

/**
 * o: { ui, m, s, w, h, channel, missing, loading, C, dark, dim }
 *   m        the model (placements/token), channel the image channel (forRender)
 *   missing  Map id -> short reason for a piece whose file could not be reloaded
 *   loading  Set of ids whose decode/reload is in flight
 *   dim      Set of ids the eraser sweep is about to remove (painted at the sweep's opacity)
 * Returns { nodes, count, shown } : the ui nodes, how many pieces exist and how many have a picture.
 */
function layers(o) {
    const { ui, m, s, w, h, channel, C } = o;
    const missing = o.missing || new Map(), loading = o.loading || new Set(), dim = o.dim || new Set();
    const nodes = [];
    const placed = m.image.placements(s);
    let shown = 0;
    for (const p of placed) {
        const box = screenBox(p, s);
        if (!overlaps(box, w, h)) continue;
        const token = m.image.token(s, p.id);
        const r = token && channel ? channel.forRender(token) : null;
        const opacity = dim.has(p.id) ? 0.35 : 1;
        const name = p.source === "clipboard" ? "Captura pegada" : "Imagen " + shortPath(p.path, 40);
        if (r && r.status === "ready" && r.image !== null && r.image !== undefined) {
            shown++;
            nodes.push(ui.image({ enter: "none", exit: "none", key: "photo-" + p.id, image: r.image, w: box.w, h: box.h,
                pin: { left: box.left, top: box.top }, fit: "fill", role: "img", label: name, opacity }));
            continue;
        }
        let title = "Imagen sin cargar", detail = p.path ? shortPath(p.path, 34) : "";
        // Keyed by id + identity: a stale read of another path with the same id must not show
        // "missing" or "loading" over the piece that replaced it.
        const entryKey = m.image.entryKey(p);
        if (missing.has(entryKey)) { title = "Archivo no disponible"; detail = (p.path ? shortPath(p.path, 34) + " · " : "") + missing.get(entryKey); }
        else if (loading.has(entryKey) || (r && r.status === "loading")) { title = "Cargando imagen…"; }
        const ink = ui.hex(C.ink), muted = ui.hex(C.muted);
        nodes.push(ui.box({ enter: "none", exit: "none", key: "photo-card-" + p.id, pin: { left: box.left, top: box.top }, w: box.w, h: box.h, radius: 4,
            fill: ui.hex(C.card), border: ui.hex(C.rim), borderWidth: 1, center: true, role: "img", label: name + ": " + title, opacity },
            [ui.col({ gap: 2, align: "center", pad: 4 }, [
                ui.text(title, { size: 11, color: ink, weight: "semibold", truncate: true }),
                ...(detail ? [ui.text(detail, { size: 10, color: muted, truncate: true })] : [])])]));
    }
    return { nodes, count: placed.length, shown };
}

// What the person is told when an import or paste does not happen. `quiet` results (the person
// cancelled the picker) say nothing: they are an action, not a failure. Messages are short, in
// Spanish, never carry an absolute path, bytes or a host handle, and never promise persistence.
function messageFor(result) {
    if (!result || result.ok) return { text: "", quiet: true };
    switch (result.code) {
        case "cancelled": case "empty": return { text: "", quiet: true };
        case "unsupported":
            if (result.feature === "read-bytes") return { text: "Elegir un archivo necesita un Rune más nuevo (contrato 1.15). Pegar una captura sí funciona.", error: true };
            if (result.feature === "clipboard") return { text: "Este Rune no puede leer imágenes del portapapeles.", error: true };
            if (result.feature === "pick-file") return { text: "Este Rune no ofrece el selector de archivos.", error: true };
            if (result.feature === "rehydrate") return { text: "Sin recarga automática: la imagen queda como tarjeta.", error: false };
            return { text: "Este Rune no ofrece la función necesaria.", error: true };
        case "outside-workspace": return { text: "La imagen debe estar dentro del proyecto.", error: true };
        case "format": return { text: "Formato no compatible: PNG, JPEG, GIF o WebP.", error: true };
        case "locked": return { text: "El tablero está bloqueado: no se puede agregar una imagen.", error: true };
        case "origin": return { text: "El tablero cambió: no se agregó la imagen.", error: true };
        case "closed": return { text: "", quiet: true };
        case "busy": return { text: "Ya hay una imagen en curso.", error: false };
        case "no-image": return { text: "El portapapeles no tiene una imagen.", error: false };
        default: return { text: result.message || "No se pudo agregar la imagen.", error: true };
    }
}

module.exports = { layers, messageFor, screenBox, overlaps, shortPath, TEMP_NOTE };
