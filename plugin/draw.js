// canvas_draw: typed shapes appended to the existing drawing in one undoable batch.
// Everything here is pure: build() and apply() validate the whole payload before touching
// state, so a rejected batch never mutates the document, history or Store.
const m = require("./model");
let table;
const glyphs=()=>table||(table=require("./glyphs"));

const LIMITS = {
    items: 32,
    points: 512,
    batchPoints: 2048,
    text: 160,
    batchText: 400,
    doc: 1000,
    coord: 1e7,
};
const MARGIN = 14; // screen points kept clear at every edge
const EPS = 0.25;
const INK = { malva: "#e6a5cc", marfil: "#f7edde", menta: "#97c9bc" };
const FILL = { none: "none", malva: "#e6a5cc", marfil: "#f7edde", menta: "#97c9bc", ciruela: "#69435e", pino: "#3b635d" };
const WIDTHS = [1, 3, 6];
const OPACITIES = [.35, .65, 1];
const TYPES = ["ellipse", "rect", "pen", "line", "arrow", "text"];
const COMMON = ["type", "ink", "fill", "width", "opacity"];
const KEYS = {
    ellipse: ["x", "y", "rx", "ry"],
    rect: ["x", "y", "w", "h"],
    pen: ["points"],
    line: ["points"],
    arrow: ["points"],
    text: ["x", "y", "text"],
};

function fail(path, message) {
    throw new Error("canvas_draw: " + path + ": " + message);
}
function plain(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}
function object(value, path, allowed) {
    if (!plain(value)) fail(path, "expected an object");
    for (const key of Object.keys(value)) {
        if (!allowed.includes(key)) fail(path + "." + key, "unsupported key");
    }
    return value;
}
function number(value, path, min, max) {
    if (typeof value !== "number" || !Number.isFinite(value)) fail(path, "expected a finite number");
    if (value < min || value > max) fail(path, "expected a number from " + min + " to " + max);
    return value;
}
function text(value, path) {
    if (typeof value !== "string") fail(path, "expected a string");
    return value;
}
function choice(value, path, labels, values) {
    for (let i = 0; i < values.length; i++) {
        if (value === values[i]) return labels[i];
    }
    fail(path, "expected one of " + labels.join(", "));
}

function palette(raw, path) {
    const ink = raw.ink === undefined ? "malva" : choice(raw.ink, path + ".ink", Object.keys(INK), Object.keys(INK));
    const fill = raw.fill === undefined ? "none" : choice(raw.fill, path + ".fill", Object.keys(FILL), Object.keys(FILL));
    const width = raw.width === undefined ? 3 : Number(choice(raw.width, path + ".width", WIDTHS.map(String), WIDTHS));
    const opacity = raw.opacity === undefined ? 1 : Number(choice(raw.opacity, path + ".opacity", OPACITIES.map(String), OPACITIES));
    return { ink: INK[ink], fill: FILL[fill], width, opacity };
}

function frame(view) {
    if (!plain(view)) fail("viewport", "expected an object");
    const w = number(view.w, "viewport.w", 1, 100000);
    const h = number(view.h, "viewport.h", 1, 100000);
    const zoom = number(view.zoom, "viewport.zoom", .25, 4);
    number(view.x, "viewport.x", -1e7, 1e7);
    number(view.y, "viewport.y", -1e7, 1e7);
    const innerW = w - 2 * MARGIN, innerH = h - 2 * MARGIN;
    if (innerW < 4 || innerH < 4) fail("viewport", "too small to place a shape");
    return { w, h, zoom, x: view.x, y: view.y, innerW, innerH, short: Math.min(innerW, innerH) };
}
function screen(f, nx, ny, path) {
    number(nx, path + ".x", 0, 1);
    number(ny, path + ".y", 0, 1);
    return [MARGIN + nx * f.innerW, MARGIN + ny * f.innerH];
}
function doc(f, sx, sy, path) {
    const x = (sx - f.x) / f.zoom, y = (sy - f.y) / f.zoom;
    if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > LIMITS.coord || Math.abs(y) > LIMITS.coord) {
        fail(path, "the drawing point is outside the supported range");
    }
    return [x, y];
}
function fit(f, box, path) {
    if (box[2] - box[0] < .5 || box[3] - box[1] < .5) fail(path, "the shape is too small");
    if (box[0] < MARGIN - EPS || box[1] < MARGIN - EPS || box[2] > f.w - MARGIN + EPS || box[3] > f.h - MARGIN + EPS) {
        fail(path, "the shape would leave the visible canvas; use smaller sizes or positions inside 0..1");
    }
}
function utf8(value) {
    let n = 0;
    for (const ch of value) {
        const cp = ch.codePointAt(0);
        n += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    }
    return n;
}
function advance(value) {
    let units = 0;
    for (const ch of value) {
        const cp = ch.codePointAt(0);
        if (cp === 32) { units += glyphs().chars[32][0]; continue; }
        const g = glyphs().chars[cp];
        units += g ? g[0] : glyphs().chars[63][0];
    }
    return units * 16 / glyphs().em; // document points at the note's fixed 16 pt size
}

function shape(raw, path, f) {
    const type = raw.type;
    const style = palette(raw, path);
    if (type === "ellipse" || type === "rect") {
        const c = screen(f, raw.x, raw.y, path);
        const halfW = (type === "ellipse" ? raw.rx : raw.w / 2) * f.short;
        const halfH = (type === "ellipse" ? raw.ry : raw.h / 2) * f.short;
        const box = [c[0] - halfW, c[1] - halfH, c[0] + halfW, c[1] + halfH];
        fit(f, box, path);
        return {
            type,
            p: [doc(f, box[0], box[1], path), doc(f, box[2], box[3], path)],
            ink: style.ink, fill: style.fill, width: style.width, opacity: style.opacity,
        };
    }
    if (type === "text") {
        if (typeof raw.text !== "string") fail(path + ".text", "expected a string");
        const value = raw.text;
        if (!value.trim()) fail(path + ".text", "expected non-blank text");
        if (/[\u0000-\u001f\u007f]/.test(value)) fail(path + ".text", "line breaks and control characters are not supported");
        const points = [...value];
        if (points.length > LIMITS.text) fail(path + ".text", "at most " + LIMITS.text + " characters");
        if (utf8(value) > 512) fail(path + ".text", "at most 512 UTF-8 bytes");
        for (const ch of value) {
            const cp = ch.codePointAt(0);
            if (cp !== 32 && (!glyphs().chars[cp] || !glyphs().chars[cp][1])) {
                fail(path + ".text", "the canvas has no glyph for " + JSON.stringify(ch));
            }
        }
        const p = screen(f, raw.x, raw.y, path);
        const w = advance(value) * f.zoom;
        if (p[0] < MARGIN - EPS || p[0] + w > f.w - MARGIN + EPS) fail(path + ".text", "the text would leave the visible canvas horizontally");
        if (p[1] - 16 * f.zoom < MARGIN - EPS || p[1] + 4 * f.zoom > f.h - MARGIN + EPS) fail(path + ".text", "the text would leave the visible canvas vertically");
        return { type: "text", p: [doc(f, p[0], p[1], path)], text: value, ink: style.ink, fill: "none", width: 1, opacity: style.opacity };
    }
    // pen, line, arrow
    const list = raw.points;
    if (!Array.isArray(list)) fail(path + ".points", "expected an array of points");
    if (list.length < 2) fail(path + ".points", "expected at least 2 points");
    if (list.length > LIMITS.points) fail(path + ".points", "at most " + LIMITS.points + " points");
    if (type !== "pen" && list.length !== 2) fail(path + ".points", "expected exactly 2 points");
    const p = list.map((point, i) => {
        const at = path + ".points[" + i + "]";
        object(point, at, ["x", "y"]);
        return screen(f, point.x, point.y, at);
    });
    return {
        type,
        p: p.map((v) => doc(f, v[0], v[1], path + ".points")),
        ink: style.ink, fill: "none", width: style.width, opacity: style.opacity,
    };
}

function build(view, payload) {
    const f = frame(view);
    object(payload, "payload", ["items"]);
    const list = payload.items;
    if (!Array.isArray(list) || list.length < 1 || list.length > LIMITS.items) {
        fail("items", "expected an array of 1 to " + LIMITS.items + " shapes");
    }
    const items = [];
    let points = 0, chars = 0;
    list.forEach((raw, i) => {
        const path = "items[" + i + "]";
        if (!plain(raw)) fail(path, "expected an object");
        if (!TYPES.includes(raw.type)) fail(path + ".type", "expected one of " + TYPES.join(", "));
        const allowed = raw.type === "ellipse" || raw.type === "rect" ? COMMON : COMMON.filter((k) => k !== "fill");
        object(raw, path, allowed.concat(KEYS[raw.type]));
        const item = shape(raw, path, f);
        if (item.type === "pen" || item.type === "line" || item.type === "arrow") points += item.p.length;
        if (item.type === "text") chars += [...item.text].length;
        if (points > LIMITS.batchPoints) fail(path + ".points", "the batch exceeds " + LIMITS.batchPoints + " points");
        if (chars > LIMITS.batchText) fail(path + ".text", "the batch exceeds " + LIMITS.batchText + " characters");
        items.push(item);
    });
    return { items, points, chars, viewport: { width: f.w, height: f.h, zoom: f.zoom, pan: [f.x, f.y] } };
}

function bounds(items) {
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    for (const item of items) {
        const [a, c, d, e] = m.bounds(item);
        l = Math.min(l, a); t = Math.min(t, c); r = Math.max(r, d); b = Math.max(b, e);
    }
    return [l, t, r, b];
}

// Validates and appends in one commit: one undo step, no partial batches.
function apply(s, view, payload) {
    if (!plain(s) || !Array.isArray(s.doc)) fail("state", "no canvas state");
    if (s.drag) fail("state", "a manual gesture is in progress; release the pointer and call again");
    const built = build(view, payload);
    if (s.doc.length + built.items.length > LIMITS.doc) {
        fail("items", "the canvas would exceed " + LIMITS.doc + " elements");
    }
    m.commit(s, s.doc.concat(built.items));
    return { added: built.items.length, total: s.doc.length, bounds: bounds(built.items), viewport: built.viewport };
}

// The panel the call may touch: open, on screen, and for the session that called.
function destination(panel, context) {
    if (!plain(panel) || panel.open !== true) {
        fail("panel", "Canvas is not open. Open it with /canvas (or + → Canvas), then call again. Nothing was drawn");
    }
    if (panel.state !== "visible") {
        fail("panel", "the Canvas panel is not on screen for this session. Open it with /canvas, then call again. Nothing was drawn");
    }
    const sid = context && context.sessionId;
    const dir = context && context.directory;
    if (typeof sid !== "string" || !sid) fail("context", "the call has no sessionId");
    if (typeof dir !== "string") fail("context", "the call has no directory");
    if (panel.sessionId !== sid) {
        fail("destination", "the call came from session " + sid + " but the Canvas panel shows " + (panel.sessionId || "another session") + ". Nothing was drawn");
    }
    if (panel.key !== m.key(dir, sid)) {
        fail("destination", "the call's workspace does not match the Canvas panel's. Nothing was drawn");
    }
    return { sessionId: sid, directory: dir };
}

// Same document, ignoring object key order (Store.SessionValue round-trips keys sorted).
// Arrays keep their order, so z-order and point order still matter.
function sameDoc(a, b) {
    if (a === b) return true;
    if (Array.isArray(a) || Array.isArray(b)) {
        if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) if (!sameDoc(a[i], b[i])) return false;
        return true;
    }
    if (a && b && typeof a === "object" && typeof b === "object") {
        const left = Object.keys(a), right = Object.keys(b);
        if (left.length !== right.length) return false;
        left.sort(); right.sort();
        for (let i = 0; i < left.length; i++) {
            if (left[i] !== right[i] || !sameDoc(a[left[i]], b[right[i]])) return false;
        }
        return true;
    }
    return false;
}

function schema() {
    const point = {
        type: "object", additionalProperties: false, required: ["x", "y"],
        properties: {
            x: { type: "number", minimum: 0, maximum: 1, description: "Horizontal position: 0 at the left edge, 1 at the right." },
            y: { type: "number", minimum: 0, maximum: 1, description: "Vertical position: 0 at the top edge, 1 at the bottom." },
        },
    };
    const item = {
        type: "object", additionalProperties: false, required: ["type"],
        properties: {
            type: { type: "string", enum: TYPES, description: "Primitive to append." },
            x: { type: "number", minimum: 0, maximum: 1, description: "Center x for ellipse/rect; left x for text. Fractions of the visible canvas." },
            y: { type: "number", minimum: 0, maximum: 1, description: "Center y for ellipse/rect; baseline y for text. Fractions of the visible canvas." },
            rx: { type: "number", exclusiveMinimum: 0, maximum: 1, description: "Ellipse horizontal radius as a fraction of the canvas's shorter side." },
            ry: { type: "number", exclusiveMinimum: 0, maximum: 1, description: "Ellipse vertical radius as a fraction of the canvas's shorter side. rx = ry draws a circle." },
            w: { type: "number", exclusiveMinimum: 0, maximum: 1, description: "Rectangle width as a fraction of the canvas's shorter side." },
            h: { type: "number", exclusiveMinimum: 0, maximum: 1, description: "Rectangle height as a fraction of the canvas's shorter side." },
            points: { type: "array", minItems: 2, maxItems: LIMITS.points, items: point, description: "Pen path (2..512 points) or line/arrow endpoints (exactly 2)." },
            text: { type: "string", minLength: 1, maxLength: LIMITS.text, description: "One line of text to draw as vector outlines." },
            ink: { type: "string", enum: Object.keys(INK), description: "Stroke color. Default malva." },
            fill: { type: "string", enum: Object.keys(FILL), description: "Interior color for ellipse/rect. Default none." },
            width: { type: "integer", enum: WIDTHS, description: "Stroke width in points. Default 3." },
            opacity: { type: "number", enum: OPACITIES, description: "Opacity. Default 1." },
        },
    };
    return {
        type: "object", additionalProperties: false, required: ["items"],
        properties: {
            items: {
                type: "array", minItems: 1, maxItems: LIMITS.items, items: item,
                description: "Shapes appended in order, bottom to top. Coordinates are fractions of the visible canvas; the margins and the current pan/zoom are honored. The whole batch is one undo step.",
            },
        },
    };
}

module.exports = { schema, build, apply, destination, bounds, sameDoc, limits: LIMITS, margin: MARGIN, ink: INK, fill: FILL };
