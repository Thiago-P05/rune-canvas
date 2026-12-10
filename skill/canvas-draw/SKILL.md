---
name: canvas-draw
description: "Trigger: dibujar, carita, pizarra, diagrama. Draw one atomic batch on Rune's own side Canvas panel; never the in-chat Canvas or Computer Use."
license: Apache-2.0
metadata:
  author: "aigrowth"
  version: "1.0"
---

# Canvas Draw

## Activation Contract

Use only for a drawing or simple diagram on Rune's own **`rune-canvas`** side panel (plugin `rune-canvas` 0.8.1). Triggers: "dibujá", "carita", "pizarra", "diagrama" for that panel. Never for in-message Canvas/GenUI, Computer Use, screenshots or a database; no fallback.

## Hard Rules

- Discover the callable first: declared `canvas_draw`, expected `tools.rune.canvas_draw` (derived, not proven live); unprefixed also valid. Never invent a name, path or API.
- `ok: true` with `added > 0` proves application, not visual verification.
- Append only: never delete, move or redraw existing ink. One call per drawing; a batch is one undo step.
- The panel must be visible for this session; if not, ask for `/canvas`; do not open it yourself.
- If the board is **locked** (`canvas_draw: locked: ... read-only`), stop. Never unlock, toggle the lock, retry automatically, or switch panel. Ask the person to unlock it with the Canvas panel's lock button, then retry only after they confirm.
- If unlisted, ask for `/canvas` and a reload/approve only if Rune requests it, then retry. Still absent: report `canvas_draw` unavailable (plugin or transport may be missing) and stop; never fall back to chat, GenUI, Computer Use or DB.
- Send only `{items:[...]}`: 1–32 closed objects, normalized 0..1, documented palette; no SVG, paths, URLs, files or session selectors.

## Decision Gates

| Situation | Action |
|---|---|
| Tool listed | Ensure the panel is visible; draw |
| Tool unlisted | `/canvas`; reload/approve only if Rune asks; retry; else report unavailable |
| `panel` / `destination` error | Ask for `/canvas`, then retry once |
| `locked` / read-only | Stop; ask the person to unlock in the Canvas panel; never unlock, fallback or auto-retry |
| Explicit rejection, zero changes | Fix items; retry once |
| Timeout / ambiguous | Don't resend (may duplicate); inspect visible result, then report |
| `canvas_draw: store: ... changed in another window` | Wait for the visible update; at most one explicit retry; never overwrite drawings |
| `ok` | Applied; visually verified only if seen |
| `ok` but wrong | Report; ask before another batch, which only appends |
| Unsure which Canvas | Ask; never target the in-chat Canvas |

## Execution Steps

1. Search the catalog for `canvas_draw`; note the exact callable.
2. Confirm the panel is visible; otherwise ask for `/canvas` and wait.
3. Build one `{items}` batch: positions as fractions of the visible panel, shapes inside the 14 pt margin, bottom-to-top order. Start from `assets/happy-face.json` for a centered face (head + two filled eyes + smile); it fits 350–800 pt wide panels.
4. Call once; read `ok`, `added`, `total`, `rev`. Retry only an explicit zero-change rejection (once, after fixing), or the store-change error once its update is visible. Never resend after timeout or ambiguity.
5. Separate applied (`ok/added`) from visually verified (screenshot or the person confirms).

## Output Contract

Return: callable, items, `ok/added/total`, applied vs visually verified, blocks.

## References

- `assets/happy-face.json` — schema-valid, one-batch centered face example.
