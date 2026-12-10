const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createImageChannel } = require("../plugin/canvas-images");

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
const GIF = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 0, 0, 0, 0, 0]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);

function harness(overrides) {
    const calls = {
        pick: [],
        relative: [],
        stat: [],
        read: [],
        encoded: [],
        state: [],
        release: [],
        clipboard: 0,
        change: [],
    };
    let origin = "board-a";
    let locked = false;
    let seq = 0;

    const defaults = {
        origin: () => origin,
        locked: () => locked,
        pickFile: async (options) => { calls.pick.push(options); return ["C:\\ws\\img.png"]; },
        relativePath: (p) => { calls.relative.push(p); return "img.png"; },
        stat: async (p) => { calls.stat.push(p); return { exists: true, isDir: false, size: 12, modified: 0 }; },
        readBytes: async (p) => { calls.read.push(p); return PNG; },
        fromEncoded: (bytes) => { calls.encoded.push(bytes); seq += 1; return "host-" + seq; },
        imageState: (image) => { calls.state.push(image); return { status: "loaded", width: 640, height: 480 }; },
        releaseImage: (image) => { calls.release.push(image); },
        clipboardImage: async () => { calls.clipboard += 1; return { image: "clip-host", width: 300, height: 200 }; },
        onChange: (snap) => { calls.change.push(snap); },
    };

    const channel = createImageChannel(Object.assign({}, defaults, overrides || {}));
    return {
        channel: channel,
        calls: calls,
        setOrigin: (value) => { origin = value; },
        setLocked: (value) => { locked = value; },
    };
}

function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise: promise, resolve: resolve, reject: reject };
}

test("file import returns only a validated relative path and a session token", async () => {
    const h = harness();
    const result = await h.channel.importFile("board-a");

    assert.equal(result.ok, true);
    assert.match(result.entry.token, /^asset-\d+$/);
    assert.equal(result.entry.source, "file");
    assert.equal(result.entry.path, "img.png");
    assert.equal(result.entry.width, 640);
    assert.equal(result.entry.height, 480);
    assert.equal(result.entry.status, "ready");

    assert.deepEqual(h.calls.pick[0], {
        title: "Elegir imagen",
        multiple: false,
        extensions: ["png", "jpg", "jpeg", "gif", "webp"],
    });
    assert.deepEqual(h.calls.relative, ["C:\\ws\\img.png"]);
    assert.deepEqual(h.calls.stat, ["C:\\ws\\img.png"]);
    assert.deepEqual(h.calls.read, ["C:\\ws\\img.png"]);
    assert.equal(h.calls.encoded[0], PNG, "bytes must be handed over without a copy");
    assert.deepEqual(h.calls.release, []);
    assert.equal(h.channel.pending(), 0);

    const snapshot = h.channel.snapshot();
    assert.deepEqual(Object.keys(snapshot[0]).sort(), ["height", "path", "source", "status", "token", "width"]);
    const text = JSON.stringify(snapshot);
    assert.equal(text.includes("host-"), false);
    assert.equal(text.includes("C:\\\\"), false);
    assert.equal(text.includes("Uint8Array"), false);

    const render = h.channel.forRender(result.entry.token);
    assert.equal(render.image, "host-1");
    assert.equal(render.width, 640);
});

test("cancel, empty array and multiple paths never read or decode", async () => {
    for (const value of [null, undefined]) {
        const h = harness({ pickFile: async () => value });
        const result = await h.channel.importFile("board-a");
        assert.equal(result.ok, false);
        assert.equal(result.code, "cancelled");
        assert.deepEqual(h.calls.read, []);
    }

    const empty = harness({ pickFile: async () => [] });
    assert.equal((await empty.channel.importFile("board-a")).code, "empty");
    assert.deepEqual(empty.calls.read, []);

    const many = harness({ pickFile: async () => ["C:\\ws\\a.png", "C:\\ws\\b.png"] });
    assert.equal((await many.channel.importFile("board-a")).code, "multiple");
    assert.deepEqual(many.calls.read, []);
    assert.deepEqual(many.calls.encoded, []);
});

test("paths outside the workspace are rejected before stat and read", async () => {
    for (const relative of [null, undefined, "", "../a.png", "a/../b.png", "/a.png", "C:\\a.png", "C:/a.png"]) {
        const h = harness({ relativePath: () => relative });
        const result = await h.channel.importFile("board-a");
        assert.equal(result.ok, false);
        assert.equal(result.code, "outside-workspace", "relative " + String(relative));
        assert.deepEqual(h.calls.stat, [], "no stat for " + String(relative));
        assert.deepEqual(h.calls.read, [], "no read for " + String(relative));
        assert.deepEqual(h.calls.encoded, []);
    }
});

test("missing host callbacks disable only their flow and are reported by feature", async () => {
    const noRead = harness({ readBytes: null });
    const readResult = await noRead.channel.importFile("board-a");
    assert.equal(readResult.code, "unsupported");
    assert.equal(readResult.feature, "read-bytes");
    assert.deepEqual(noRead.calls.pick, [], "a 1.14 host never opens the picker");
    assert.deepEqual(noRead.calls.read, []);

    const noRelative = harness({ relativePath: null });
    const relativeResult = await noRelative.channel.importFile("board-a");
    assert.equal(relativeResult.code, "unsupported");
    assert.equal(relativeResult.feature, "relative");
    assert.deepEqual(noRelative.calls.read, []);

    const noImages = harness({ fromEncoded: null });
    const imagesResult = await noImages.channel.importFile("board-a");
    assert.equal(imagesResult.code, "unsupported");
    assert.equal(imagesResult.feature, "images");

    const noStat = harness({ stat: null });
    const statResult = await noStat.channel.importFile("board-a");
    assert.equal(statResult.ok, true);
    assert.deepEqual(noStat.calls.stat, []);
});

test("format and size are rejected before decode", async () => {
    const bmp = harness({ pickFile: async () => ["C:\\ws\\img.bmp"], relativePath: () => "img.bmp" });
    const bmpResult = await bmp.channel.importFile("board-a");
    assert.equal(bmpResult.code, "format");
    assert.deepEqual(bmp.calls.stat, []);
    assert.deepEqual(bmp.calls.read, []);

    const badMagic = harness({ readBytes: async () => new Uint8Array([1, 2, 3, 4]) });
    const badResult = await badMagic.channel.importFile("board-a");
    assert.equal(badResult.code, "format");
    assert.deepEqual(badMagic.calls.encoded, []);

    const statTooBig = harness({
        stat: async () => ({ exists: true, isDir: false, size: 100, modified: 0 }),
        limits: { maxBytes: 50 },
    });
    const statResult = await statTooBig.channel.importFile("board-a");
    assert.equal(statResult.code, "too-large");
    assert.deepEqual(statTooBig.calls.read, []);

    const readTooBig = harness({ stat: null, limits: { maxBytes: 4 } });
    const readResult = await readTooBig.channel.importFile("board-a");
    assert.equal(readResult.code, "too-large");
    assert.deepEqual(readTooBig.calls.encoded, []);

    const zero = harness({ stat: null, readBytes: async () => new Uint8Array(0) });
    assert.equal((await zero.channel.importFile("board-a")).code, "format");

    const unreadable = harness({ readBytes: async () => null });
    assert.equal((await unreadable.channel.importFile("board-a")).code, "unreadable");

    const wrongType = harness({ readBytes: async () => "not bytes" });
    assert.equal((await wrongType.channel.importFile("board-a")).code, "unreadable");
});

test("decode failures release the handle and keep the snapshot clean", async () => {
    const nullDecode = harness({ fromEncoded: () => null });
    const nullResult = await nullDecode.channel.importFile("board-a");
    assert.equal(nullResult.code, "decode");
    assert.deepEqual(nullDecode.calls.release, []);

    const failed = harness({ imageState: () => ({ status: "failed", error: "bad" }) });
    const failedResult = await failed.channel.importFile("board-a");
    assert.equal(failedResult.code, "decode");
    assert.deepEqual(failed.calls.release, ["host-1"]);
    assert.deepEqual(failed.channel.snapshot(), []);

    const tooWide = harness({ imageState: () => ({ status: "loaded", width: 9000, height: 20 }) });
    const wideResult = await tooWide.channel.importFile("board-a");
    assert.equal(wideResult.code, "too-many-pixels");
    assert.deepEqual(tooWide.calls.release, ["host-1"]);

    const zeroWidth = harness({ imageState: () => ({ status: "loaded", width: 0, height: 20 }) });
    assert.equal((await zeroWidth.channel.importFile("board-a")).code, "decode");
    assert.deepEqual(zeroWidth.calls.release, ["host-1"]);

    const throwing = harness({ imageState: () => { throw new Error("state"); } });
    const throwingResult = await throwing.channel.importFile("board-a");
    assert.equal(throwingResult.code, "host");
    assert.deepEqual(throwing.calls.release, ["host-1"]);
});

test("formats accepted by FromEncoded pass the magic check", async () => {
    for (const pair of [["png", PNG], ["jpeg", JPEG], ["gif", GIF], ["webp", WEBP]]) {
        const h = harness({ readBytes: async () => pair[1] });
        const result = await h.channel.importFile("board-a");
        assert.equal(result.ok, true, pair[0]);
        assert.equal(h.calls.encoded[0], pair[1], pair[0]);
    }
});

test("poll tracks Image.State without timers or an unbounded loop", async () => {
    const states = [
        { status: "loading" },
        { status: "loaded", width: 10, height: 20 },
        { status: "loaded", width: 10, height: 20 },
    ];
    let index = 0;
    const stateCalls = [];
    const h = harness({
        fromEncoded: () => "host-p",
        imageState: (image) => {
            stateCalls.push(image);
            return states[Math.min(index++, states.length - 1)];
        },
    });

    const imported = await h.channel.importFile("board-a");
    assert.equal(imported.ok, true);
    assert.equal(imported.entry.status, "loading");
    assert.equal(imported.entry.width, null);
    assert.equal(h.channel.pending(), 1);
    assert.equal(h.channel.snapshot()[0].status, "loading");

    const first = h.channel.poll(imported.entry.token);
    assert.equal(first.ok, true);
    assert.equal(first.status, "ready");
    assert.equal(first.entry.width, 10);
    assert.equal(first.entry.height, 20);
    assert.equal(h.channel.pending(), 0);

    const changes = h.calls.change.length;
    const second = h.channel.poll(imported.entry.token);
    assert.equal(second.ok, true);
    assert.equal(h.calls.change.length, changes, "a settled entry does not re-emit");
    assert.equal(stateCalls.length, 3, "one State read per import/poll");
    assert.deepEqual(stateCalls, ["host-p", "host-p", "host-p"]);

    const missing = h.channel.poll("asset-999");
    assert.equal(missing.code, "unknown");
});

test("poll releases failed and oversized handles and prunes another board", async () => {
    const failedStates = [{ status: "loading" }, { status: "failed" }];
    let failedIndex = 0;
    const failed = harness({
        fromEncoded: () => "host-p",
        imageState: () => failedStates[Math.min(failedIndex++, failedStates.length - 1)],
    });
    const failedImport = await failed.channel.importFile("board-a");
    const failedPoll = failed.channel.poll(failedImport.entry.token);
    assert.equal(failedPoll.code, "decode");
    assert.deepEqual(failed.calls.release, ["host-p"]);
    assert.deepEqual(failed.channel.snapshot(), []);

    const bigStates = [{ status: "loading" }, { status: "loaded", width: 20000, height: 20000 }];
    let bigIndex = 0;
    const big = harness({
        fromEncoded: () => "host-p",
        imageState: () => bigStates[Math.min(bigIndex++, bigStates.length - 1)],
    });
    const bigImport = await big.channel.importFile("board-a");
    const bigPoll = big.channel.poll(bigImport.entry.token);
    assert.equal(bigPoll.code, "too-many-pixels");
    assert.deepEqual(big.calls.release, ["host-p"]);

    const otherStates = [{ status: "loading" }];
    const other = harness({
        fromEncoded: () => "host-p",
        imageState: () => otherStates[0],
    });
    const otherImport = await other.channel.importFile("board-a");
    other.setOrigin("board-b");
    const otherPoll = other.channel.poll(otherImport.entry.token);
    assert.equal(otherPoll.code, "origin");
    assert.deepEqual(other.calls.release, ["host-p"]);
    assert.deepEqual(other.channel.snapshot(), []);
});

test("clipboard reads once, keeps no bytes and validates its dimensions", async () => {
    const stateCalls = [];
    const h = harness({
        imageState: (image) => {
            stateCalls.push(image);
            return { status: "loaded", width: 300, height: 200 };
        },
    });
    const result = await h.channel.importClipboard("board-a");

    assert.equal(result.ok, true);
    assert.equal(result.entry.source, "clipboard");
    assert.equal(result.entry.path, null);
    assert.equal(result.entry.width, 300);
    assert.equal(result.entry.height, 200);
    assert.equal(result.entry.status, "ready");
    assert.equal(h.calls.clipboard, 1);
    assert.deepEqual(h.calls.read, []);
    assert.deepEqual(h.calls.encoded, []);
    assert.deepEqual(h.calls.release, []);
    assert.deepEqual(stateCalls, ["clip-host"]);
    assert.equal(h.channel.forRender(result.entry.token).image, "clip-host");
});

test("clipboard no-image, invalid and oversized results release what they must", async () => {
    const none = harness({ clipboardImage: async () => null });
    const noneResult = await none.channel.importClipboard("board-a");
    assert.equal(noneResult.code, "no-image");
    assert.deepEqual(none.calls.release, []);

    const noHandle = harness({ clipboardImage: async () => ({ width: 300, height: 200 }) });
    assert.equal((await noHandle.channel.importClipboard("board-a")).code, "invalid");
    assert.deepEqual(noHandle.calls.release, []);

    const zero = harness({ clipboardImage: async () => ({ image: "clip", width: 0, height: 200 }) });
    const zeroResult = await zero.channel.importClipboard("board-a");
    assert.equal(zeroResult.code, "invalid");
    assert.deepEqual(zero.calls.release, ["clip"]);

    const wide = harness({ clipboardImage: async () => ({ image: "clip", width: 9000, height: 200 }) });
    const wideResult = await wide.channel.importClipboard("board-a");
    assert.equal(wideResult.code, "too-many-pixels");
    assert.deepEqual(wide.calls.release, ["clip"]);

    const failed = harness({
        clipboardImage: async () => ({ image: "clip", width: 300, height: 200 }),
        imageState: () => ({ status: "failed" }),
    });
    const failedResult = await failed.channel.importClipboard("board-a");
    assert.equal(failedResult.code, "decode");
    assert.deepEqual(failed.calls.release, ["clip"]);

    const throwing = harness({ clipboardImage: async () => { throw new Error("clipboard"); } });
    assert.equal((await throwing.channel.importClipboard("board-a")).code, "host");
});

test("origin, lock and close block a start before any host call", async () => {
    const locked = harness();
    locked.setLocked(true);
    assert.equal((await locked.channel.importFile("board-a")).code, "locked");
    assert.equal((await locked.channel.importClipboard("board-a")).code, "locked");
    assert.deepEqual(locked.calls.pick, []);
    assert.equal(locked.calls.clipboard, 0);

    const stale = harness();
    assert.equal((await stale.channel.importFile("board-b")).code, "origin");
    assert.equal((await stale.channel.importClipboard("board-b")).code, "origin");
    assert.deepEqual(stale.calls.pick, []);

    const closed = harness();
    closed.channel.close();
    assert.equal((await closed.channel.importFile("board-a")).code, "closed");
    assert.equal((await closed.channel.importClipboard("board-a")).code, "closed");

    const brokenOrigin = harness({ origin: () => { throw new Error("origin"); } });
    assert.equal((await brokenOrigin.channel.importFile("board-a")).code, "origin");
    assert.deepEqual(brokenOrigin.calls.pick, []);

    const brokenLock = harness({ locked: () => { throw new Error("lock"); } });
    assert.equal((await brokenLock.channel.importFile("board-a")).code, "locked");
    assert.deepEqual(brokenLock.calls.pick, []);
});

test("a guard after FromEncoded releases the just-created handle", async () => {
    const h = harness({
        fromEncoded: () => {
            h.setOrigin("board-b");
            return "host-1";
        },
    });
    const result = await h.channel.importFile("board-a");
    assert.equal(result.code, "origin");
    assert.deepEqual(h.calls.release, ["host-1"]);
    assert.deepEqual(h.channel.snapshot(), []);
});

test("guards re-run after every await and release an image already read", async () => {
    const pickPending = deferred();
    const pick = harness({ pickFile: () => pickPending.promise });
    const pickRun = pick.channel.importFile("board-a");
    pick.setLocked(true);
    pickPending.resolve(["C:\\ws\\img.png"]);
    const pickResult = await pickRun;
    assert.equal(pickResult.code, "locked");
    assert.deepEqual(pick.calls.read, []);

    const pickOriginPending = deferred();
    const pickOrigin = harness({ pickFile: () => pickOriginPending.promise });
    const pickOriginRun = pickOrigin.channel.importFile("board-a");
    pickOrigin.setOrigin("board-b");
    pickOriginPending.resolve(["C:\\ws\\img.png"]);
    assert.equal((await pickOriginRun).code, "origin");
    assert.deepEqual(pickOrigin.calls.read, []);

    const statPending = deferred();
    const stat = harness({ stat: () => statPending.promise });
    const statRun = stat.channel.importFile("board-a");
    stat.setLocked(true);
    statPending.resolve({ exists: true, isDir: false, size: 12, modified: 0 });
    assert.equal((await statRun).code, "locked");
    assert.deepEqual(stat.calls.read, []);

    const readPending = deferred();
    const read = harness({ readBytes: () => readPending.promise });
    const readRun = read.channel.importFile("board-a");
    read.setOrigin("board-b");
    readPending.resolve(PNG);
    assert.equal((await readRun).code, "origin");
    assert.deepEqual(read.calls.encoded, []);
    assert.deepEqual(read.calls.release, []);

    const readLockPending = deferred();
    const readLock = harness({ readBytes: () => readLockPending.promise });
    const readLockRun = readLock.channel.importFile("board-a");
    readLock.setLocked(true);
    readLockPending.resolve(PNG);
    assert.equal((await readLockRun).code, "locked");
    assert.deepEqual(readLock.calls.encoded, []);

    const clipPending = deferred();
    const clip = harness({ clipboardImage: () => clipPending.promise });
    const clipRun = clip.channel.importClipboard("board-a");
    clip.setLocked(true);
    clipPending.resolve({ image: "clip-host", width: 300, height: 200 });
    assert.equal((await clipRun).code, "locked");
    assert.deepEqual(clip.calls.release, ["clip-host"]);
    assert.equal(clip.calls.state.length, 0);
});

test("a close during an await stops the flow and frees the clipboard handle", async () => {
    const pending = deferred();
    const h = harness({ clipboardImage: () => pending.promise });
    const run = h.channel.importClipboard("board-a");
    h.channel.close();
    pending.resolve({ image: "clip-host", width: 300, height: 200 });
    assert.equal((await run).code, "closed");
    assert.deepEqual(h.calls.release, ["clip-host"]);
    assert.deepEqual(h.channel.snapshot(), []);
});

test("one import runs at a time", async () => {
    const pending = deferred();
    const h = harness({ pickFile: () => pending.promise });
    const first = h.channel.importFile("board-a");
    const second = await h.channel.importClipboard("board-a");
    assert.equal(second.code, "busy");
    assert.equal(h.calls.clipboard, 0);
    pending.resolve(["C:\\ws\\img.png"]);
    assert.equal((await first).ok, true);
});

test("two entries sharing one host handle release it only once", async () => {
    const h = harness({
        fromEncoded: () => "host-shared",
        imageState: () => ({ status: "loaded", width: 10, height: 10 }),
    });
    const first = await h.channel.importFile("board-a");
    const second = await h.channel.importFile("board-a");
    h.channel.release(first.entry.token);
    assert.deepEqual(h.calls.release, [], "the second entry still draws the handle");
    h.channel.release(second.entry.token);
    assert.deepEqual(h.calls.release, ["host-shared"]);
});

test("retain, release, releaseAll and close free handles by owner", async () => {
    const h = harness();
    const first = await h.channel.importFile("board-a");
    h.setOrigin("board-b");
    const second = await h.channel.importFile("board-b");
    assert.equal(h.channel.snapshot().length, 2);
    assert.equal(first.entry.token !== second.entry.token, true);

    assert.equal(h.channel.retain("board-b"), 1);
    assert.deepEqual(h.calls.release, ["host-1"]);
    assert.deepEqual(h.channel.snapshot().map((entry) => entry.token), [second.entry.token]);
    assert.equal(h.channel.forRender(first.entry.token), null);

    const released = h.channel.release(second.entry.token);
    assert.equal(released.released, true);
    assert.deepEqual(h.calls.release, ["host-1", "host-2"]);
    assert.equal(h.channel.release(second.entry.token).released, false);
    assert.deepEqual(h.channel.snapshot(), []);

    h.setOrigin("board-a");
    const third = await h.channel.importFile("board-a");
    assert.equal(h.channel.releaseAll(), 1);
    assert.deepEqual(h.calls.release, ["host-1", "host-2", "host-3"]);
    assert.equal(h.channel.forRender(third.entry.token), null);

    h.setOrigin("board-b");
    await h.channel.importFile("board-b");
    assert.equal(h.channel.close(), 1);
    assert.equal(h.channel.close(), 0);
    assert.equal(h.channel.snapshot().length, 0);
});

test("a throwing onChange or a mutated snapshot cannot break the channel", async () => {
    const h = harness({
        onChange: (snap) => { h.calls.change.push(snap); throw new Error("ui"); },
    });
    const result = await h.channel.importFile("board-a");
    assert.equal(result.ok, true);
    assert.equal(h.channel.snapshot().length, 1);
    assert.equal(h.calls.change.length, 1);

    const snap = h.channel.snapshot();
    snap[0].path = "changed";
    snap[0].status = "gone";
    assert.equal(h.channel.snapshot()[0].path, "img.png");
    assert.equal(h.channel.snapshot()[0].status, "ready");
});

test("limits are clamped to the host byte cap and extensions are normalized", () => {
    const h = harness({ limits: { maxBytes: 1000000000, extensions: [".PNG", "png", "JPEG"] } });
    assert.equal(h.channel.limits.maxBytes, 32 * 1024 * 1024);
    assert.deepEqual(h.channel.limits.extensions, ["png", "jpeg"]);

    const fallback = harness({ limits: { maxBytes: -1, maxSide: 0, maxPixels: NaN, extensions: [] } });
    assert.equal(fallback.channel.limits.maxBytes, 8 * 1024 * 1024);
    assert.equal(fallback.channel.limits.maxSide, 8192);
    assert.equal(fallback.channel.limits.maxPixels, 16 * 1024 * 1024);
    assert.deepEqual(fallback.channel.limits.extensions, ["png", "jpg", "jpeg", "gif", "webp"]);
});

test("readBytes outside the workspace, stat failures and picker failures are handled", async () => {
    const outside = harness({ readBytes: async () => null });
    assert.equal((await outside.channel.importFile("board-a")).code, "unreadable");
    assert.deepEqual(outside.calls.encoded, []);

    const statThrows = harness({ stat: async () => { throw new Error("stat"); } });
    assert.equal((await statThrows.channel.importFile("board-a")).code, "unreadable");
    assert.deepEqual(statThrows.calls.read, []);

    const statMissing = harness({ stat: async () => ({ exists: false, isDir: false, size: 0, modified: 0 }) });
    assert.equal((await statMissing.channel.importFile("board-a")).code, "unreadable");
    assert.deepEqual(statMissing.calls.read, []);

    const pickThrows = harness({ pickFile: async () => { throw new Error("pick"); } });
    assert.equal((await pickThrows.channel.importFile("board-a")).code, "host");
    assert.deepEqual(pickThrows.calls.relative, []);
});

test("the module has no logging, process, shell, timer or network path", () => {
    const source = fs.readFileSync(path.join(__dirname, "..", "plugin", "canvas-images.js"), "utf8");
    assert.equal(/\bconsole\s*\./.test(source), false);
    assert.equal(/\brequire\s*\(/.test(source), false);
    assert.equal(/\bsetTimeout\s*\(|\bsetInterval\s*\(/.test(source), false);
    assert.equal(/\bfetch\s*\(/.test(source), false);
    assert.equal(/child_process/.test(source), false);
    assert.equal(source.includes('GetService("Process")'), false);
});