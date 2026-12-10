// Brush samples for the "Pincel" selector. A sample is not a drawing of a brush: it is a real
// stroke (the same object the pen tool commits) painted by the same painter (art.sample ->
// buildShape), at the width the next stroke will have. So Mono / Pluma / Plumín in the chip
// are exactly what the drag will leave on the paper: uniform, a pointed tail, a nib that
// follows the direction. Pure; only `createSamples` touches the host (Images).
"use strict";

const art = require("./art");
const S = require("./canvas-style");

const W = 54, H = 22;
const MAX_WIDTH = 6;   // a chip is 22 pt tall; the ratio between brushes is what matters

// A rising-then-falling wave: the nib axis is thick going up-right and thin going down-right,
// the pen body is thick in the middle and pointed at the end, mono stays one width.
function route(w = W, h = H) {
    const pts = [], n = 40, left = 7, right = w - 7, amp = Math.min(6, h / 2 - 5);
    for (let i = 0; i <= n; i++) {
        const t = i / n;
        pts.push([Math.round((left + (right - left) * t) * 100) / 100,
            Math.round((h / 2 - amp * Math.sin(t * Math.PI * 2)) * 100) / 100]);
    }
    return pts;
}

function strokeWidth(width) {
    return Math.max(1, Math.min(MAX_WIDTH, typeof width === "number" && Number.isFinite(width) ? width : S.DEFAULTS.width));
}

// The exact object a drag would commit for this brush at this width, in chip coordinates.
function penObject(mode, ink, width) {
    return { type: "pen", p: route(), ink, width: strokeWidth(width), opacity: 1, penMode: mode };
}

function penSvg(mode, ink, width, dark) {
    return art.sample(penObject(mode, ink, width), W, H, dark);
}

function createSamples(images) {
    const cache = new Map(), MAX = 48;
    function release() {
        for (const id of cache.values()) if (id !== null && id !== undefined) images.Release(id);
        cache.clear();
    }
    function image(mode, ink, width, dark) {
        const key = [mode, ink, strokeWidth(width), dark ? "d" : "l"].join("|");
        if (!cache.has(key)) {
            if (cache.size >= MAX) release();
            cache.set(key, images.FromSvg(penSvg(mode, ink, width, dark)));
        }
        return cache.get(key);
    }
    return { image, release, size: () => cache.size };
}

module.exports = { W, H, MAX_WIDTH, route, penObject, penSvg, strokeWidth, createSamples };
