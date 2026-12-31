// The agent does not need the panel open: a call opens it in its own chat and waits until it is
// drawn. If that chat is not on screen the person is never moved: the call is saved on the board
// and the panel opens when they come back to that chat.
"use strict";
module.exports = ({ ctx, layout, servers, panelId, keyOf, current }) => {
    let sessions = null;
    try { sessions = ctx.GetService("Sessions") || null; } catch (_) { sessions = null; }
    const routed = () => { try { return sessions && sessions.Routed ? sessions.Routed() : null; } catch (_) { return null; } };
    const known = (id) => { try { return sessions && sessions.Get ? sessions.Get(id, servers.Current() || undefined) : null; } catch (_) { return null; } };
    const wait = (s) => new Promise((done) => { if (typeof task !== "undefined" && task && task.delay) task.delay(s, done); else setTimeout(done, s * 1000); });
    const later = new Set();
    const slot = (id) => (servers.Current() || "") + "|" + id;
    // The chat a call belongs to. A subagent works in a child session nobody has open: its calls
    // count for the chat that launched it, as long as that chat works in the same folder.
    function chat(context) {
        const sid = context && context.sessionId, directory = context && context.directory;
        const own = { sessionId: sid, directory, onScreen: false, known: !!known(sid) };
        const shown = routed();
        let id = sid;
        for (let hops = 0; id && hops < 8; hops++) {
            const it = known(id);
            if (shown && shown.id === id) {
                if (id === sid) return { ...own, onScreen: true, known: true };
                if (keyOf(shown.directory, id) !== keyOf(directory, sid)) return own;
                return { sessionId: id, directory: shown.directory, onScreen: true, known: true };
            }
            id = it && it.parentId;
        }
        return own;
    }
    const ready = (who) => {
        const p = current();
        return p.open && p.state === "visible" && p.sessionId === who.sessionId;
    };
    async function show(who) {
        if (!who.onScreen) return false;
        layout.OpenPanel(panelId, { sessionId: who.sessionId });
        for (let i = 0; i < 40; i++) {
            if (ready(who)) return true;
            await wait(0.1);
            const shown = routed();
            if (!shown || shown.id !== who.sessionId) return false;
        }
        return ready(who);
    }
    function onReturn(who) { later.add(slot(who.sessionId)); }
    if (sessions && sessions.RoutedChanged && sessions.RoutedChanged.Connect) {
        sessions.RoutedChanged.Connect(() => {
            const shown = routed();
            if (shown && later.delete(slot(shown.id))) layout.OpenPanel(panelId, { sessionId: shown.id });
        });
    }
    // draw: the call on the rendered panel. save: the same call, straight to the stored board.
    function run(args, context, draw, save) {
        const who = chat(context);
        if (ready(who) || (!who.onScreen && !who.known)) return draw(args, context);
        return (async () => {
            if (await show(who)) return draw(args, who);
            const result = save(args, who);
            onReturn(who);
            return result;
        })();
    }
    return { run };
};