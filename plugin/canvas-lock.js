// Per-board read-only flag for the free Canvas.
//
// Production (no options) persists it in Store.SessionValue("canvasLocks", false), keyed by the
// same board key as drawings, and reads it at every render and every write. The Store is
// acquired lazily on the first render so the plugin's setup keeps registering only the stores
// it had before; the manifest entry is documentation, not a requirement (the host keeps every
// store in memory before setup, declared or not).
//
// Fixtures may override the whole feature:
//   options.locked(): boolean        external read-only state (the Store is never touched)
//   options.onToggleLock(): void     external toggle; with `locked` it owns the state
//   options.lock === false           no lock, no button, no gate
// A fixture that supplies only `onToggleLock` gets a local in-memory state plus its callback.
//
// The Store.Changed subscription only refreshes this panel when the event names its board on
// the server/session/directory it rendered; a write for another board or another server is
// ignored. `toggle()` repeats the same guard before Set, so a stale panel can never lock or
// unlock someone else's board. Nothing here unlocks from the agent: the MCP spec has no lock
// input and the module is only reachable from the panel's button.
"use strict";
const m = require("./model");

function createLock(ctx, options, board, refresh) {
    const opts = options || {};
    if (opts.lock === false) return null;

    const externalValue = typeof opts.locked === "function";
    const externalToggle = typeof opts.onToggleLock === "function";
    const useStore = !externalValue && !externalToggle;

    let store = null;
    let resolved = false;
    const memory = new Map();   // per-board fallback when the host has no Store handle
    let connection = null;

    function handle(id) {
        const b = board();
        if (!b || !b.open || !b.key || id !== b.key) return;
        if (b.server !== b.renderedServer) return;
        if (id !== m.key(b.directory, b.sessionId)) return;
        refresh();
    }

    function getStore() {
        if (!useStore) return null;
        if (resolved) return store;
        resolved = true;
        try {
            const service = ctx.GetService("Store");
            store = service ? service.SessionValue("canvasLocks", false) : null;
        } catch (_) {
            store = null;
        }
        if (store && store.Changed && typeof store.Changed.Connect === "function") {
            try { connection = store.Changed.Connect(handle); } catch (_) { connection = null; }
        }
        return store;
    }

    function value() {
        if (externalValue) return !!opts.locked();
        const s = getStore();
        const b = board();
        if (!s) return !!(b && memory.get(b.key || ""));
        if (!b || !b.key) return false;
        return !!s.Get(b.key);
    }

    // The stored lock of any board, for a call that writes without the panel on screen.
    function stored(key) {
        if (externalValue) return !!opts.locked();
        const s = getStore();
        return s ? !!s.Get(key) : !!memory.get(key || "");
    }

    function available() {
        if (externalToggle) return true;
        if (!useStore) return false;
        // Acquire the handle (and subscribe) here; a host that refuses the undeclared store still
        // gets a working in-memory lock until the manifest lands, instead of a hidden control.
        getStore();
        return true;
    }

    // `next` is the state the rendered button offered (!locked). Using it instead of flipping
    // the Store value means a lock/unlock from another window between render and click still
    // follows the user's visible intent and never toggles the opposite way.
    function toggle(next) {
        const want = typeof next === "boolean" ? next : !value();
        if (externalToggle) {
            opts.onToggleLock();
            if (!externalValue) {
                const current = board();
                memory.set(current && current.key ? current.key : "", want);
            }
            return;
        }
        const s = getStore();
        const b = board();
        if (!b || !b.open || !b.key) {
            memory.set(b && b.key ? b.key : "", want);
            return;
        }
        // The rendered board must still be the one on screen, on the same server, session and
        // directory. Otherwise this click belongs to another board and does nothing.
        if (b.server !== b.renderedServer) return;
        if (b.key !== m.key(b.directory, b.sessionId)) return;
        if (!s) {
            memory.set(b.key, want);
            return;
        }
        try {
            s.Set(b.key, want);
        } catch (_) {
            // A failed Store write must not turn into a half-toggled gesture: the next render
            // reads the stored value and stays where it was.
        }
    }

    return {
        value,
        stored,
        available,
        toggle,
        get connection() { return connection; },
        get persistent() { return useStore && !!getStore(); },
        dispose() {
            if (connection && typeof connection.Disconnect === "function") connection.Disconnect();
            connection = null;
        },
    };
}

module.exports = createLock;
