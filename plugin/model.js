// Coordinates are in document points. Committed arrays and strokes are immutable.
const S = require("./canvas-style");
const T = require("./text");
const limit = 40;
// Eraser gesture: the guide is 16 screen points wide at any zoom; the hit capsule uses the same
// half-width in document points. The preview is dimmed, never removed, until the pointer is up.
const SWEEP = { width: 16, opacity: .3, preview: .35, threshold: 4, trail: 512, sampleCap: 512 };
// Lasso gesture: screen-point sampling, padding and minimum size. The path is stored in
// document points so the same lasso has the same geometry at any zoom; only the spacing,
// padding and minimum area are translated from screen points on the way in.
const LASSO = { maxSamples: 512, step: 2, padding: 4, minPoints: 3, minArea: 16 };
function key(directory, session) {
    return directory ? "project:" + directory : session ? "session:" + session : null;
}
// ---------------------------------------------------------------- image asset --
// An image piece is a placed photo or a pasted capture: {type:"image", id, p:[[x,y]], w, h,
// source, path}. p is the top-left corner in document points and w/h the placed size. The piece
// is the only thing that may enter the document and the Store. The live host handle (ImageId)
// and its session token never do: they stay in s.assets, a Map from id to token that is never
// serialized. path is a validated workspace-relative path, or null for a clipboard capture.
const IMAGE = { fit: 480, minSize: .5, maxId: 9999, idPattern: /^image-[1-9]\d{0,3}$/ };
const IMAGE_SOURCES = ["file", "clipboard"];
// Same containment rule the import adapter applies to Workspace.Relative: no absolute path, no
// drive letter, no ".." segment, no alternate stream. Duplicated here on purpose so the model
// does not depend on the host adapter and can still refuse a hostile Store record.
function relativeRef(value) {
    if (typeof value !== "string" || !value || value.length > 4096) return null;
    if (value.indexOf("\u0000") >= 0) return null;
    const normalized = value.replace(/\\/g, "/");
    if (/^[A-Za-z]:/.test(normalized)) return null;
    const parts = normalized.split("/");
    for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        if (!part || part === "." || part === ".." || part.indexOf(":") >= 0) return null;
    }
    return normalized;
}
function positiveNumber(value) {
    return typeof value === "number" && Number.isFinite(value) && value > 0;
}
// Whitelist, never blacklist: a record that carries a token, an ImageId, bytes, a capture or an
// absolute path is rebuilt from the allowed fields, so nothing else can survive the load.
function imagePiece(value) {
    if (!value || typeof value !== "object" || Array.isArray(value) || value.type !== "image") return null;
    if (typeof value.id !== "string" || !IMAGE.idPattern.test(value.id)) return null;
    if (!Array.isArray(value.p) || value.p.length !== 1) return null;
    const point = value.p[0];
    if (!Array.isArray(point) || point.length !== 2 || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) return null;
    if (!positiveNumber(value.w) || !positiveNumber(value.h)) return null;
    if (value.w > 1e7 || value.h > 1e7) return null;
    if (IMAGE_SOURCES.indexOf(value.source) < 0) return null;
    const path = value.source === "file" ? relativeRef(value.path) : null;
    return { type: "image", id: value.id, p: [[point[0], point[1]]], w: value.w, h: value.h, source: value.source, path: path };
}
function imageIdNumber(value) {
    if (typeof value !== "string" || !IMAGE.idPattern.test(value)) return 0;
    return Number(value.slice(6));
}
function imageIds(doc, out) {
    if (!Array.isArray(doc)) return;
    for (let i = 0; i < doc.length; i++) {
        const o = doc[i];
        if (o && o.type === "image" && typeof o.id === "string") out.add(o.id);
    }
}
// What a piece points at, independent of its document position and size: two writers can reuse
// "image-1" for another file (or turn a capture into a file), so a live id is not enough to keep
// a host handle bound — the source and the validated path have to match too.
function imageIdentity(o) {
    // A placement (from m.image.placements) carries no type: only a typed non-image is refused.
    if (!o || (o.type !== undefined && o.type !== "image")) return null;
    return o.source === "file" ? "file:" + String(o.path || "") : "clipboard:";
}
function sameIdentity(a, b) { return !!a && !!b && imageIdentity(a) === imageIdentity(b); }
// Key for the controller's per-piece UI state (missing reason, loading mark): the id alone is not
// enough, because another writer can reuse "image-1" for another path while a read is in flight.
function imageEntryKey(o) { return (o && typeof o.id === "string" ? o.id : "") + "|" + (imageIdentity(o) || ""); }
// Monotonic per state and collision-free against every copy the session still holds: the
// document, both history stacks and the live bindings. A deleted image keeps its id in `past`
// and its token in s.assets, so reusing the number would bring back the wrong photo after Undo
// (or overwrite another photo's token). The same guard covers a document reloaded from the
// Store with ids this window never issued.
function allocateImageId(s) {
    const live = new Set();
    imageIds(s.doc, live);
    if (Array.isArray(s.past)) for (let i = 0; i < s.past.length; i++) imageIds(s.past[i], live);
    if (Array.isArray(s.future)) for (let i = 0; i < s.future.length; i++) imageIds(s.future[i], live);
    if (s.assets instanceof Map) for (const id of s.assets.keys()) live.add(id);
    let n = Number.isInteger(s.imageSeq) ? s.imageSeq : 0;
    for (const id of live) n = Math.max(n, imageIdNumber(id));
    do { n += 1; } while (n <= IMAGE.maxId && live.has("image-" + n));
    if (n > IMAGE.maxId) return null;
    s.imageSeq = n;
    return "image-" + n;
}
// Projection for the Store and for comparing what the Store can hold. Vectors pass through by
// reference; an image survives only when it can be rebuilt on a reload (a file with a validated
// relative path). A clipboard capture has no bytes and no reference, so it is session-only: it
// stays in memory and in the undo stacks, and it never reaches `drawings`. Duplicate ids are
// resolved deterministically (first occurrence wins), so a merged record can never bind one
// token to two pieces or link a piece to another file.
function forStore(doc) {
    if (!Array.isArray(doc)) return [];
    const seen = new Set(), out = [];
    for (let i = 0; i < doc.length; i++) {
        const o = doc[i];
        if (!o || o.type !== "image") { out.push(o); continue; }
        const piece = imagePiece(o);
        if (!piece || piece.source !== "file" || !piece.path) continue;
        if (seen.has(piece.id)) continue;
        seen.add(piece.id);
        out.push(piece);
    }
    return out;
}
function imageIdNumber(value) {
    if (typeof value !== "string" || !IMAGE.idPattern.test(value)) return 0;
    return Number(value.slice(6));
}
// Content comparison that ignores key order (the Store round-trips keys sorted) but keeps array
// order, so z-order and points still matter. This is the comparison the controller must use
// instead of a textual one now that the Store and memory can differ in the clipboard intent.
function sameDoc(a, b) {
    if (a === b) return true;
    if (Array.isArray(a) || Array.isArray(b)) {
        if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) if (!sameDoc(a[i], b[i])) return false;
        return true;
    }
    if (a && b && typeof a === "object" && typeof b === "object") {
        const left = Object.keys(a), right = Object.keys(b);
        if (left.length !== right.length) return false;
        left.sort(); right.sort();
        for (let i = 0; i < left.length; i++) {
            if (left[i] !== right[i] || !sameDoc(a[left[i]], b[right[i]])) return false;
        }
        return true;
    }
    return false;
}
function clean(doc) {
    return Array.isArray(doc) ? doc.map(o=>{
        // An image piece is rebuilt from its whitelist and dropped when it is not recoverable.
        if(o && o.type==="image") return imagePiece(o);
        // A free note is type "text"; a sticky card is type "sticky". Both own their text.
        if(o.type==="text" || o.type==="sticky" || !("text" in o)) return o;
        const {text,...shape}=o;
        return shape;
    }).filter((o)=>o!==null) : [];
}
function state(doc) {
    // Loading is the Store boundary: anything that could not have been written as a reference
    // (a clipboard capture, a file without a path, a duplicate id) is dropped here, so a reload
    // can never show an orphan placeholder or bind a token to a foreign file.
    return { doc: forStore(clean(doc)), past: [], future: [], sel: -1, selSet: null,
        zoom: 1, x: 0, y: 0, tool: "pen", drag: null,
        style: { ...S.DEFAULTS },
        // Session-only: id -> image token. Never part of doc, past or future, so nothing here
        // can be persisted; m.image.prune() reports tokens the history no longer needs.
        assets: new Map(),
        // Session-only: id -> the identity {source,path} the token was bound to. It is what lets
        // prune() drop a handle when another writer reuses the id for a different picture.
        assetIdentity: new Map(),
        // Last image number issued by this state; m.image.create() raises it and never reuses a
        // number that any live copy still holds.
        imageSeq: 0 };
}
// The write boundary: every document that becomes the current one (and therefore every copy
// the history can restore) has its image pieces rebuilt from the whitelist. A caller that
// patches a style field onto an image through the generic inspector would otherwise store a key
// the loader strips, and the next reload would look like an external change and reset history.
// Only a piece that actually drifted is rebuilt, so a drawing without images pays one scan.
function normalizeDoc(doc) {
    let changed = false;
    const seen = new Set();
    const out = [];
    for (let i = 0; i < doc.length; i++) {
        const o = doc[i];
        if (!o || o.type !== "image") { out.push(o); continue; }
        const piece = imagePiece(o);
        if (!piece) { changed = true; continue; }
        // One id, one piece: a duplicate would make the binding ambiguous and could paint a
        // foreign file over a local capture. The first occurrence wins, deterministically.
        if (seen.has(piece.id)) { changed = true; continue; }
        seen.add(piece.id);
        if (JSON.stringify(piece) !== JSON.stringify(o)) { changed = true; out.push(piece); continue; }
        out.push(o);
    }
    return changed ? out : doc;
}
function commit(s, doc) {
    const next = normalizeDoc(doc);
    s.past.push(s.doc);
    if (s.past.length > limit) s.past.shift();
    s.future = []; s.doc = next;
    return true;
}
function history(s, back) {
    const from = back ? s.past : s.future;
    if (!from.length) return false;
    (back ? s.future : s.past).push(s.doc);
    s.doc = from.pop(); s.sel = -1; s.selSet = null; s.drag = null; return true;
}
function world(s, x, y) { return [(x-s.x)/s.zoom, (y-s.y)/s.zoom]; }
function scale(s, factor, x, y) {
    const p = world(s,x,y);
    s.zoom = Math.max(.25, Math.min(4,s.zoom*factor));
    s.x = x-p[0]*s.zoom; s.y = y-p[1]*s.zoom;
}
function bounds(o) {
    // An image is a filled card: its box comes from its top-left anchor and placed size.
    if(o.type==="image") { const [x,y]=o.p[0]; return [x,y,x+o.w,y+o.h]; }
    let l=Infinity,t=Infinity,r=-Infinity,b=-Infinity;
    for (const [x,y] of o.p) {
        l=Math.min(l,x); t=Math.min(t,y); r=Math.max(r,x); b=Math.max(b,y);
    }
    if (o.type==="text") return T.frame(o);
    if (o.type==="sticky") return T.stickyFrame(o);
    return [l,t,r,b];
}
function near(p,a,b) {
    const x=b[0]-a[0], y=b[1]-a[1];
    const k=Math.max(0,Math.min(1,((p[0]-a[0])*x+(p[1]-a[1])*y)/(x*x+y*y||1)));
    return Math.hypot(a[0]+k*x-p[0],a[1]+k*y-p[1]);
}
function inBox(p,l,t,r,b) { return p[0]>=l&&p[0]<=r&&p[1]>=t&&p[1]<=b; }
function inEllipse(p,cx,cy,rx,ry) {
    if(!rx||!ry) return false;
    const x=(p[0]-cx)/rx, y=(p[1]-cy)/ry;
    return x*x+y*y<=1;
}
function cross(a,b,c,d) {
    const o=(p,q,r)=>(q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0]);
    return (o(a,b,c)>0)!==(o(a,b,d)>0)&&(o(c,d,a)>0)!==(o(c,d,b)>0);
}
// Shortest distance between two segments; each endpoint-to-segment pair covers the rest.
function segDist(a,b,c,d) {
    if(cross(a,b,c,d)) return 0;
    return Math.min(near(a,c,d),near(b,c,d),near(c,a,b),near(d,a,b));
}
function edgeDist(a,b,l,t,r,d) {
    const c=[[l,t],[r,t],[r,d],[l,d]];
    let m=Infinity;
    for(let i=0;i<4;i++) m=Math.min(m,segDist(a,b,c[i],c[(i+1)%4]));
    return m;
}
function boxDist(a,b,l,t,r,d) {
    if(inBox(a,l,t,r,d)||inBox(b,l,t,r,d)) return 0;
    return edgeDist(a,b,l,t,r,d);
}
// Enough samples that the chord sagitta stays well under the hit tolerance, capped for huge
// ellipses: a fixed 64 under-samples a large outline and misses a sweep just outside it.
function ellipseSamples(l,t,r,b,tol) {
    const cx=(l+r)/2, cy=(t+b)/2, rx=(r-l)/2, ry=(b-t)/2, out=[];
    const n=Math.max(48,Math.min(SWEEP.sampleCap,Math.ceil(Math.PI*Math.sqrt(2*Math.max(rx,ry)/Math.max(tol,.5)))));
    for(let i=0;i<n;i++){
        const u=2*Math.PI*i/n;
        out.push([cx+rx*Math.cos(u),cy+ry*Math.sin(u)]);
    }
    return out;
}
// The eraser needs the painted extent, not only the shaft: an arrowhead reaches past o.p.
function eraserBounds(o) {
    const box=bounds(o);
    if(o.type==="arrow") for(const tip of arrowTips(o)) {
        box[0]=Math.min(box[0],tip[0]); box[1]=Math.min(box[1],tip[1]);
        box[2]=Math.max(box[2],tip[0]); box[3]=Math.max(box[3],tip[1]);
    }
    return box;
}
// Whether the capsule swept by segment a-b touches the object's painted geometry. Bounds reject
// first; hollow shapes keep their empty interior, so only their outline counts.
function sweepObject(o,box,a,b,r) {
    const [l,t,rr,d]=box, pad=r+reach(o)+1;
    if(Math.max(a[0],b[0])+pad<l||Math.min(a[0],b[0])-pad>rr||
       Math.max(a[1],b[1])+pad<t||Math.min(a[1],b[1])-pad>d) return false;
    if(o.type==="text"||o.type==="sticky") return boxDist(a,b,l,t,rr,d)<=r;
    // A photo is solid, like a filled rect: crossing its box erases it.
    if(o.type==="image") return boxDist(a,b,l,t,rr,d)<=r;
    if(o.type==="ellipse") {
        const cx=(l+rr)/2, cy=(t+d)/2, rx=(rr-l)/2, ry=(d-t)/2;
        if(!rx||!ry) return false;
        // The stroke straddles the outline: a solid shape's paint reaches half a stroke outward.
        const tol=r+reach(o);
        if(o.fill!=="none"&&(inEllipse(a,cx,cy,rx,ry)||inEllipse(b,cx,cy,rx,ry))) return true;
        const pts=ellipseSamples(l,t,rr,d,tol);
        for(let i=0;i<pts.length;i++) if(segDist(a,b,pts[i],pts[(i+1)%pts.length])<=tol) return true;
        // A short tangent segment can fall between two polygon vertices; refine along the segment
        // with the analytic point test, capped so a fast sweep stays bounded.
        const len=Math.hypot(b[0]-a[0],b[1]-a[1]);
        const steps=Math.min(64,Math.max(1,Math.ceil(len/(tol/2))));
        for(let i=0;i<=steps;i++){
            const u=i/steps, p=[a[0]+(b[0]-a[0])*u,a[1]+(b[1]-a[1])*u];
            if(ellipseHit(p,l,t,rr,d,tol,o.fill!=="none")) return true;
        }
        return false;
    }
    if(o.type==="rect") {
        if(l===rr||t===d) return false;
        return o.fill!=="none"?boxDist(a,b,l,t,rr,d)<=r+reach(o):edgeDist(a,b,l,t,rr,d)<=r+reach(o);
    }
    const tol=r+reach(o), pts=o.p;
    if(pts.length===1) return near(pts[0],a,b)<=tol;
    for(let i=1;i<pts.length;i++) if(segDist(a,b,pts[i-1],pts[i])<=tol) return true;
    if(o.type==="arrow") for(const tip of arrowTips(o)) if(segDist(a,b,o.p[o.p.length-1],tip)<=tol) return true;
    return false;
}
// One new segment per pointer event: a fast jump is a capsule, so nothing between the samples is
// missed. Only objects not already hit are tested, and each test rejects by bounds first.
function sweep(s,g,a,b) {
    const r=SWEEP.width/(2*s.zoom);
    for(let i=0;i<s.doc.length;i++) {
        if(!g.hit.has(i)&&sweepObject(s.doc[i],g.box[i],a,b,r)) g.hit.add(i);
    }
}
// In the first quadrant, the closest ellipse point has coordinates
// (a²x/(t+a²), b²y/(t+b²)). Solve the monotone ellipse equation for t.
function ellipseHit(p,l,t,r,b,tol,filled) {
    let a=(r-l)/2, c=(b-t)/2, x=Math.abs(p[0]-l-a), y=Math.abs(p[1]-t-c);
    if(a<c){[a,c]=[c,a];[x,y]=[y,x];}
    if(!c) return false; // SVG does not paint a zero-radius ellipse.
    const inside=(x/a)**2+(y/c)**2<=1;
    if(filled && inside) return true;
    if(a===c) return Math.abs(Math.hypot(x,y)-a)<=tol;
    const aa=a*a, cc=c*c;
    if(!y){
        const u=Math.min(1,a*x/(aa-cc));
        return Math.hypot(a*u-x,c*Math.sqrt(1-u*u))<=tol;
    }
    // Solve for t+c² instead of t, to avoid cancellation near the major axis.
    let lo=0, hi=Math.hypot(a*x,c*y);
    for(let j=0;j<52;j++){
        const mid=(lo+hi)/2;
        if((a*x/(mid+aa-cc))**2+(c*y/mid)**2>1) lo=mid; else hi=mid;
    }
    return Math.hypot(aa*x/(hi+aa-cc)-x,cc*y/hi-y)<=tol;
}
function arrowTips(o){
    const a=o.p[0], b=o.p[o.p.length-1],theta=Math.atan2(b[1]-a[1],b[0]-a[0]);
    return [-.5,.5].map(k=>[b[0]-(8+o.width)*Math.cos(theta+k),b[1]-(8+o.width)*Math.sin(theta+k)]);
}
// A variable pen paints an outline up to 1.55x its nominal width from the centerline, so hit
// and sweep tolerances must use the painted reach, not only half the stored width. Every other
// shape keeps exactly the old width/2: existing hit tests and documents are unchanged.
function reach(o){
    // An image has no stroke of its own; its hit area is its box.
    if(o.type==="image") return 0;
    // A card already has a real frame; adding half its width would make its hit area enormous.
    if(o.type==="sticky") return 0;
    if(o.type!=="pen"||!o.penMode||o.penMode==="monoline") return o.width/2;
    const factor=o.penMode==="fountain"?S.PEN.fountain.max:o.penMode==="pen"?S.PEN.pen.max:1;
    return o.width/2*factor;
}
// Two bands, one rule: every vector object is hit before any image, and each band keeps the
// document's top-down order. A photo therefore never steals a click from the ink drawn over it,
// while two overlapping images still resolve to the one placed last. A drawing with no image
// takes the same path it always did: the second pass finds nothing to test.
function hit(s,p) {
    for(let pass=0;pass<2;pass++) {
        for(let i=s.doc.length-1;i>=0;i--) {
            const o=s.doc[i];
            if((o.type==="image")!==(pass===1)) continue;
            const [l,t,r,b]=bounds(o), d=6/s.zoom+reach(o);
            if(o.type==="image"){
                if(p[0]>=l&&p[0]<=r&&p[1]>=t&&p[1]<=b) return i;
                continue;
            }
            if(o.type==="arrow" && arrowTips(o).some(v=>near(p,v,o.p[o.p.length-1])<=d)) return i;
            if(p[0]<l-d||p[0]>r+d||p[1]<t-d||p[1]>b+d) continue;
            if(o.type==="text"||o.type==="sticky") return i;
            if(o.type==="ellipse"){
                if(ellipseHit(p,l,t,r,b,d,o.fill!=="none")) return i;
                continue;
            }
            if(o.type==="rect"){
                if(l===r||t===b) continue;
                if(o.fill!=="none" && p[0]>=l&&p[0]<=r&&p[1]>=t&&p[1]<=b) return i;
                const corners=[[l,t],[r,t],[r,b],[l,b]];
                if(corners.some((v,j)=>near(p,v,corners[(j+1)%4])<=d)) return i;
                continue;
            }
            if(o.p.some((v,j)=>near(p,v,o.p[j-1]||v)<=d)) return i;
        }
    }
    return -1;
}
// ------------------------------------------------------------- selection --
// s.sel stays the legacy single/primary index so the inspector, the single drag and the
// eraser keep working unchanged. s.selSet is the optional larger set produced by the lasso;
// it is only effective while it contains s.sel. Selecting never touches doc, past or future.
function selection(s) {
    if (!s || !Array.isArray(s.doc) || !Number.isInteger(s.sel) || s.sel < 0 || s.sel >= s.doc.length) return [];
    if (!Array.isArray(s.selSet) || !s.selSet.includes(s.sel)) return [s.sel];
    const seen = new Set(), out = [];
    for (const i of s.selSet) {
        if (!Number.isInteger(i) || i < 0 || i >= s.doc.length || seen.has(i)) continue;
        seen.add(i); out.push(i);
    }
    out.sort((a, b) => a - b);
    return out.length ? out : [s.sel];
}
function clearSelection(s) {
    if (!s) return false;
    s.sel = -1; s.selSet = null;
    return true;
}
function selectOnly(s, index) {
    if (!s || !Array.isArray(s.doc)) return -1;
    if (!Number.isInteger(index) || index < 0 || index >= s.doc.length) {
        clearSelection(s); return -1;
    }
    s.sel = index; s.selSet = null;
    return index;
}
// Validates and dedupes. Invalid entries are ignored here because this is a gesture result;
// the primary is the topmost member, mirroring the single-selection hit order. No document
// or history write happens, so a selection is never a Store change.
function selectMany(s, indices) {
    if (!s || !Array.isArray(s.doc)) return 0;
    const seen = new Set(), out = [];
    for (const i of Array.isArray(indices) ? indices : []) {
        if (!Number.isInteger(i) || i < 0 || i >= s.doc.length || seen.has(i)) continue;
        seen.add(i); out.push(i);
    }
    out.sort((a, b) => a - b);
    if (!out.length) { clearSelection(s); return 0; }
    s.selSet = out; s.sel = out[out.length - 1];
    return out.length;
}
// Strict variant for deletion: one bad index rejects the whole request, so a stale gesture
// can never delete a different set than the one it validated.
function deleteIndices(s, indices) {
    if (!s || !Array.isArray(s.doc) || !Array.isArray(indices) || !indices.length) return false;
    const gone = new Set();
    for (const i of indices) {
        if (!Number.isInteger(i) || i < 0 || i >= s.doc.length) return false;
        gone.add(i);
    }
    if (!gone.size) return false;
    const next = s.doc.filter((_, i) => !gone.has(i));
    clearSelection(s);
    return commit(s, next);
}
function remove(s) {
    return deleteIndices(s, selection(s));
}

// ------------------------------------------------------------ text editor --
// The legacy Texto path stays in start(); these are for the in-situ editor. create returns
// the new index (0 is valid) or -1; edit/resize return true only on a real commit. Empty text
// is never written, and an unchanged line/size is a no-op that does not consume undo.
function createText(s, x, y, value, options) {
    if (!s || !Array.isArray(s.doc) || !Number.isFinite(x) || !Number.isFinite(y)) return -1;
    const text = T.normalize(value);
    if (!text) return -1;
    const point = world(s, x, y);
    if (!Number.isFinite(point[0]) || !Number.isFinite(point[1])) return -1;
    const px = T.normalizeSize(options && options.fontSize);
    const o = { ...S.shapeStyle("text", s.style), type: "text", p: [point], text };
    if (px !== T.DEFAULT) o.fontSize = px;
    commit(s, s.doc.concat([o]));
    return s.doc.length - 1;
}
function editText(s, index, value) {
    if (!s || !Array.isArray(s.doc) || !Number.isInteger(index) || index < 0 || index >= s.doc.length) return false;
    const o = s.doc[index];
    if (!o || o.type !== "text") return false;
    const text = T.normalize(value);
    if (!text || text === o.text) return false;
    return commit(s, s.doc.map((item, i) => i === index ? { ...o, text } : item));
}
// ------------------------------------------------------------ sticky editor --
// A sticky card is a separate model: opaque paper, wrapped multiline text and its own width.
// create/edit commit one undo step (or nothing). The position is a screen point converted to
// document space, like the free note, and the text limit is rejected instead of truncated.
function createSticky(s, x, y, value, options) {
    if (!s || !Array.isArray(s.doc) || !Number.isFinite(x) || !Number.isFinite(y)) return -1;
    const opts = options || {};
    const style = s.style || {};
    const w = T.stickyWidth({ w: opts.width !== undefined ? opts.width : style.stickyWidth });
    const px = T.stickySize({ fontSize: opts.fontSize !== undefined ? opts.fontSize : style.stickyFont });
    const text = T.normalizeSticky(value, { width: w, fontSize: px });
    if (!text) return -1;
    const point = world(s, x, y);
    if (!Number.isFinite(point[0]) || !Number.isFinite(point[1])) return -1;
    const o = { ...S.shapeStyle("sticky", s.style), type: "sticky", p: [point], text };
    if (w !== T.STICKY.width) o.w = w;
    if (px !== T.STICKY.fontSize) o.fontSize = px;
    commit(s, s.doc.concat([o]));
    return s.doc.length - 1;
}
function editSticky(s, index, value) {
    if (!s || !Array.isArray(s.doc) || !Number.isInteger(index) || index < 0 || index >= s.doc.length) return false;
    const o = s.doc[index];
    if (!o || o.type !== "sticky") return false;
    const text = T.normalizeSticky(value, { width: T.stickyWidth(o), fontSize: T.stickySize(o) });
    if (!text || text === o.text) return false;
    return commit(s, s.doc.map((item, i) => i === index ? { ...o, text } : item));
}

function resizeText(s, index, size) {
    if (!s || !Array.isArray(s.doc) || !Number.isInteger(index) || index < 0 || index >= s.doc.length) return false;
    const o = s.doc[index];
    if (!o || o.type !== "text") return false;
    if (typeof size !== "number" || !Number.isFinite(size)) return false;
    const px = T.normalizeSize(size);
    if (T.size(o) === px) return false;
    const next = T.resized(o, px);
    return commit(s, s.doc.map((item, i) => i === index ? next : item));
}

// ---------------------------------------------------------------- lasso --
function polygonInside(p, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[i], b = poly[j];
        if ((a[1] > p[1]) !== (b[1] > p[1]) &&
            p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    return inside;
}
function polygonDistance(p, poly) {
    let min = Infinity;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        min = Math.min(min, near(p, poly[j], poly[i]));
    }
    return min;
}
function polygonArea(poly) {
    let sum = 0;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        sum += (poly[j][0] * poly[i][1] - poly[i][0] * poly[j][1]);
    }
    return Math.abs(sum) / 2;
}
const SAMPLE_MAX = 256;
// Adds evenly spaced points along a-b, at most `step` document points apart and never past
// the per-object cap. This is what stops a long segment from slipping through a concave
// notch between two corner samples.
function addSegment(out, a, b, step) {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.min(SAMPLE_MAX - out.length, Math.ceil(len / step)));
    for (let k = 0; k < n && out.length < SAMPLE_MAX; k++) {
        const u = k / n;
        out.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]);
    }
}
function rectSamples(l, t, r, b, step) {
    const out = [], sides = [[l, t, r, t], [r, t, r, b], [r, b, l, b], [l, b, l, t]];
    for (const [x1, y1, x2, y2] of sides) {
        if (out.length >= SAMPLE_MAX) break;
        addSegment(out, [x1, y1], [x2, y2], step);
    }
    return out;
}
// Deterministic painted-geometry samples. A sampled outline plus the stroke reach is a
// stronger and more predictable criterion than "the object's bounds sit inside the lasso's
// bounding box": a concave lasso can share that box without enclosing anything.
function objectSamples(o, box, step) {
    const [l, t, r, b] = box;
    if (o.type === "text" || o.type === "sticky" || o.type === "rect" || o.type === "image") {
        if (r - l < .01 || b - t < .01) return [];
        return rectSamples(l, t, r, b, step);
    }
    if (o.type === "ellipse") {
        const cx = (l + r) / 2, cy = (t + b) / 2, rx = (r - l) / 2, ry = (b - t) / 2;
        if (rx < .01 || ry < .01) return [];
        const perimeter = Math.PI * (3 * (rx + ry) - Math.sqrt((3 * rx + ry) * (rx + 3 * ry)));
        const n = Math.max(32, Math.min(128, Math.ceil(perimeter / step)));
        const out = [];
        for (let i = 0; i < n; i++) {
            const u = 2 * Math.PI * i / n;
            out.push([cx + rx * Math.cos(u), cy + ry * Math.sin(u)]);
        }
        return out;
    }
    const pts = o.p;
    if (!Array.isArray(pts) || !pts.length) return [];
    if (pts.length === 1) return [pts[0]];
    const out = [];
    const stride = Math.max(1, Math.ceil((pts.length - 1) / 32));
    for (let i = 0; i < pts.length - 1 && out.length < SAMPLE_MAX; i += stride) {
        addSegment(out, pts[i], pts[Math.min(pts.length - 1, i + stride)], step);
    }
    if (out[out.length - 1] !== pts[pts.length - 1] && out.length < SAMPLE_MAX) out.push(pts[pts.length - 1]);
    if (o.type === "arrow") {
        for (const tip of arrowTips(o)) {
            if (out.length >= SAMPLE_MAX) break;
            out.push(tip);
        }
    }
    return out;
}
function lassoPick(doc, points, zoom) {
    if (!Array.isArray(points) || points.length < LASSO.minPoints) return [];
    const poly = points.filter((p, i) => i === 0 || p[0] !== points[i - 1][0] || p[1] !== points[i - 1][1]);
    const last = poly[poly.length - 1], first = poly[0];
    if (poly.length > 1 && last[0] === first[0] && last[1] === first[1]) poly.pop();
    if (poly.length < LASSO.minPoints) return [];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of poly) {
        minX = Math.min(minX, p[0]); minY = Math.min(minY, p[1]);
        maxX = Math.max(maxX, p[0]); maxY = Math.max(maxY, p[1]);
    }
    const z = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
    if (polygonArea(poly) < LASSO.minArea / (z * z)) return [];
    const padding = LASSO.padding / z, out = [];
    for (let i = 0; i < doc.length; i++) {
        const o = doc[i];
        if (!o) continue;
        const box = eraserBounds(o);
        if (box[0] < minX || box[2] > maxX || box[1] < minY || box[3] > maxY) continue;
        const samples = objectSamples(o, box, Math.max(8, padding * 2));
        if (!samples.length) continue;
        const margin = padding + (o.type === "text" || o.type === "sticky" ? 0 : reach(o));
        let ok = true;
        for (const p of samples) {
            if (!polygonInside(p, poly) || polygonDistance(p, poly) < margin) { ok = false; break; }
        }
        if (ok) out.push(i);
    }
    return out;
}

// ---------------------------------------------------------- image placement --
// Placed size: a photo is never upscaled past its own pixels and never wider than the fit box,
// so a 640x480 capture lands as 480x360 document points and a 32x32 icon stays 32x32. The
// aspect ratio is preserved; the box is the hit area, the selection frame and the culling box.
function imageFit(width, height) {
    if (!positiveNumber(width) || !positiveNumber(height)) return null;
    const k = Math.min(1, IMAGE.fit / Math.max(width, height));
    const w = Math.max(IMAGE.minSize, Math.round(width * k * 2) / 2);
    const h = Math.max(IMAGE.minSize, Math.round(height * k * 2) / 2);
    return { w: w, h: h };
}
// One new image is one undo step, like every other create. The screen point is the center of
// the placed piece. A file piece must carry the validated relative path the adapter returned;
// a clipboard capture has none. No handle, token or byte is written into the document.
function createImage(s, x, y, asset) {
    if (!s || !Array.isArray(s.doc)) return -1;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return -1;
    if (!asset || typeof asset !== "object") return -1;
    if (typeof asset.token !== "string" || !asset.token || asset.token.length > 128) return -1;
    const source = IMAGE_SOURCES.indexOf(asset.source) >= 0 ? asset.source : null;
    if (!source) return -1;
    const box = imageFit(asset.width, asset.height);
    if (!box) return -1;
    const path = source === "file" ? relativeRef(asset.path) : null;
    if (source === "file" && !path) return -1;
    const id = allocateImageId(s);
    if (!id) return -1;
    const point = world(s, x, y);
    if (!Number.isFinite(point[0]) || !Number.isFinite(point[1])) return -1;
    const round = (v) => Math.round(v * 100) / 100;
    const o = { type: "image", id: id,
        p: [[round(point[0] - box.w / 2), round(point[1] - box.h / 2)]],
        w: box.w, h: box.h, source: source, path: path };
    commit(s, s.doc.concat([o]));
    if (!(s.assets instanceof Map)) s.assets = new Map();
    if (!(s.assetIdentity instanceof Map)) s.assetIdentity = new Map();
    s.assets.set(id, asset.token);
    s.assetIdentity.set(id, imageIdentity(o));
    return s.doc.length - 1;
}
// Session binding: id -> token. bind() is for a piece already in the document (rehydration);
// it refuses an unknown id so a stale token cannot be attached to a different piece.
function imageToken(s, id) {
    if (!s || !(s.assets instanceof Map) || typeof id !== "string") return null;
    const token = s.assets.get(id);
    if (typeof token !== "string") return null;
    const seen = s.assetIdentity instanceof Map ? s.assetIdentity.get(id) : undefined;
    if (seen === undefined) return token;               // legacy state or a fixture binding
    // The id is still on the board but names another file/capture: the handle is stale and must
    // not be painted (prune() releases it on the next update). An id that only survives in the
    // history Undo can restore keeps its token, as before.
    const piece = Array.isArray(s.doc) ? s.doc.find((o) => o && o.type === "image" && o.id === id) : null;
    if (piece && imageIdentity(piece) !== seen) return null;
    return token;
}
function bindImage(s, id, token) {
    if (!s || !Array.isArray(s.doc)) return false;
    if (typeof id !== "string" || typeof token !== "string" || !token) return false;
    const piece = s.doc.find((o) => o && o.type === "image" && o.id === id);
    if (!piece) return false;
    if (!(s.assets instanceof Map)) s.assets = new Map();
    if (!(s.assetIdentity instanceof Map)) s.assetIdentity = new Map();
    s.assets.set(id, token);
    s.assetIdentity.set(id, imageIdentity(piece));
    return true;
}
// Liveness is doc + past + future: an image removed by an edit still needs its handle while
// Undo can bring it back. Once a history trim or a new commit drops the last copy, the token is
// returned so the controller releases it. Nothing here releases on its own and a lock never
// touches this map, so locking cannot drop an image that is still drawn.
function pruneImages(s) {
    if (!s || !(s.assets instanceof Map) || !s.assets.size) return [];
    const live = new Set();
    const mark = (doc) => {
        if (!Array.isArray(doc)) return;
        for (let i = 0; i < doc.length; i++) {
            const o = doc[i];
            if (o && o.type === "image" && typeof o.id === "string") live.add(o.id);
        }
    };
    mark(s.doc);
    // past/future are lists of documents, not a document: every historical copy keeps an id
    // alive, because Undo can still restore that exact array.
    for (let i = 0; i < s.past.length; i++) mark(s.past[i]);
    for (let i = 0; i < s.future.length; i++) mark(s.future[i]);
    // A live id keeps its binding only while the document still holds the SAME piece: another
    // window can reuse "image-1" for another path, or turn a capture into a file, without ever
    // deleting the id. Keeping the old handle would paint the previous picture under the new path
    // (and would stop rehydration from reading the new one, because the id looks bound).
    const current = new Map();
    if (Array.isArray(s.doc)) for (const o of s.doc) if (o && o.type === "image" && typeof o.id === "string") current.set(o.id, imageIdentity(o));
    const identities = s.assetIdentity instanceof Map ? s.assetIdentity : null;
    const keep = new Set();
    for (const id of live) {
        if (typeof s.assets.get(id) !== "string") continue;
        const seen = identities ? identities.get(id) : undefined;
        const now = current.get(id);
        // No recorded identity (legacy), or the id only survives in the history Undo can restore.
        if (seen === undefined || now === undefined) { keep.add(id); continue; }
        if (seen === now) keep.add(id);
    }
    // A token stays owned while any kept id still points at it: two pieces can share one host
    // handle (same ImageId for repeated bytes), and releasing it for one would blank the other.
    const held = new Set();
    for (const id of keep) held.add(s.assets.get(id));
    const free = [];
    for (const [id, token] of s.assets) {
        if (keep.has(id)) continue;
        s.assets.delete(id);
        if (identities) identities.delete(id);
        if (held.has(token)) continue;
        if (free.indexOf(token) < 0) free.push(token);
    }
    return free;
}
function clearImages(s) {
    if (!s || !(s.assets instanceof Map) || !s.assets.size) return [];
    const tokens = [];
    for (const token of s.assets.values()) if (tokens.indexOf(token) < 0) tokens.push(token);
    s.assets.clear();
    if (s.assetIdentity instanceof Map) s.assetIdentity.clear();
    return tokens;
}
// Placed images in document order, in document points, without the token: the render bridge
// resolves each id through imageToken() and the adapter's forRender(). Images are painted as
// a bottom band, so this order is the stable stacking order among them.
function placements(s) {
    const out = [];
    if (!s || !Array.isArray(s.doc)) return out;
    // A drag moves a preview, not the document (the same substitution svg() makes), so the
    // caller's photo layer follows the pointer and finish() writes the final position once.
    const g = s.drag;
    const dragging = g && g.tool === "select" && g.preview && g.preview.type === "image" ? s.sel : -1;
    for (let i = 0; i < s.doc.length; i++) {
        let o = s.doc[i];
        if (!o || o.type !== "image") continue;
        if (i === dragging) o = g.preview;
        const box = bounds(o);
        out.push({ id: o.id, x: box[0], y: box[1], w: box[2] - box[0], h: box[3] - box[1],
            source: o.source, path: o.path });
    }
    return out;
}
// Adopting a Store document without losing the session's own captures. `stored` comes from the
// Store, so it can only be vectors and file references; a capture is memory-only. Because the
// projection leaves captures out, a capture-only difference is not a change and the document is
// not reloaded. When a change really happened and the caller vouches that the incoming document
// belongs to the same board (same server too: that check is the controller's), the captures are
// appended in their current order. A temporary whose id collides with a stored file is
// renumbered and its token moves with it, because a capture cannot be recovered by reopening a
// file and the other window's file can: the file is left unbound and the controller rehydrates
// it by path. With sameBoard false the stored document is adopted alone, never mixed.
function reconcile(s, stored, options) {
    const sameBoard = !!(options && options.sameBoard === true);
    const safe = forStore(stored);
    if (!s || !Array.isArray(s.doc)) return { doc: safe, changed: true };
    if (sameDoc(safe, forStore(s.doc))) return { doc: s.doc, changed: false };
    if (!sameBoard) return { doc: safe, changed: true };
    const kept = s.doc.filter((o) => o && o.type === "image" && o.source === "clipboard");
    if (!kept.length) return { doc: safe, changed: true };
    const used = new Set();
    imageIds(safe, used);
    const out = safe.slice();
    for (let i = 0; i < kept.length; i++) {
        const o = kept[i];
        let id = o.id;
        if (used.has(id)) {
            let next = null;
            do { next = allocateImageId(s); } while (next && used.has(next));
            if (!next) continue;   // no id left: the capture is dropped, never aliased
            id = next;
            const token = s.assets instanceof Map ? s.assets.get(o.id) : null;
            const seen = s.assetIdentity instanceof Map ? s.assetIdentity.get(o.id) : undefined;
            if (s.assets instanceof Map) s.assets.delete(o.id);
            if (s.assetIdentity instanceof Map) s.assetIdentity.delete(o.id);
            if (typeof token === "string") {
                if (!(s.assets instanceof Map)) s.assets = new Map();
                s.assets.set(id, token);
                if (seen !== undefined) {
                    if (!(s.assetIdentity instanceof Map)) s.assetIdentity = new Map();
                    s.assetIdentity.set(id, seen);
                }
            }
        }
        used.add(id);
        out.push(id === o.id ? o : { ...o, id });
    }
    return { doc: out, changed: true };
}
function sameStored(a, b) { return sameDoc(forStore(a), forStore(b)); }
function start(s,x,y,text) {
    const p=world(s,x,y), tool=s.tool; s.drag=null;
    if(tool==="hand") { s.drag={tool,x,y,ox:s.x,oy:s.y}; return false; }
    if(tool==="lasso") {
        // A freehand selection gesture. It captures document-space samples and changes no
        // selection until pointer up, so an abandoned lasso leaves everything as it was.
        s.drag={tool:"lasso",zoom:s.zoom,start:[x,y],last:p,pts:[p]};
        return false;
    }
    if(tool==="erase") {
        // A press only captures the path; the tap or the sweep commits on pointer up.
        clearSelection(s);
        s.drag={tool:"erase",board:null,start:[x,y],last:p,trail:[[x,y]],hit:new Set(),
            travel:0,box:s.doc.map(eraserBounds)};
        return false;
    }
    if(tool==="sticky") {
        // The manual sticky path is create-and-place, like Texto: the UI supplies the edited
        // multiline value; an empty or over-limit card writes nothing and leaves no drag.
        clearSelection(s);
        return createSticky(s,x,y,text,{}) >= 0;
    }
    if(tool==="select") {
        s.selSet=null;
        s.sel=hit(s,p);
        if(s.sel>=0) s.drag={tool,p,o:s.doc[s.sel],preview:s.doc[s.sel]};
    } else {
        clearSelection(s);
        const o={...S.shapeStyle(tool,s.style),type:tool,p:[p]};
        if(tool==="text"){
            o.text=String(text||"").trim().slice(0,160);
            return !!o.text && commit(s,s.doc.concat([o]));
        }
        s.drag={tool,preview:o};
    }
    return false;
}
function move(s,x,y,final=false) {
    const g=s.drag; if(!g) return;
    if(g.tool==="hand") { s.x=g.ox+x-g.x; s.y=g.oy+y-g.y; return; }
    if(g.tool==="erase") {
        const t=g.trail[g.trail.length-1], d=Math.hypot(x-t[0],y-t[1]);
        if(!d) return;
        g.travel+=d;
        const p=world(s,x,y);
        if(g.last) sweep(s,g,g.last,p);
        g.last=p;
        g.trail.push([x,y]);
        if(g.trail.length>SWEEP.trail) g.trail=g.trail.filter((_,i)=>i%2===0||i===g.trail.length-1);
        return;
    }
    if(g.tool==="lasso") {
        const p=world(s,x,y), last=g.pts[g.pts.length-1];
        const delta=Math.hypot(p[0]-last[0],p[1]-last[1]);
        if(!delta) return;
        // Screen-space spacing keeps the freehand path even at any zoom; the cap decimates
        // every other sample (keeping both ends) instead of silently dropping the rest.
        if(!final && delta*(g.zoom||s.zoom)<LASSO.step) return;
        if(g.pts.length>=LASSO.maxSamples) g.pts=g.pts.filter((v,i)=>i%2===0||i===g.pts.length-1);
        g.pts.push(p); g.last=p;
        return;
    }
    const p=world(s,x,y);
    if(g.tool==="select") {
        g.preview={...g.o,p:g.o.p.map(v=>[v[0]+p[0]-g.p[0],v[1]+p[1]-g.p[1]])};
    } else if(g.tool==="pen"||g.tool==="marker") {
        const pts=g.preview.p;
        const last=pts[pts.length-1], delta=Math.hypot(p[0]-last[0],p[1]-last[1]);
        if(delta && (final || delta*s.zoom>=1.5)){
            if(pts.length>=4096) g.preview.p=pts.filter((_,i)=>i%2===0 || i===pts.length-1);
            g.preview.p.push(p);
        }
    } else g.preview.p=[g.preview.p[0],p];
}
function finish(s,x,y) {
    const g=s.drag; if(!g) return false;
    if(g.tool==="erase") {
        move(s,x,y,true); s.drag=null;
        if(g.travel<=SWEEP.threshold) {
            const i=hit(s,world(s,g.start[0],g.start[1]));
            if(i<0) return false;
            return commit(s,s.doc.filter((_,j)=>j!==i));
        }
        if(!g.hit.size) return false;
        return commit(s,s.doc.filter((_,j)=>!g.hit.has(j)));
    }
    if(g.tool==="lasso") {
        move(s,x,y,true); s.drag=null;
        // Selecting is memory-only: finish reports no saved write, so callers must not
        // persist the Store (the controller's update(false) already only repaints).
        selectMany(s,lassoPick(s.doc,g.pts,g.zoom||s.zoom));
        return false;
    }
    move(s,x,y,true); s.drag=null;
    if(g.tool==="hand") return false;
    if(g.tool==="select") {
        if(near(g.preview.p[0],g.o.p[0],g.o.p[0])<.01) return false;
        return commit(s,s.doc.map((o,i)=>i===s.sel?g.preview:o));
    }
    return commit(s,s.doc.concat([g.preview]));
}
// Drops a gesture without writing: the document, history and Store stay as they were.
function cancel(s) {
    if(!s||!s.drag) return false;
    s.drag=null; return true;
}
// Small editor/UI surface: create/edit/resize commit one undo step (or nothing), while the
// pure helpers measure and project in document points. The controller keeps the final lock:
// call these only when the board is unlocked, persist only after a true/index result, and
// never persist a selection (selectOnly/selectMany/lasso finish return no saved write).
const text={
    create:createText,edit:editText,resize:resizeText,
    size:T.size,width:T.width,frame:T.frame,anchor:T.anchor,handle:T.handle,
    sizeFromDrag:T.sizeFromDrag,resized:T.resized,normalize:T.normalize,normalizeSize:T.normalizeSize,
    DEFAULT:T.DEFAULT,MIN:T.MIN,MAX:T.MAX,
};
// Small editor surface for the sticky card. layout/frame are pure and shared with bounds and
// paint; width/size are bounded in text.js. maxChars/maxLines are the clear editor limit.
const sticky={
    create:createSticky,edit:editSticky,
    layout:T.stickyLayout,frame:T.stickyFrame,normalize:T.normalizeSticky,
    width:T.stickyWidth,size:T.stickySize,
    DEFAULT_WIDTH:T.STICKY.width,MIN_WIDTH:T.STICKY.minWidth,MAX_WIDTH:T.STICKY.maxWidth,
    DEFAULT_FONT:T.STICKY.fontSize,MIN_FONT:T.STICKY.minFont,MAX_FONT:T.STICKY.maxFont,
    MAX_CHARS:T.STICKY.maxChars,MAX_LINES:T.STICKY.maxLines,
    DEFAULT_FILL:T.STICKY.fill,DEFAULT_INK:T.STICKY.ink,
};
// Image surface for the controller: create/bind/token/prune/clear own the session binding,
// while fit/placements/piece are pure. create() commits one undo step; the rest never write.
const image={create:createImage,fit:imageFit,bind:bindImage,token:imageToken,prune:pruneImages,clear:clearImages,
    identity:imageIdentity,sameIdentity,entryKey:imageEntryKey,placements,piece:imagePiece,forStore,reconcile,sameStored,sameDoc,
    sources:IMAGE_SOURCES.slice(),FIT:IMAGE.fit,MIN:IMAGE.minSize,ref:relativeRef};
module.exports={key,clean,state,commit,history,world,scale,bounds,arrowTips,reach,remove,start,move,finish,cancel,eraser:SWEEP,
    selection,selectOnly,selectMany,clearSelection,deleteIndices,sameDoc,text,sticky,image,lasso:LASSO};
