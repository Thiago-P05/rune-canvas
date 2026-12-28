const test = require("node:test"), a = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), Module = require("node:module");
const provider = require("../plugin/legacy-architectures");

function fakeCtx(options = {}) {
    const store = {
        values: options.values || new Map(),
        // Mirrors SessionValue(name, []): an unset board reads as a confirmed [].
        empty: options.empty === undefined ? [] : options.empty,
        gets: [], sets: 0,
        Get(key) { this.gets.push(key); return this.values.has(key) ? this.values.get(key) : this.empty; },
        Set() { this.sets++; },
        Version() { return 0; },
    };
    const calls = [];
    const contracts = options.noContracts ? null : {
        Provide(id, value) { calls.push([id, value]); if (options.throwProvide) throw new Error("no"); return { Withdraw() {} }; },
    };
    const ctx = {
        GetService(name) {
            if (name === "Contracts") { if (!contracts) throw new Error("no service"); return contracts; }
            if (name === "Store") return { SessionValue: () => store };
            throw new Error("unexpected service " + name);
        },
    };
    return { ctx, store, calls };
}

test("provides rune-canvas.legacyArchitectures v1 with a read-only get(key)", () => {
    const values = new Map([["project:/a", [{ kind: "diagram", title: "Viejo" }]]]);
    const h = fakeCtx({ values });
    const contribution = provider(h.ctx);
    a.ok(contribution);
    a.equal(h.calls.length, 1);
    a.equal(h.calls[0][0], "rune-canvas.legacyArchitectures");
    const value = h.calls[0][1];
    a.equal(value.version, 1);
    a.equal(typeof value.get, "function");
    a.deepEqual(value.get("project:/a"), [{ kind: "diagram", title: "Viejo" }]);
    a.equal(value.get("project:/a"), values.get("project:/a")); // the raw list, not a copy
    a.deepEqual(value.get("project:/b"), []);                    // a known board without data is confirmed empty
    for (const bad of [undefined, null, 0, {}, [], "", "   "]) a.equal(value.get(bad), undefined);
    a.equal(h.store.sets, 0);                                   // never writes
    a.deepEqual(value.get("project:/a"), [{ kind: "diagram", title: "Viejo" }]);
});

test("a non-list local value is unknown (undefined), never a confirmed empty board", () => {
    const values = new Map([["corrupt", { not: "a list" }]]);
    const h = fakeCtx({ values });
    provider(h.ctx);
    const value = h.calls[0][1];
    a.equal(value.get("corrupt"), undefined);
    a.equal(h.store.sets, 0);
});

test("a Store read error is undefined and recovers on the next read", () => {
    let throws = true;
    const read = { Get() { if (throws) throw new Error("store"); return [{ kind: "diagram", title: "Tarde" }]; } };
    const calls = [];
    const ctx = {
        GetService(name) {
            if (name === "Contracts") return { Provide: (id, v) => { calls.push([id, v]); return {}; } };
            return { SessionValue: () => read };
        },
    };
    provider(ctx);
    const value = calls[0][1];
    a.equal(value.get("project:/a"), undefined);   // unknown: consumer must retry, not mark
    throws = false;
    a.deepEqual(value.get("project:/a"), [{ kind: "diagram", title: "Tarde" }]);
});

test("no Contracts, no Store or a throwing Provide disables the bridge without breaking the plugin", () => {
    a.equal(provider(fakeCtx({ noContracts: true }).ctx), null);
    a.equal(provider(fakeCtx({ throwProvide: true }).ctx), null);
    a.equal(provider({ GetService: () => { throw new Error("no host"); } }), null);
    a.equal(provider({}), null);
    const storeless = { GetService: (n) => n === "Contracts" ? { Provide() {} } : { SessionValue: () => ({}) } };
    a.equal(provider(storeless), null);
});

test("init.js composes the Canvas window with the legacy bridge and nothing else", () => {
    let setup = null;
    const pluginHost = { defineWindow: (cb) => { setup = cb; return {}; } };
    const windowPath = require.resolve("../plugin/window");
    const savedLoad = Module._load;
    const cache = require.cache[windowPath];
    let windowCalls = 0;
    require.cache[windowPath] = { id: windowPath, filename: windowPath, loaded: true,
        exports: () => { windowCalls++; }, children: [], paths: [] };
    Module._load = function (request) {
        if (request === "@opencode/plugin") return pluginHost;
        if (request === "@opencode/ui") return new Proxy({}, { get: () => () => ({}) });
        return savedLoad.apply(this, arguments);
    };
    const initPath = require.resolve("../plugin/init");
    delete require.cache[initPath];
    try {
        require("../plugin/init");
        a.equal(typeof setup, "function");
        const stores = [], provided = [], panels = [], tools = [];
        const ctx = {
            GetService(name) {
                if (name === "Contracts") return { Provide: (id, value) => { provided.push([id, value]); return {}; } };
                if (name === "Store") return { SessionValue: (n) => { stores.push(n); return { Get: () => [], Set() {}, Version: () => 0 }; } };
                return null;
            },
            AddPanel: (p) => panels.push(p),
            AddMcpTool: (t) => { tools.push(t); return {}; },
            AddMenuItem(){},AddCommand() {}, CreateSignal: () => ({ Fire() {} }), CreateEditor: () => ({ Text: () => "", SetText() {} }),
            FocusChanged: { Connect: () => ({ Connected: true }) },
        };
        setup(ctx);
        a.equal(windowCalls, 1);
        a.deepEqual(provided.map((p) => p[0]), ["rune-canvas.legacyArchitectures"]);
        a.deepEqual(stores, ["architectures"]);   // the legacy bridge is the only Store it opens
        a.deepEqual(panels, [], "the Canvas plugin no longer registers the Arquitectura panel");
        a.deepEqual(tools, [], "the Canvas window fake registers no tool here");
    } finally {
        Module._load = savedLoad;
        delete require.cache[initPath];
        if (cache) require.cache[windowPath] = cache; else delete require.cache[windowPath];
    }
});

test("the Canvas manifest keeps its id for drawings/locks, keeps the legacy store and drops architectureLocks", () => {
    const toml = fs.readFileSync(path.join(__dirname, "../plugin/plugin.toml"), "utf8");
    a.match(toml, /id = "rune-canvas"/);
    a.match(toml, /name = "Canvas"/);
    a.match(toml, /version = "0\.9\.4"/);
    a.match(toml, /capabilities = \["workspace-write", "clipboard-read"\]/);
    a.match(toml, /contract = "1\.22"/);
    a.match(toml, /entry = "init\.js"/);
    a.match(toml, /name = "drawings"/);
    a.match(toml, /name = "architectures"/);
    a.match(toml, /name = "canvasLocks"\nscope = "session"/);
    a.doesNotMatch(toml, /architectureLocks/);
    a.doesNotMatch(toml, /architecture_diagram/);
});
