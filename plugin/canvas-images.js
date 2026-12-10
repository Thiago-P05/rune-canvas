// canvas-images: session-only image imports for the free Canvas.
//
// Host APIs confirmed against the installed Rune (host reports contract 1.19; this plugin
// declares 1.14):
//   Workspace.PickFileAsync({title, multiple:false, extensions}) -> string[] | null  @1.14
//   Workspace.Relative(path, directory) -> workspace-relative string | null           @1.14
//   Workspace.StatAsync(path) -> {exists,isDir,size,modified}                         @1.14
//   Workspace.ReadBytesAsync(path) -> Uint8Array | null                              @1.15, 32 MiB, workspace-only
//   Images.FromEncoded(bytes) -> ImageId | null                                      PNG, JPEG, GIF, WebP
//   Images.State(image) -> {status:"loading"|"loaded"|"failed", width?, height?}
//   Images.Release(image) -> void
//   System.ClipboardImageAsync() -> {image,width,height} | null                      @1.14, window half, image only
//
// Every host call is an injected callback. A missing callback only disables its flow, so a
// strict 1.14 host can still paste while ReadBytesAsync is feature-detected at call time.
// This module never touches a persistent store, a console, Process, a shell, a URL or the
// network. It does not copy file bytes: they go straight to FromEncoded, and the entry keeps
// only the validated workspace-relative path. A clipboard image has no bytes at all.
//
// Ownership:
//   - An accepted image becomes an in-memory entry with a plugin-local token and the host
//     ImageId. The token is the only identity UI may persist; ImageId and bytes never leave
//     this module except through forRender(), which is for ui.image only and is session-only.
//   - This module owns Release: retain(origin), release(token), releaseAll(), close() and a
//     failed poll() free handles. File bytes are never retained for rehydration.
//   - No timers and no internal polling loop. The caller calls poll(token) from its render
//     while the entry says "loading"; if it never polls, the handle lives until cleanup.
//
// Guards:
//   Every operation receives the caller's origin token (board + session + server, as a
//   stable primitive). It is checked before the first host call and after every await,
//   together with locked(). A guard failure releases anything the operation already
//   created. Entries already handed to the UI stay until retain()/release()/releaseAll()/
//   close(); a lock only stops new work and cancels work in flight, so an image already
//   drawn is not pulled from under the UI.
"use strict";

// The host caps ReadBytesAsync at 32 MiB. The product cap is lower so a decode never
// allocates more than the canvas can use; overrides are clamped to the host cap.
const NATIVE_BYTE_CAP = 32 * 1024 * 1024;
const DEFAULTS = Object.freeze({
    maxBytes: 8 * 1024 * 1024,
    maxSide: 8192,
    maxPixels: 16 * 1024 * 1024,
    extensions: Object.freeze(["png", "jpg", "jpeg", "gif", "webp"]),
});
const PICK_TITLE = "Elegir imagen";

const CODES = Object.freeze({
    busy: "busy",
    origin: "origin",
    locked: "locked",
    closed: "closed",
    cancelled: "cancelled",
    empty: "empty",
    multiple: "multiple",
    outsideWorkspace: "outside-workspace",
    unsupported: "unsupported",
    unreadable: "unreadable",
    tooLarge: "too-large",
    tooManyPixels: "too-many-pixels",
    format: "format",
    decode: "decode",
    noImage: "no-image",
    invalid: "invalid",
    unknown: "unknown",
    host: "host",
});

const MESSAGES = Object.freeze({
    busy: "Ya hay una imagen en curso.",
    origin: "El tablero cambió durante la operación.",
    locked: "El tablero está bloqueado.",
    closed: "El panel se cerró.",
    cancelled: "Selección cancelada.",
    empty: "No se seleccionó ningún archivo.",
    multiple: "Elegí una sola imagen.",
    "outside-workspace": "La imagen debe estar dentro del proyecto.",
    unsupported: "Este Rune no ofrece la función necesaria.",
    unreadable: "No se pudo leer el archivo del proyecto. El host solo lee hasta 32 MiB.",
    "too-large": "La imagen supera el límite de tamaño.",
    "too-many-pixels": "La imagen supera el límite de dimensiones.",
    format: "Formato no compatible: PNG, JPEG, GIF o WebP.",
    decode: "No se pudo decodificar la imagen.",
    "no-image": "El portapapeles no tiene una imagen.",
    invalid: "La imagen no es válida.",
    unknown: "La imagen ya no está disponible.",
    host: "El host rechazó la operación.",
});

function fail(code, extra) {
    const result = { ok: false, code: code, message: MESSAGES[code] || "No se pudo completar la operación." };
    if (extra) {
        const keys = Object.keys(extra);
        for (let i = 0; i < keys.length; i++) result[keys[i]] = extra[keys[i]];
    }
    return result;
}

function callback(value) {
    return typeof value === "function" ? value : null;
}

function finitePositive(value) {
    return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function normalizedExtensions(value) {
    const source = Array.isArray(value) ? value : DEFAULTS.extensions;
    const out = [];
    for (let i = 0; i < source.length; i++) {
        const raw = source[i];
        if (typeof raw !== "string") continue;
        const name = raw.trim().toLowerCase().replace(/^\./, "");
        if (name && out.indexOf(name) < 0) out.push(name);
    }
    return out.length ? out : DEFAULTS.extensions.slice();
}

function extensionOf(path) {
    const base = String(path).replace(/[?#].*$/, "");
    const slash = Math.max(base.lastIndexOf("/"), base.lastIndexOf("\\"));
    const name = base.slice(slash + 1);
    const dot = name.lastIndexOf(".");
    if (dot <= 0 || dot === name.length - 1) return "";
    return name.slice(dot + 1).toLowerCase();
}

// Workspace.Relative already returns "/" between parts and null outside the workspace. This
// second check refuses a wrapper that returns an absolute path, a drive letter, a ".."
// segment or an alternate stream before any read is attempted.
function safeRelative(relative) {
    if (typeof relative !== "string") return null;
    if (!relative || relative.length > 4096) return null;
    if (relative.indexOf("\u0000") >= 0) return null;
    const normalized = relative.replace(/\\/g, "/");
    if (normalized.charAt(0) === "/") return null;
    if (/^[A-Za-z]:/.test(normalized)) return null;
    const parts = normalized.split("/");
    for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        if (!part || part === "." || part === ".." || part.indexOf(":") >= 0) return null;
    }
    return relative;
}

function isBytes(value) {
    if (value instanceof Uint8Array) return true;
    return typeof ArrayBuffer !== "undefined" && ArrayBuffer.isView(value) &&
        value.BYTES_PER_ELEMENT === 1 && typeof value.length === "number";
}

// Only the four formats Images.FromEncoded accepts. The extension filter of the native
// dialog is advisory, so the bytes are checked before decode and never passed on a guess.
function byteFormat(bytes) {
    const n = bytes.length;
    if (n >= 8 &&
        bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
        bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return "png";
    if (n >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
    if (n >= 4 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return "gif";
    if (n >= 12 &&
        bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
        bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return "webp";
    return null;
}

function createImageChannel(options) {
    const opts = options || {};
    if (typeof opts.origin !== "function") {
        throw new TypeError("canvas-images: origin callback is required");
    }

    const pickFile = callback(opts.pickFile);
    const relativePath = callback(opts.relativePath);
    // Optional resolver from a stored relative path back to a host path (the workspace
    // directory). Only used by rehydrate(); without it that flow reports "rehydrate".
    const absolutePath = callback(opts.absolutePath);
    const stat = callback(opts.stat);
    const readBytes = callback(opts.readBytes);
    const fromEncoded = callback(opts.fromEncoded);
    const imageState = callback(opts.imageState);
    const releaseImage = callback(opts.releaseImage);
    const clipboardImage = callback(opts.clipboardImage);
    const notify = callback(opts.onChange);
    const pickTitle = typeof opts.pickTitle === "string" && opts.pickTitle ? opts.pickTitle : PICK_TITLE;

    const rawLimits = opts.limits || {};
    const limits = {
        maxBytes: Math.min(NATIVE_BYTE_CAP, finitePositive(rawLimits.maxBytes) ? rawLimits.maxBytes : DEFAULTS.maxBytes),
        maxSide: finitePositive(rawLimits.maxSide) ? rawLimits.maxSide : DEFAULTS.maxSide,
        maxPixels: finitePositive(rawLimits.maxPixels) ? rawLimits.maxPixels : DEFAULTS.maxPixels,
        extensions: normalizedExtensions(rawLimits.extensions),
    };

    const entries = new Map();
    // FromEncoded may hand back the same ImageId for repeated bytes. Entries share one
    // reference count per handle so releasing one never pulls the image from another.
    const handleRefs = new Map();
    let seq = 0;
    let busy = false;
    let closed = false;

    function currentOrigin() {
        try { return opts.origin(); } catch (_) { return undefined; }
    }

    function isLocked() {
        if (typeof opts.locked !== "function") return false;
        try { return opts.locked() === true; } catch (_) { return true; }
    }

    // `readOnly` is for rehydration only: reading a file the board already references is not an
    // import and is allowed on a locked board. Every other flow keeps the lock gate, and the
    // origin check (which carries the panel epoch) always applies.
    function guard(origin, readOnly) {
        if (closed) return CODES.closed;
        if (origin === null || origin === undefined) return CODES.origin;
        if (currentOrigin() !== origin) return CODES.origin;
        if (!readOnly && isLocked()) return CODES.locked;
        return null;
    }

    function begin(origin, readOnly) {
        if (closed) return CODES.closed;
        if (busy) return CODES.busy;
        const blocked = guard(origin, readOnly);
        if (blocked) return blocked;
        busy = true;
        return null;
    }

    function releaseHandle(image) {
        if (image === null || image === undefined || !releaseImage) return;
        try { releaseImage(image); } catch (_) { /* a failed release must not break cleanup */ }
    }

    function holdHandle(image) {
        if (image === null || image === undefined) return;
        handleRefs.set(image, (handleRefs.get(image) || 0) + 1);
    }

    function dropHandle(image) {
        if (image === null || image === undefined) return;
        const count = handleRefs.get(image);
        if (count === undefined) {
            releaseHandle(image);
            return;
        }
        if (count > 1) {
            handleRefs.set(image, count - 1);
            return;
        }
        handleRefs.delete(image);
        releaseHandle(image);
    }

    function view(entry) {
        return {
            token: entry.token,
            source: entry.source,
            path: entry.path,
            width: entry.width,
            height: entry.height,
            status: entry.status,
        };
    }

    function snapshot() {
        const out = [];
        entries.forEach(function (entry) { out.push(view(entry)); });
        return out;
    }

    function emit() {
        if (!notify) return;
        try { notify(snapshot()); } catch (_) { /* UI callbacks cannot break an import */ }
    }

    function measure(width, height) {
        if (!finitePositive(width) || !finitePositive(height)) return "invalid";
        if (width > limits.maxSide || height > limits.maxSide) return "too-many-pixels";
        if (width * height > limits.maxPixels) return "too-many-pixels";
        return null;
    }

    function statusOf(image) {
        try {
            const state = imageState(image);
            if (!state || typeof state !== "object" || typeof state.status !== "string") {
                return { malformed: true };
            }
            return { state: state };
        } catch (_) {
            return { error: true };
        }
    }

    function addEntry(fields) {
        seq += 1;
        const entry = {
            token: "asset-" + seq,
            origin: fields.origin,
            source: fields.source,
            path: fields.path,
            image: fields.image,
            width: fields.width,
            height: fields.height,
            status: fields.status,
        };
        holdHandle(entry.image);
        entries.set(entry.token, entry);
        return entry;
    }

    function drop(entry) {
        if (!entry) return false;
        entries.delete(entry.token);
        const image = entry.image;
        entry.image = null;
        dropHandle(image);
        return true;
    }

    async function callHost(fn, arg) {
        try {
            return { ok: true, value: await fn(arg) };
        } catch (_) {
            return { ok: false };
        }
    }

    async function importFile(origin) {
        const blocked = begin(origin);
        if (blocked) return fail(blocked);
        try {
            if (!pickFile) return fail(CODES.unsupported, { feature: "pick-file" });
            if (!relativePath) return fail(CODES.unsupported, { feature: "relative" });
            // A strict 1.14 host has no ReadBytesAsync: do not open the picker at all.
            if (!readBytes) return fail(CODES.unsupported, { feature: "read-bytes" });
            if (!fromEncoded || !imageState || !releaseImage) return fail(CODES.unsupported, { feature: "images" });

            const picked = await callHost(pickFile, {
                title: pickTitle,
                multiple: false,
                extensions: limits.extensions.slice(),
            });
            let blockedNow = guard(origin);
            if (blockedNow) return fail(blockedNow);
            if (!picked.ok) return fail(CODES.host);
            const paths = picked.value;
            if (paths === null || paths === undefined) return fail(CODES.cancelled);
            if (!Array.isArray(paths)) return fail(CODES.host);
            if (paths.length === 0) return fail(CODES.empty);
            if (paths.length > 1) return fail(CODES.multiple);

            const path = paths[0];
            if (typeof path !== "string" || !path) return fail(CODES.invalid);

            let relative = null;
            try { relative = relativePath(path); } catch (_) { relative = null; }
            const safe = safeRelative(relative);
            if (!safe) return fail(CODES.outsideWorkspace);

            const ext = extensionOf(path);
            if (ext && limits.extensions.indexOf(ext) < 0) return fail(CODES.format);

            return await adopt(origin, "file", safe, path);
        } finally {
            busy = false;
        }
    }

    // Shared tail of both file flows: the caller already validated `relative`, and `path` is what
    // the host must read. Origin and lock are re-checked after every await and anything already
    // created is released, so no flow can adopt an image after the board changed or was locked.
    async function adopt(origin, source, relative, path, readOnly) {
        let blockedNow = guard(origin, readOnly);
        if (blockedNow) return fail(blockedNow);

        if (stat) {
            const metaResult = await callHost(stat, path);
            blockedNow = guard(origin, readOnly);
            if (blockedNow) return fail(blockedNow);
            if (!metaResult.ok) return fail(CODES.unreadable);
            const meta = metaResult.value;
            if (!meta || typeof meta !== "object" || meta.exists !== true || meta.isDir === true) {
                return fail(CODES.unreadable);
            }
            if (typeof meta.size === "number" && Number.isFinite(meta.size)) {
                if (meta.size <= 0) return fail(CODES.format);
                if (meta.size > limits.maxBytes) return fail(CODES.tooLarge);
            }
        }

        blockedNow = guard(origin, readOnly);
        if (blockedNow) return fail(blockedNow);

        const read = await callHost(readBytes, path);
        blockedNow = guard(origin, readOnly);
        if (blockedNow) return fail(blockedNow);
        if (!read.ok) return fail(CODES.unreadable);
        const bytes = read.value;
        if (bytes === null || bytes === undefined) return fail(CODES.unreadable);
        if (!isBytes(bytes)) return fail(CODES.unreadable);
        if (bytes.length === 0) return fail(CODES.format);
        if (bytes.length > limits.maxBytes) return fail(CODES.tooLarge);
        if (!byteFormat(bytes)) return fail(CODES.format);

        blockedNow = guard(origin, readOnly);
        if (blockedNow) return fail(blockedNow);

        let image = null;
        try { image = fromEncoded(bytes); } catch (_) { image = null; }
        if (image === null || image === undefined) return fail(CODES.decode);

        blockedNow = guard(origin, readOnly);
        if (blockedNow) {
            releaseHandle(image);
            return fail(blockedNow);
        }

        const statusResult = statusOf(image);
        if (statusResult.error || statusResult.malformed) {
            releaseHandle(image);
            return fail(CODES.host);
        }
        const state = statusResult.state;
        if (state.status === "failed") {
            releaseHandle(image);
            return fail(CODES.decode);
        }
        if (state.status !== "loading" && state.status !== "loaded") {
            releaseHandle(image);
            return fail(CODES.host);
        }

        let width = null;
        let height = null;
        let status = "loading";
        if (state.status === "loaded") {
            const measured = measure(state.width, state.height);
            if (measured === "invalid") {
                releaseHandle(image);
                return fail(CODES.decode);
            }
            if (measured === "too-many-pixels") {
                releaseHandle(image);
                return fail(CODES.tooManyPixels);
            }
            width = state.width;
            height = state.height;
            status = "ready";
        }

        const entry = addEntry({
            origin: origin,
            source: source,
            path: relative,
            image: image,
            width: width,
            height: height,
            status: status,
        });
        emit();
        return { ok: true, entry: view(entry) };
    }

    // Rehydration from a stored relative reference: no picker, no absolute path kept by the
    // module, no write and no copy. `absolutePath` is the integrator's resolver (its workspace
    // directory), and the round trip through `relativePath` proves the resolved file is still
    // inside the workspace. Without that resolver the feature is reported as unsupported and the
    // integrator keeps the temporary-file decision; the module never guesses a host path.
    async function rehydrate(origin, relative, options) {
        // Read-only: a stored reference the board already owns, re-read without the picker. It is
        // never an import and never a write, so a locked board may show its own saved pictures.
        const readOnly = !!(options && options.readOnly === true);
        const blocked = begin(origin, readOnly);
        if (blocked) return fail(blocked);
        try {
            if (!relativePath || !absolutePath) return fail(CODES.unsupported, { feature: "rehydrate" });
            if (!readBytes) return fail(CODES.unsupported, { feature: "read-bytes" });
            if (!fromEncoded || !imageState || !releaseImage) return fail(CODES.unsupported, { feature: "images" });

            const safe = safeRelative(relative);
            if (!safe) return fail(CODES.outsideWorkspace);
            const ext = extensionOf(safe);
            if (ext && limits.extensions.indexOf(ext) < 0) return fail(CODES.format);

            let absolute = null;
            try { absolute = absolutePath(safe); } catch (_) { absolute = null; }
            if (typeof absolute !== "string" || !absolute) return fail(CODES.invalid);

            let back = null;
            try { back = relativePath(absolute); } catch (_) { back = null; }
            const seen = safeRelative(back);
            if (!seen || seen.replace(/\\/g, "/") !== safe.replace(/\\/g, "/")) {
                return fail(CODES.outsideWorkspace);
            }

            return await adopt(origin, "file", safe, absolute, readOnly);
        } finally {
            busy = false;
        }
    }

    async function importClipboard(origin) {
        const blocked = begin(origin);
        if (blocked) return fail(blocked);
        try {
            if (!clipboardImage) return fail(CODES.unsupported, { feature: "clipboard" });
            if (!imageState || !releaseImage) return fail(CODES.unsupported, { feature: "images" });

            const got = await callHost(clipboardImage);
            let blockedNow = guard(origin);
            if (blockedNow) {
                if (got.ok && got.value && got.value.image !== null && got.value.image !== undefined) {
                    releaseHandle(got.value.image);
                }
                return fail(blockedNow);
            }
            if (!got.ok) return fail(CODES.host);
            const result = got.value;
            if (result === null || result === undefined) return fail(CODES.noImage);
            if (typeof result !== "object") return fail(CODES.invalid);

            const image = result.image;
            if (image === null || image === undefined) return fail(CODES.invalid);

            const measured = measure(result.width, result.height);
            if (measured) {
                releaseHandle(image);
                return fail(measured === "too-many-pixels" ? CODES.tooManyPixels : CODES.invalid);
            }

            blockedNow = guard(origin);
            if (blockedNow) {
                releaseHandle(image);
                return fail(blockedNow);
            }

            const statusResult = statusOf(image);
            if (statusResult.error || statusResult.malformed) {
                releaseHandle(image);
                return fail(CODES.host);
            }
            const state = statusResult.state;
            if (state.status === "failed") {
                releaseHandle(image);
                return fail(CODES.decode);
            }
            if (state.status !== "loading" && state.status !== "loaded") {
                releaseHandle(image);
                return fail(CODES.host);
            }

            let width = result.width;
            let height = result.height;
            let status = "loading";
            if (state.status === "loaded") {
                const decoded = measure(state.width, state.height);
                if (decoded === "invalid") {
                    releaseHandle(image);
                    return fail(CODES.decode);
                }
                if (decoded === "too-many-pixels") {
                    releaseHandle(image);
                    return fail(CODES.tooManyPixels);
                }
                width = state.width;
                height = state.height;
                status = "ready";
            }

            const entry = addEntry({
                origin: origin,
                source: "clipboard",
                path: null,
                image: image,
                width: width,
                height: height,
                status: status,
            });
            emit();
            return { ok: true, entry: view(entry) };
        } finally {
            busy = false;
        }
    }

    // Advances one pending decode. Bounded by the caller's render loop: this call performs a
    // single Images.State read and never schedules anything. failed/oversized handles are
    // released here; loading entries keep their handle until the next poll or a cleanup.
    function poll(token) {
        const entry = entries.get(token);
        if (!entry) return fail(CODES.unknown);
        if (closed) {
            drop(entry);
            return fail(CODES.closed);
        }
        if (currentOrigin() !== entry.origin) {
            drop(entry);
            emit();
            return fail(CODES.origin);
        }

        const statusResult = statusOf(entry.image);
        if (statusResult.error) return fail(CODES.host);
        if (statusResult.malformed) {
            drop(entry);
            emit();
            return fail(CODES.decode);
        }
        const state = statusResult.state;

        if (state.status === "loading") {
            return { ok: true, status: "loading", entry: view(entry) };
        }
        if (state.status !== "loaded") {
            drop(entry);
            emit();
            return fail(CODES.decode);
        }

        const measured = measure(state.width, state.height);
        if (measured === "invalid") {
            drop(entry);
            emit();
            return fail(CODES.decode);
        }
        if (measured === "too-many-pixels") {
            drop(entry);
            emit();
            return fail(CODES.tooManyPixels);
        }

        const changed = entry.width !== state.width || entry.height !== state.height || entry.status !== "ready";
        entry.width = state.width;
        entry.height = state.height;
        entry.status = "ready";
        if (changed) emit();
        return { ok: true, status: "ready", entry: view(entry) };
    }

    function release(token) {
        const entry = entries.get(token);
        if (!entry) return { ok: true, released: false };
        drop(entry);
        emit();
        return { ok: true, released: true };
    }

    function releaseAll() {
        const all = [];
        entries.forEach(function (entry) { all.push(entry); });
        let count = 0;
        for (let i = 0; i < all.length; i++) {
            if (drop(all[i])) count += 1;
        }
        if (count) emit();
        return count;
    }

    // Call on a board switch: entries for another board lose their handles at once.
    function retain(origin) {
        const stale = [];
        entries.forEach(function (entry) {
            if (entry.origin !== origin) stale.push(entry);
        });
        let count = 0;
        for (let i = 0; i < stale.length; i++) {
            if (drop(stale[i])) count += 1;
        }
        if (count) emit();
        return count;
    }

    function close() {
        if (closed) return 0;
        closed = true;
        return releaseAll();
    }

    function pending() {
        let count = 0;
        entries.forEach(function (entry) {
            if (entry.status === "loading") count += 1;
        });
        return count;
    }

    // Render bridge only: ui.image needs the host handle. Never persist or log this object;
    // prefer snapshot() for anything that leaves the render path.
    function forRender(token) {
        const entry = entries.get(token);
        if (!entry) return null;
        return {
            image: entry.image,
            width: entry.width,
            height: entry.height,
            status: entry.status,
        };
    }

    return {
        importFile: importFile,
        importClipboard: importClipboard,
        rehydrate: rehydrate,
        poll: poll,
        release: release,
        releaseAll: releaseAll,
        retain: retain,
        close: close,
        pending: pending,
        snapshot: snapshot,
        forRender: forRender,
        limits: Object.freeze({
            maxBytes: limits.maxBytes,
            maxSide: limits.maxSide,
            maxPixels: limits.maxPixels,
            extensions: Object.freeze(limits.extensions.slice()),
        }),
        codes: CODES,
    };
}

module.exports = { createImageChannel: createImageChannel, DEFAULTS: DEFAULTS, CODES: CODES };