// Keep the current picture while the next one decodes. Keep one retired picture until
// the next promotion: Rune can still be painting the previous surface tree when JS
// prepares the next one. Releasing its image in that same render is too early.
function frames(images) {
    let image = null, version = "", pending = null, pendingVersion = "", failedVersion = "";
    let retired = null;
    const status = id => images.State(id).status;
    const loaded = id => { const s = status(id); return s === "loaded" || s === "ready"; };
    const failed = id => { const s = status(id); return s === "failed" || s === "missing"; };
    function releaseReady() { if (image !== null) images.Release(image); image = null; version = ""; }
    function releasePending() { if (pending !== null) images.Release(pending); pending = null; pendingVersion = ""; }
    function releaseRetired() { if (retired !== null) images.Release(retired); retired = null; }
    function reset() { releaseReady(); releasePending(); releaseRetired(); failedVersion = ""; }
    function pick(want, make) {
        const displayed = image;
        function promote() {
            // A pending frame can finish and the replacement can decode synchronously in
            // this same render. That intermediate handle was never published to Rune.
            if (image !== null && image !== displayed) images.Release(image);
            image = pending; version = pendingVersion;
            pending = null; pendingVersion = "";
        }
        if (pending !== null && loaded(pending)) promote();
        else if (pending !== null && failed(pending)) {
            const bad = pendingVersion;
            releasePending();
            failedVersion = bad;
        }
        if (version !== want && pending === null && failedVersion !== want) {
            const next = make();
            if (next === null || next === undefined) failedVersion = want;
            else {
                pending = next; pendingVersion = want;
                // A headless host settles SVG decoding inside FromSvg; show it in this render.
                if (loaded(next)) promote();
                else if (failed(next)) { releasePending(); failedVersion = want; }
            }
        }
        if (image !== displayed && displayed !== null) {
            releaseRetired();
            retired = displayed;
        }
        return image;
    }
    return {
        pick, reset,
        get previous() { return retired; },
        get image() { return image; },
        get version() { return version; },
        get pending() { return pending; },
        get pendingVersion() { return pendingVersion; },
    };
}
module.exports={frames};
