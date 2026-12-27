// Text metrics and geometry shared by the model, the SVG painter and the future in-situ
// editor. A note is still stored as one baseline point (p[0]) plus `text`; the optional
// `fontSize` field is in document points. Without it a note paints at the legacy 16 pt and
// every byte of the old SVG stays the same.
"use strict";

let table;
const glyphs=()=>table||(table=require("./glyphs"));

const DEFAULT = 16;
const MIN = 6;
const MAX = 160;

// Sticky note model. A sticky is a card with its own opacity-free paper, a fixed width and
// wrapped lines; it is a different type from the free note (type "text"), which remains one
// baseline point of vector glyphs. All sizes are in document points. The limits are part of
// the model: a card never exceeds maxLines visual lines or maxChars code units, so its height
// (and therefore its bounds, hit area and paint cost) is bounded.
const STICKY = {
    width: 160, minWidth: 80, maxWidth: 480,
    padding: 8,
    fontSize: 14, minFont: 10, maxFont: 32,
    lineHeight: 1.35,
    maxChars: 280, maxLines: 8,
    fill: "#f6d977", ink: "#2a2230", border: "#7a5c14",
};

function finite(value) {
    return typeof value === "number" && Number.isFinite(value);
}

function clamp(value) {
    return Math.min(MAX, Math.max(MIN, value));
}

// A stored size is always bounded. Invalid values fall back to the legacy default instead of
// corrupting the measurement of an old document.
function normalizeSize(value) {
    return finite(value) ? clamp(value) : DEFAULT;
}

function size(o) {
    return normalizeSize(o && o.fontSize);
}

// The editor stores one normalized line: no CR/LF, no controls, no surrounding blanks.
// The 160 code-unit cap matches the legacy Texto path and the MCP text limit.
function normalize(value) {
    if (typeof value !== "string") return "";
    return value
        .replace(/\r\n?/g, " ")
        .replace(/\t/g, "    ")
        .replace(/[\u0000-\u001f\u007f]/g, " ")
        .trim()
        .slice(0, 160);
}

// The exact string the painted outlines are built from. art.js applies the same two
// replacements, so a measured width always matches the ink on the paper.
function painted(value) {
    return String(value == null ? "" : value).replace(/\r\n?/g, " ").replace(/\t/g, "    ");
}

// Width in document points, using the same glyph advances as art.js (spaces advance, a
// missing glyph advances like "?"). This is the single metric used by bounds and the handle.
function advance(value, px = DEFAULT) {
    let units = 0;
    for (const ch of painted(value)) {
        const cp = ch.codePointAt(0);
        if (cp === 32) {
            units += glyphs().chars[32][0];
            continue;
        }
        const glyph = glyphs().chars[cp];
        units += glyph ? glyph[0] : glyphs().chars[63][0];
    }
    return units * normalizeSize(px) / glyphs().em;
}

function width(o) {
    return advance(o && o.text, size(o));
}

// The painted frame in document points: left/top/right and the baseline plus a quarter-em
// descent. The 12 pt minimum keeps an empty or very narrow note reachable.
function frame(o) {
    const px = size(o);
    const point = o && Array.isArray(o.p) && Array.isArray(o.p[0]) ? o.p[0] : [0, 0];
    const x = Number.isFinite(point[0]) ? point[0] : 0;
    const y = Number.isFinite(point[1]) ? point[1] : 0;
    const w = Math.max(12 * px / DEFAULT, width(o));
    return [x, y - px, x + w, y + px / 4];
}

// Resizing fixes the bottom-left corner of the painted frame. The handle is the opposite,
// top-right corner; dragging it scales the font around the fixed anchor. The stored baseline
// moves only as far as needed to keep that corner still.
function anchor(o) {
    const box = frame(o);
    return [box[0], box[3]];
}

function handle(o) {
    const box = frame(o);
    return [box[2], box[1]];
}

// A canonical resized copy: the optional field is absent at 16 pt, and the baseline follows
// the fixed bottom-left corner. Replacing the object (never mutating it) keeps the art cache
// and the committed-document contract intact.
function resized(o, px) {
    const size = normalizeSize(px);
    const box = frame(o);
    const next = {
        ...o,
        p: Array.isArray(o.p) ? o.p.map((point, i) => i === 0 ? [point[0], box[3] - size / 4] : point) : o.p,
    };
    if (size === DEFAULT) delete next.fontSize; else next.fontSize = size;
    return next;
}

// The vertical span of the frame is the font size, so the corner drag measures that span
// instead of projecting onto a long, width-dominated diagonal. All inputs are document
// points, so the same world drag yields the same size at any zoom. A drag onto the anchor
// clamps to the minimum; past the handle grows.
function sizeFromDrag(start, anchorPoint, handlePoint, point) {
    const base = normalizeSize(start);
    const height = anchorPoint[1] - handlePoint[1];
    if (!(height > 1e-9)) return base;
    const span = anchorPoint[1] - point[1];
    if (!Number.isFinite(span)) return base;
    return clamp(base * span / height);
}

// ---------------------------------------------------------------- sticky --
function clampRange(value, min, max) {
    return Math.min(max, Math.max(min, value));
}
function stickySize(o) {
    const value = o && o.fontSize;
    return finite(value) ? clampRange(value, STICKY.minFont, STICKY.maxFont) : STICKY.fontSize;
}
function stickyWidth(o) {
    const value = o && o.w;
    return finite(value) ? clampRange(value, STICKY.minWidth, STICKY.maxWidth) : STICKY.width;
}
function stickyLineHeight(o) {
    return stickySize(o) * STICKY.lineHeight;
}
// The one text form the card wraps and paints: newlines survive, everything else behaves like
// the free note (tabs to spaces, controls to blanks). Never used to mutate a loaded document.
function stickyText(value) {
    return String(value == null ? "" : value)
        .replace(/\r\n?/g, "\n")
        .replace(/\t/g, "    ")
        .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ");
}
// Hard-breaks a word that cannot fit a line, by code point, keeping every character.
function charChunks(word, maxWidth, px) {
    const out = [];
    let buf = "";
    for (const ch of word) {
        const next = buf + ch;
        if (buf && advance(next, px) > maxWidth) {
            out.push(buf);
            buf = ch;
        } else buf = next;
    }
    if (buf) out.push(buf);
    return out;
}
// Word wrap with a per-line pixel width. Explicit newlines start a new line; blank paragraphs
// stay blank. This is deterministic and only reads glyph advances, so bounds and paint agree.
function wrapParagraph(line, maxWidth, px) {
    if (!line) return [""];
    const out = [];
    let current = "";
    for (const word of line.split(" ").filter(Boolean)) {
        const chunks = advance(word, px) > maxWidth ? charChunks(word, maxWidth, px) : [word];
        for (const chunk of chunks) {
            if (!current) current = chunk;
            else if (advance(current + " " + chunk, px) <= maxWidth) current += " " + chunk;
            else { out.push(current); current = chunk; }
        }
    }
    out.push(current);
    return out;
}
function wrapText(text, maxWidth, px) {
    const out = [];
    for (const line of text.split("\n")) out.push(...wrapParagraph(line, maxWidth, px));
    return out;
}
// Returns the normalized text or null. Over the character/line limit is rejected instead of
// silently truncated: the editor can show a clear limit and never lose what the person wrote.
function normalizeSticky(value, options) {
    if (typeof value !== "string") return null;
    const width = clampRange(options && finite(options.width) ? options.width : STICKY.width, STICKY.minWidth, STICKY.maxWidth);
    const px = clampRange(options && finite(options.fontSize) ? options.fontSize : STICKY.fontSize, STICKY.minFont, STICKY.maxFont);
    let text = stickyText(value)
        .split("\n")
        .map((line) => line.replace(/^ +| +$/g, ""))
        .join("\n")
        .replace(/^\n+|\n+$/g, "");
    if (!text.trim()) return null;
    if (text.length > STICKY.maxChars) return null;
    const lines = wrapText(text, width - 2 * STICKY.padding, px);
    if (lines.length > STICKY.maxLines) return null;
    return text;
}
// Pure geometry shared by bounds, hit, eraser, lasso and paint. The card is opaque paper with a
// fixed width; its height follows the number of wrapped lines, so it is bounded by maxLines.
function stickyLayout(o) {
    const px = stickySize(o), width = stickyWidth(o), padding = STICKY.padding;
    const lineHeight = px * STICKY.lineHeight;
    let lines = wrapText(stickyText(o && o.text), width - 2 * padding, px);
    if (lines.length > STICKY.maxLines) lines = lines.slice(0, STICKY.maxLines);
    if (!lines.length) lines = [""];
    const point = o && Array.isArray(o.p) && Array.isArray(o.p[0]) ? o.p[0] : [0, 0];
    const x = finite(point[0]) ? point[0] : 0, y = finite(point[1]) ? point[1] : 0;
    const height = 2 * padding + lines.length * lineHeight;
    return { lines, width, height, padding, lineHeight, fontSize: px, frame: [x, y, x + width, y + height] };
}
function stickyFrame(o) {
    return stickyLayout(o).frame;
}

module.exports = {
    DEFAULT, MIN, MAX, STICKY,
    normalizeSize, size, normalize, painted, advance, width, frame, anchor, handle, resized, sizeFromDrag,
    stickySize, stickyWidth, stickyLineHeight, stickyText, normalizeSticky, wrapText, stickyLayout, stickyFrame,
};
