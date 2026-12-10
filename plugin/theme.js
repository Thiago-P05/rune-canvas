// Shared light/dark palettes and the host-theme reader for both panels.
//
// Dark is the Canvas paper (#100c10 with subtle dots); light is a real white. The host scheme
// comes from the documented Theme service (IsDark / Changed), which a 1.14 host may not
// expose: every read is guarded, then falls back to view.dark (contract 1.15, optional) and
// finally to dark, so nothing here is a requirement of the plugin contract.
"use strict";

// Diagram accents. Light tones are darkened until text in the tone reads on a tinted card.
const tones = {
  dark: {
    teal: "#72d7c4", blue: "#93baff", purple: "#baa7fc", green: "#a4d58f", amber: "#edc47d",
    orange: "#f5af85", red: "#ef979e", pink: "#e9a4ca", gray: "#b2bdcc", cyan: "#91d9e7", yellow: "#e8d990",
  },
  light: {
    teal: "#0a7565", blue: "#2f5fd0", purple: "#6b4bd0", green: "#38721a", amber: "#8a5900",
    orange: "#a54a0a", red: "#c0313f", pink: "#b02e7c", gray: "#5b6572", cyan: "#08708a", yellow: "#7a6200",
  },
};

// Everything the architecture SVG paints besides the accent tones.
const diagram = {
  dark: {
    paper: "#100c10", dots: "#3b3039", card: "#1d171d", shadow: "#0a070a", shadowOpacity: 1,
    tint: ".12", groupFill: ".07", tagFill: ".18", title: "#f6eff5", desc: "#d9cdd6", glyph: "#16101a",
    select: "#fff0fa", pill: "#191319", pillStroke: "#463645", pillText: "#ece3ea",
    miniFill: "#161116", miniStroke: "#463645", miniEdge: "#5d4a5b", miniSelect: "#ffffff", miniView: "#e6d9e2",
  },
  light: {
    paper: "#ffffff", dots: "#ddd6e0", card: "#ffffff", shadow: "#2a1f33", shadowOpacity: ".1",
    tint: ".09", groupFill: ".06", tagFill: ".1", title: "#16111a", desc: "#4d4453", glyph: "#ffffff",
    select: "#16111a", pill: "#ffffff", pillStroke: "#cdc4d1", pillText: "#2a2230",
    miniFill: "#f6f3f7", miniStroke: "#cdc4d1", miniEdge: "#a79fae", miniSelect: "#16111a", miniView: "#3a3040",
  },
};

// Rune UI chrome drawn with literal colors (text, floating cards). Host buttons follow the
// host's own theme and need nothing here.
const chrome = {
  dark: {
    paper: "#100c10", bar: "#161116", card: "#261e26", rim: "#463645", ink: "#f6eff5", muted: "#bfb0bc",
    faint: "#8f7f8c", chip: "#2e252c", chipOn: "#5c3b52", chipRim: "#554451", chipOnRim: "#efb4d6",
    chipHover: "#3a2d37", error: "#ffb4a4", scrim: "#100c10",
  },
  light: {
    paper: "#ffffff", bar: "#ffffff", card: "#ffffff", rim: "#d6ccd9", ink: "#16111a", muted: "#5d5363",
    faint: "#7a707f", chip: "#f3eff5", chipOn: "#f3d9e8", chipRim: "#cbc1cf", chipOnRim: "#a8286f",
    chipHover: "#e9e3ec", error: "#b3261e", scrim: "#ffffff",
  },
};

// Canvas ink as stored (dark-paper values) -> the value painted on white. Documents are never
// rewritten: the map is applied at paint time only.
const canvasInk = {
  // strokes: malva, marfil, menta (the agent's palette) and four more for hand drawing
  "#e6a5cc": "#b4337f", "#f7edde": "#2a2230", "#97c9bc": "#1b7a68",
  "#93baff": "#2f5fd0", "#edc47d": "#946000", "#f08a8a": "#c0313f", "#a4d58f": "#3d7a1c",
  // fills: ciruela, pino, then azul, ocre, granate
  "#69435e": "#f1cfe4", "#3b635d": "#cbe8df",
  "#3b4f7a": "#d3def7", "#6e5a2a": "#f3e3b8", "#6b3a3f": "#f6cdd0",
};
const canvas = {
  dark: { paper: "#100c10", dots: "#3b3039", select: "#ffd4ef", guide: "#ffffff" },
  light: { paper: "#ffffff", dots: "#ddd6e0", select: "#a8286f", guide: "#16111a" },
};
function ink(color, dark) {
  if (dark || typeof color !== "string") return color;
  return Object.prototype.hasOwnProperty.call(canvasInk, color) ? canvasInk[color] : color;
}

const pick = (table, dark) => (dark ? table.dark : table.light);

// ---------------------------------------------------------------- contrast --

function luminance(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function mix(a, b, t) {
  return "#" + [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * t +
    parseInt(b.slice(i, i + 2), 16) * (1 - t)).toString(16).padStart(2, "0")).join("");
}
function contrast(a, b) {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

// ------------------------------------------------------------ host scheme --

/**
 * Reads the host scheme. `dark(view)` never throws: Theme.IsDark() when the service exists,
 * else `view.dark` when a 1.15+ host provides it, else dark (the plugin's original look).
 * `onChange` runs when Theme.Changed fires (a no-op on hosts without that signal).
 */
function watch(ctx, onChange) {
  let service = null;
  try { service = ctx.GetService("Theme") || null; } catch (_) { service = null; }
  try {
    if (service && service.Changed && typeof service.Changed.Connect === "function" && onChange) {
      service.Changed.Connect(() => { try { onChange(); } catch (_) { /* a render will pick it up */ } });
    }
  } catch (_) { /* the scheme is also re-read on every render */ }
  function dark(view) {
    try {
      if (service && typeof service.IsDark === "function") {
        const value = service.IsDark();
        if (typeof value === "boolean") return value;
      }
    } catch (_) { /* fall through */ }
    if (view && typeof view.dark === "boolean") return view.dark;
    return true;
  }
  return { dark, available: () => !!(service && typeof service.IsDark === "function") };
}

module.exports = { tones, diagram, chrome, canvas, canvasInk, ink, pick, watch, contrast, mix, luminance };
