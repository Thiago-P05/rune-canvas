// Optional hand-drawing style fields shared by the model, the SVG painter and the panel.
//
// The fields are additive and optional: an object without `penMode`, `lineStyle` or
// `fillStyle` paints exactly as it did before this module existed, so old documents (and the
// golden hashes) keep their bytes. Only the shape types that can use a field receive it; the
// MCP payload (draw.js) is deliberately untouched and keeps its closed palette.
"use strict";

const T = require("./text");

// The two variable pen modes are document-space silhouettes, never a reading of input speed or
// pressure (the host does not provide either, and uniform sampling made the old speed term a
// constant). "pen" is a body with a pointed tail; "fountain" is a fixed nib axis whose width
// follows the tangent of the sampled path, so the same line drawn in opposite directions has a
// visibly different thickness. max is the painted reach used by hit, eraser and culling.
const PEN = {
    pen: { entry: 1, body: 1.45, tip: .35, head: .08, tail: .22, min: .35, max: 1.45 },
    fountain: { angle: -Math.PI / 4, base: 1, amp: .65, min: .35, max: 1.65 },
};

// A marker is its own tool/category, never a pen: one wide translucent path per stroke. The
// single path is what keeps a self-crossing stroke from darkening at the crossing. Its own
// width/opacity live beside the shared style so the designer can add a dedicated control
// without changing the legacy pen defaults.
const MARKER = { width: 12, minWidth: 4, maxWidth: 48, opacity: .45, minOpacity: .1, maxOpacity: .9 };

// The current drawing style. `ink`, `fill`, `width` and `opacity` are the 0.4.0 defaults;
// the rest are the optional additions.
const DEFAULTS = {
    ink: "#e6a5cc",
    fill: "none",
    width: 3,
    opacity: 1,
    penMode: "monoline",
    lineStyle: "solid",
    fillStyle: "solid",
};

// [id, label]. The ids are stored in documents; the labels are only shown in the inspector.
const PEN_MODES = [["monoline", "Mono"], ["pen", "Pluma"], ["fountain", "Plumín"]];
const LINE_STYLES = [["solid", "Sólido"], ["dashed", "Guiones"], ["dotted", "Puntos"]];
const FILL_STYLES = [["solid", "Sólido"], ["soft", "Suave"], ["hatch", "Trama"]];

// Which shape type accepts each key. The base keys are explicit so a sticky card keeps its
// own paper/ink; a missing key (or null) would mean every type.
const SUPPORT = {
    // A sticky card keeps its own opaque paper and dark ink: the generic stroke controls are
    // not applicable, and the designer exposes stickyFill/stickyWidth/stickyFont instead.
    ink: ["pen", "line", "arrow", "rect", "ellipse", "text", "marker"],
    opacity: ["pen", "line", "arrow", "rect", "ellipse", "text", "marker"],
    width: ["pen", "line", "arrow", "rect", "ellipse", "text", "marker"],
    fill: ["rect", "ellipse"],
    fillStyle: ["rect", "ellipse"],
    penMode: ["pen"],
    lineStyle: ["line", "arrow"],
    markerWidth: ["marker"],
    markerOpacity: ["marker"],
    stickyFill: ["sticky"],
    stickyWidth: ["sticky"],
    stickyFont: ["sticky"],
};

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}
function markerWidth(style) {
    const v = style && style.markerWidth;
    return typeof v === "number" && Number.isFinite(v) ? clamp(v, MARKER.minWidth, MARKER.maxWidth) : MARKER.width;
}
function markerOpacity(style) {
    const v = style && style.markerOpacity;
    return typeof v === "number" && Number.isFinite(v) ? clamp(v, MARKER.minOpacity, MARKER.maxOpacity) : MARKER.opacity;
}
function stickyFill(style) {
    const v = style && style.stickyFill;
    return typeof v === "string" && v ? v : T.STICKY.fill;
}

function supports(type, key) {
    const list = SUPPORT[key];
    return !list || list.includes(type);
}

function value(style, key) {
    return style && style[key] !== undefined ? style[key] : DEFAULTS[key];
}

// Copies only the keys the tool/type can paint. This is what keeps a pen from carrying a
// fill or a line from carrying a brush mode, both in new objects and in style patches.
function shapeStyle(type, style) {
    if (type === "marker") return { ink: style.ink, width: markerWidth(style), opacity: markerOpacity(style) };
    if (type === "sticky") return { ink: T.STICKY.ink, width: 1, opacity: 1, fill: stickyFill(style) };
    const out = { ink: style.ink, width: style.width, opacity: style.opacity };
    if (type === "rect" || type === "ellipse") {
        out.fill = style.fill === undefined ? DEFAULTS.fill : style.fill;
        out.fillStyle = value(style, "fillStyle");
    }
    if (type === "pen") out.penMode = value(style, "penMode");
    if (type === "line" || type === "arrow") out.lineStyle = value(style, "lineStyle");
    return out;
}

module.exports = {
    DEFAULTS, PEN, MARKER, PEN_MODES, LINE_STYLES, FILL_STYLES,
    STICKY: T.STICKY, supports, value, shapeStyle, markerWidth, markerOpacity, stickyFill,
};
