const {bounds,arrowTips,eraser,selection}=require("./model");
let table;
const glyphs=()=>table||(table=require("./glyphs"));
const notes=require("./text");
const theme=require("./theme");
const S=require("./canvas-style");
const alpha=(o,dim)=>dim?o.opacity*eraser.preview:o.opacity;
// Committed documents are immutable, so their painted SVG and their bounds can be reused.
// Preview objects (pen/select) mutate in place and are never cached: a pen preview is the same
// object gaining points on every event, and a stale cached path would freeze the stroke.
// The cache is FIFO-bounded: a long history cannot keep one painted string per object alive.
// Light and dark paint different inks, so each object holds one string per scheme.
const CACHE_MAX=2048,cache=new Map();
function entry(o){
    let e=cache.get(o);
    if(e)return e;
    if(cache.size>=CACHE_MAX)cache.delete(cache.keys().next().value);
    e={};cache.set(o,e);return e;
}
function cachedBounds(o){
    const e=entry(o);
    if(e.bounds)return e.bounds;
    const box=bounds(o);e.bounds=box;return box;
}
function cachedShape(o,dark){
    const e=entry(o),slot=dark?"shapeDark":"shapeLight";
    if(e[slot]!==undefined)return e[slot];
    const out=buildShape(o,false,dark);e[slot]=out;return out;
}
// Rune's SVG rasterizer has no font database: <text> is dropped, so a note is painted as
// outlines from Liberation Sans (SIL OFL 1.1, see LICENSE-LiberationSans.txt). One <g> keeps
// the note in the document's z-order, and scaling the outlines keeps it sharp at every zoom.
function glyphPaths(text) {
    const missing=glyphs().chars[63];
    let pen=0, paths="";
    for (const ch of text) {
        const g=glyphs().chars[ch.codePointAt(0)] || (ch===" "?null:missing);
        if(!g) { if(ch===" ") pen+=glyphs().chars[32][0]; continue; }
        if(g[1]) paths+=`<path transform="translate(${pen} 0)" d="${g[1]}"/>`;
        pen+=g[0];
    }
    return paths;
}
function note(o,dim,dark) {
    // The optional size is in document points; without it this is exactly 16, so old notes
    // keep their byte-identical outlines.
    const size=notes.size(o), unit=size/glyphs().em, x=o.p[0][0], y=o.p[0][1];
    const text=String(o.text).replace(/\r\n?/g," ").replace(/\t/g,"    ");
    return `<g transform="translate(${x} ${y}) scale(${unit} ${-unit})" fill="${theme.ink(o.ink,dark)}" opacity="${alpha(o,dim)}">${glyphPaths(text)}</g>`;
}
// A sticky card is its own model: an opaque paper rectangle (never themed, so the same card
// reads on dark and white) plus wrapped vector lines from the shared glyph table. The card is
// painted inside one group so eraser dimming affects paper and text together.
function sticky(o,dim,dark) {
    const L=notes.stickyLayout(o), [l,t]=L.frame, unit=L.fontSize/glyphs().em;
    const ink=o.ink||notes.STICKY.ink, fill=o.fill||notes.STICKY.fill;
    const x=l+L.padding;
    let lines="";
    for(let i=0;i<L.lines.length;i++){
        const y=t+L.padding+L.fontSize+i*L.lineHeight;
        const paths=glyphPaths(L.lines[i]);
        if(paths) lines+=`<g transform="translate(${x} ${y}) scale(${unit} ${-unit})">${paths}</g>`;
    }
    return `<g opacity="${alpha(o,dim)}"><rect x="${l}" y="${t}" width="${L.width}" height="${L.height}" fill="${fill}" stroke="${notes.STICKY.border}" stroke-width="1"/><g fill="${ink}">${lines}</g></g>`;
}
// A marker is one wide path with one element opacity: a self-crossing stroke cannot darken
// where it crosses itself, and nothing below it is rewritten (it is paint, not an eraser).
function marker(o,dim,dark) {
    const ink=theme.ink(o.ink,dark), op=alpha(o,dim);
    const path="M"+o.p.map((v)=>v.join(" ")).join(" L");
    return `<path d="${path}" fill="none" stroke="${ink}" stroke-width="${o.width}" opacity="${op}" stroke-linecap="round" stroke-linejoin="round"/>`;
}
// ------------------------------------------------------------- image band --
// A placed photo cannot be embedded in this SVG: Rune rasterizes it without any file access and
// an ImageId is not an SVG href. So an image piece paints a labeled card in the paper's colors
// in the full layer, and nothing at all in the ink layer, where the caller composites the real
// pixels below the strokes. The card is vector-only (no <text>, no href, no path), so it never
// leaks a file path or an identifier. Eraser dimming applies to the whole card.
function imageCard(o,dim,dark){
    const P=theme.pick(theme.canvas,dark), [l,t,r,b]=bounds(o);
    const w=r-l, h=b-t, op=dim?eraser.preview:1;
    const label="Imagen", size=12, adv=notes.advance(label,size);
    const k=Math.min(1,(w-8)/(adv||1),(h-8)/size);
    let caption="";
    if(k>.35){
        const fs=size*k;
        const x=(l+r)/2-notes.advance(label,fs)/2, y=(t+b)/2+fs*.36;
        caption=`<g transform="translate(${ff(x)} ${ff(y)}) scale(${fs/glyphs().em} ${-fs/glyphs().em})" fill="${P.select}">${glyphPaths(label)}</g>`;
    }
    return `<g opacity="${op}"><rect x="${ff(l)}" y="${ff(t)}" width="${ff(w)}" height="${ff(h)}" rx="2" fill="${P.paper}" stroke="${P.select}" stroke-width="1" stroke-dasharray="6 4"/>${caption}</g>`;
}
function card(o,dim,cacheable,dark){
    if(cacheable&&!dim){
        const e=entry(o), slot=dark?"cardDark":"cardLight";
        if(e[slot]!==undefined)return e[slot];
        const out=imageCard(o,false,dark); e[slot]=out; return out;
    }
    return imageCard(o,dim,dark);
}
// --------------------------------------------------------------- hand styles --
// Optional fields are absent on old documents and every default produces the old bytes:
// monoline pens use the original <path stroke>, solid lines keep their single path, and a solid
// or missing fill adds no attribute. The fields never change the document when painting.
const RIBBON_MAX=512;
const fmt=(v)=>Math.round(v*100)/100;
function dashArray(lineStyle,width){
    const w=Math.max(1,width);
    if(lineStyle==="dashed") return fmt(w*3)+" "+fmt(w*2);
    if(lineStyle==="dotted") return fmt(Math.max(.1,w*.1))+" "+fmt(w*2.2);
    return "";
}
function hatchId(o,dark){
    return "hatch-"+(dark?"d":"l")+"-"+String(o.fill).replace("#","").toLowerCase();
}
function fillPaint(o,dark){
    if(o.fillStyle==="hatch"&&o.fill&&o.fill!=="none") return "url(#"+hatchId(o,dark)+")";
    return theme.ink(o.fill,dark);
}
function fillExtra(o){
    return o.fillStyle==="soft"&&o.fill&&o.fill!=="none"?' fill-opacity="0.5"':"";
}
// Width profiles are document-space silhouettes. They never read event speed or pressure:
// the host does not provide either and m.move samples at a nearly constant spacing, which made
// the old speed term a constant. "pen" is a body with a pointed tail over normalized arc
// length; "fountain" follows the fixed nib axis and the local tangent, so opposite directions
// differ. Both are bounded to the painted reach used by hit, eraser and culling.
const smoothstep=(x)=>{
    const u=Math.max(0,Math.min(1,x));
    return u*u*(3-2*u);
};
function penTap(t){
    const P=S.PEN.pen;
    let f=t<P.head?P.entry+(P.body-P.entry)*smoothstep(t/P.head):P.body;
    if(t>1-P.tail) f=P.tip+(f-P.tip)*smoothstep((1-t)/P.tail);
    return Math.max(P.min,Math.min(P.max,f));
}
function tangent(pts,i){
    const n=pts.length;
    const a=pts[Math.max(0,i-1)], b=pts[Math.min(n-1,i+1)];
    let dx=b[0]-a[0], dy=b[1]-a[1];
    // A coincident neighbour would erase the direction: walk outward to the nearest distinct
    // sample on either side instead of inventing input the host never delivered.
    for(let k=1;!dx&&!dy&&k<n;k++){
        const j=i+k, h=i-k;
        if(j<n){ dx=pts[j][0]-pts[i][0]; dy=pts[j][1]-pts[i][1]; }
        if(!dx&&!dy&&h>=0){ dx=pts[i][0]-pts[h][0]; dy=pts[i][1]-pts[h][1]; }
    }
    return [dx,dy];
}
function nibFactor(pts,i){
    const N=S.PEN.fountain;
    const [dx,dy]=tangent(pts,i);
    if(!dx&&!dy) return N.base;
    const raw=N.base+N.amp*Math.cos(Math.atan2(dy,dx)-N.angle);
    return Math.max(N.min,Math.min(N.max,raw));
}
function penFactors(o){
    const pts=o.p, n=pts.length, raw=new Array(n);
    if(o.penMode!=="pen"&&o.penMode!=="fountain"){ raw.fill(1); return raw; }
    if(o.penMode==="fountain"){
        for(let i=0;i<n;i++) raw[i]=nibFactor(pts,i);
        const out=new Array(n);
        for(let i=0;i<n;i++){
            const a=raw[Math.max(0,i-1)], b=raw[i], c=raw[Math.min(n-1,i+1)];
            out[i]=(a+2*b+c)/4;
        }
        return out;
    }
    const cum=new Array(n); cum[0]=0;
    let length=0;
    for(let i=1;i<n;i++){
        length+=Math.hypot(pts[i][0]-pts[i-1][0],pts[i][1]-pts[i-1][1]);
        cum[i]=length;
    }
    if(!(length>0)){ raw.fill(S.PEN.pen.body); return raw; }
    for(let i=0;i<n;i++) raw[i]=penTap(cum[i]/length);
    return raw;
}
// One filled outline plus two round caps: a bounded number of elements per stroke even for a
// 4096-point history. The outline is sampled to RIBBON_MAX pieces; committed strings are cached.
function outline(o){
    const pts=o.p;
    const step=Math.max(1,Math.ceil((pts.length-1)/RIBBON_MAX));
    const idx=[];
    for(let i=0;i<pts.length;i+=step) idx.push(i);
    if(idx[idx.length-1]!==pts.length-1) idx.push(pts.length-1);
    const factors=penFactors(o);
    const left=[], right=[];
    for(let k=0;k<idx.length;k++){
        const i=idx[k], p=pts[i];
        const prev=pts[idx[Math.max(0,k-1)]], next=pts[idx[Math.min(idx.length-1,k+1)]];
        let tx=next[0]-prev[0], ty=next[1]-prev[1], len=Math.hypot(tx,ty);
        if(!len){tx=1;ty=0;len=1;}
        tx/=len;ty/=len;
        const half=Math.max(.2,o.width*factors[i]/2);
        left.push([p[0]-ty*half,p[1]+tx*half]);
        right.push([p[0]+ty*half,p[1]-tx*half]);
    }
    const first=pts[idx[0]], last=pts[idx[idx.length-1]];
    const r0=Math.max(.2,o.width*factors[idx[0]]/2), r1=Math.max(.2,o.width*factors[idx[idx.length-1]]/2);
    return {left,right,first,last,r0,r1};
}
function ribbon(o,dim,dark){
    const {left,right,first,last,r0,r1}=outline(o), ink=theme.ink(o.ink,dark), op=alpha(o,dim);
    let d="M"+left.map((p)=>fmt(p[0])+" "+fmt(p[1])).join(" L");
    d+=" L"+right.slice().reverse().map((p)=>fmt(p[0])+" "+fmt(p[1])).join(" L")+" Z";
    return `<path d="${d}" fill="${ink}" opacity="${op}"/><circle cx="${fmt(first[0])}" cy="${fmt(first[1])}" r="${fmt(r0)}" fill="${ink}" opacity="${op}"/><circle cx="${fmt(last[0])}" cy="${fmt(last[1])}" r="${fmt(r1)}" fill="${ink}" opacity="${op}"/>`;
}
// Stored inks are the dark-paper values; on white they are mapped at paint time (theme.ink)
// so the document is never rewritten.
function buildShape(o,dim,dark=true) {
    const b=o.p[o.p.length-1], [l,t,r,d]=bounds(o);
    const ink=theme.ink(o.ink,dark), fill=theme.ink(o.fill,dark);
    const lineStyle=o.type==="line"||o.type==="arrow"?(o.lineStyle||"solid"):"solid";
    const dash=dashArray(lineStyle,o.width);
    const style=`stroke="${ink}" stroke-width="${o.width}" opacity="${alpha(o,dim)}" stroke-linecap="round" stroke-linejoin="round"`+(dash?` stroke-dasharray="${dash}"`:"");
    if(o.type==="text") return note(o,dim,dark);
    if(o.type==="sticky") return sticky(o,dim,dark);
    if(o.type==="rect") return `<rect ${style} x="${l}" y="${t}" width="${r-l}" height="${d-t}" fill="${fillPaint(o,dark)}"${fillExtra(o)}/>`;
    if(o.type==="ellipse") return `<ellipse ${style} cx="${(l+r)/2}" cy="${(t+d)/2}" rx="${(r-l)/2}" ry="${(d-t)/2}" fill="${fillPaint(o,dark)}"${fillExtra(o)}/>`;
    if(o.p.length===1) return `<circle cx="${l}" cy="${t}" r="${o.width/2}" fill="${ink}" opacity="${alpha(o,dim)}"/>`;
    if(o.type==="marker") return marker(o,dim,dark);
    if(o.type==="pen"&&o.penMode&&o.penMode!=="monoline") return ribbon(o,dim,dark);
    let path="M"+o.p.map(v=>v.join(" ")).join(" L");
    if(o.type==="arrow") {
        if(lineStyle!=="solid"){
            const head=arrowTips(o).map(tip=>`M${b.join(" ")} L${tip.join(" ")}`).join(" ");
            const solid=`stroke="${ink}" stroke-width="${o.width}" opacity="${alpha(o,dim)}" stroke-linecap="round" stroke-linejoin="round"`;
            return `<path ${style} fill="none" d="${path}"/><path ${solid} fill="none" d="${head}"/>`;
        }
        for(const tip of arrowTips(o)) path+=` M${b.join(" ")} L${tip.join(" ")}`;
    }
    return `<path ${style} fill="none" d="${path}"/>`;
}
function shape(o,dim,cacheable,dark) {
    if(cacheable&&!dim)return cachedShape(o,dark);
    return buildShape(o,dim,dark);
}
// The sweep guide is white on the dark paper and ink-dark on white, with the same width and opacity.
function guide(g,dark) {
    if(!g||g.tool!=="erase"||g.trail.length<2) return "";
    const d=g.trail.map((p,i)=>(i?"L":"M")+p[0]+" "+p[1]).join(" ");
    return `<path d="${d}" fill="none" stroke="${theme.pick(theme.canvas,dark).guide}" stroke-width="${eraser.width}" opacity="${eraser.opacity}" stroke-linecap="round" stroke-linejoin="round"/>`;
}
// Patterns for the optional hatch fill. No hatch object in the document means this string is
// empty, so every default and old drawing keeps exactly the same defs and bytes.
function hatchDefs(items,dark){
    const seen=new Map();
    for(const o of items){
        if(!o||(o.type!=="rect"&&o.type!=="ellipse")) continue;
        if(o.fillStyle!=="hatch"||!o.fill||o.fill==="none") continue;
        const id=hatchId(o,dark);
        if(!seen.has(id)) seen.set(id,theme.ink(o.fill,dark));
    }
    let out="";
    for(const [id,color] of seen){
        out+=`<pattern id="${id}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="${color}" opacity=".12"/><path d="M0 0V6" stroke="${color}" stroke-width="1.5"/></pattern>`;
    }
    return out;
}
// ------------------------------------------------------------ selection marks --
// Everything below only decorates a selection or a gesture. It is never cached with the
// objects, never written to the document and absent whenever nothing is selected or dragged.
const HANDLE=10, HANDLE_PAD=4;
// The resize handle of a free note: the top-right corner of its (padded) selection frame, in
// document points. The panel hit-tests the same point, so what is drawn is what is grabbed.
function handleAt(o,zoom) {
    const [,t,r]=notes.frame(o), pad=HANDLE_PAD/(zoom||1);
    return [r+pad,t-pad];
}
const ff=(v)=>Math.round(v*1000)/1000;
function handleMark(o,s,P,state,dark) {
    const z=s.zoom, [cx,cy]=handleAt(o,z), size=(state==="active"?HANDLE+2:HANDLE)/z, half=size/2;
    const filled=state==="hover"||state==="active";
    const fill=filled?P.select:P.paper, line=filled?P.paper:P.select;
    return `<rect x="${ff(cx-half)}" y="${ff(cy-half)}" width="${ff(size)}" height="${ff(size)}" rx="${ff(2/z)}" fill="${fill}" stroke="${P.select}" stroke-width="${ff(1.5/z)}"/>`+
        `<path d="M${ff(cx-2.4/z)} ${ff(cy+2.4/z)}L${ff(cx+2.4/z)} ${ff(cy-2.4/z)}" stroke="${line}" stroke-width="${ff(1.4/z)}" stroke-linecap="round" fill="none"/>`;
}
// The selection counter is painted with the same vector glyphs as a note (no <text>).
function countBadge(n,right,top,z,P) {
    const label=String(n), fs=11/z, unit=fs/glyphs().em, adv=notes.advance(label,fs);
    const pw=adv+10/z, ph=16/z, x=right-pw, y=top-ph-3/z;
    const base=y+(ph+.72*fs)/2;
    return `<rect x="${ff(x)}" y="${ff(y)}" width="${ff(pw)}" height="${ff(ph)}" rx="${ff(ph/2)}" fill="${P.select}"/>`+
        `<g transform="translate(${ff(x+5/z)} ${ff(base)}) scale(${unit} ${-unit})" fill="${P.paper}">${glyphPaths(label)}</g>`;
}
// The freehand loop: the filled interior shows what will be taken, the closing edge is
// dimmer than the stroke so an open loop still reads as a loop.
function lassoMark(g,z,P) {
    if(!g||g.tool!=="lasso"||!Array.isArray(g.pts)||g.pts.length<2) return "";
    const d="M"+g.pts.map(p=>ff(p[0])+" "+ff(p[1])).join(" L");
    const a=g.pts[g.pts.length-1], b=g.pts[0];
    const dash=`${ff(5/z)} ${ff(4/z)}`, sw=ff(1.5/z);
    return `<path d="${d}" fill="${P.select}" fill-opacity=".1" stroke="${P.select}" stroke-width="${sw}" stroke-dasharray="${dash}" stroke-linecap="round" stroke-linejoin="round"/>`+
        `<path d="M${ff(a[0])} ${ff(a[1])} L${ff(b[0])} ${ff(b[1])}" fill="none" stroke="${P.select}" stroke-opacity=".5" stroke-width="${sw}" stroke-dasharray="${dash}" stroke-linecap="round"/>`;
}
// A transparent-paper sample of one object through the exact painter: a brush chip is not a
// drawing of a brush, it is the brush. `o` is a normal pen/marker object in chip coordinates.
function sample(o,w,h,dark) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${buildShape(o,false,dark!==false)}</svg>`;
}
// `opts.dark` (default true) chooses the paper: dark #100c10 or white. Dark output is the same
// bytes as before this option existed. `opts.handle` (false | "rest" | "hover" | "active")
// controls the free note's resize handle and `opts.skip` leaves one object unpainted while its
// in-place editor is open; both are absent from the default call.
// `opts.layer` splits the same picture into stackable pieces for a caller that composites a
// photo between them: "full" (default) is the unchanged single layer, "paper" paints only the
// paper and the dot grid, and "ink" paints only the transparent vector layer (objects,
// selection, lasso and the eraser guide) with no background and no image card. With no images
// in the document, "full" is byte-identical to the call that has no layer at all.
function svg(s,w,h,opts) {
    const dark=!(opts&&opts.dark===false), P=theme.pick(theme.canvas,dark);
    // Optional raster scale for transient gesture frames: the same viewport and document are
    // scaled through the viewBox, so the picture keeps its geometry with fewer decoded pixels.
    const raster=opts&&Number.isFinite(opts.scale)?Math.max(.1,Math.min(1,opts.scale)):1;
    const layer=opts&&opts.layer==="ink"?"ink":opts&&opts.layer==="paper"?"paper":"full";
    const g=s.drag, items=s.doc.slice();
    const skip=opts&&Number.isInteger(opts.skip)?opts.skip:-1;
    // The sweep preview dims touched objects and draws the guide; neither enters the document
    // nor the Store, and both vanish when the gesture ends.
    const dim=g&&g.tool==="erase"?g.hit:null;
    if(g && g.preview) {
        if(g.tool==="select") items[s.sel]=g.preview;
        else if(g.tool==="resize") items[g.index]=g.preview;
        else items.push(g.preview);
    }
    // Only rasterize objects whose painted extent can reach this viewport. The padding covers
    // half the stroke, the arrowhead past the shaft and the selection outline.
    const view={l:-s.x/s.zoom,t:-s.y/s.zoom,r:(w-s.x)/s.zoom,b:(h-s.y)/s.zoom};
    const visible=(o,box)=>{
        const pad=(o.width||0)+12;
        return box[2]>=view.l-pad&&box[0]<=view.r+pad&&box[3]>=view.t-pad&&box[1]<=view.b+pad;
    };
    // Images are one band under every vector object, so a photo can never cover the ink drawn
    // over it; within the image band the document order is the stacking order.
    let photos="",body="";
    for(let i=0;i<items.length;i++) {
        const o=items[i]; if(!o||i===skip) continue;
        // A committed object is the one still in s.doc at the same index; previews are not.
        const committed=i<s.doc.length&&o===s.doc[i];
        const box=committed?cachedBounds(o):bounds(o);
        if(!visible(o,box)) continue;
        const dimmed=!!(dim&&dim.has(i));
        if(o.type==="image") { if(layer==="full") photos+=card(o,dimmed,committed,dark); continue; }
        if(layer==="paper") continue;
        body+=shape(o,dimmed,committed,dark);
    }
    let selected="";
    const chosen=selection(s);
    const frameOf=(o,i)=>{
        const box=o===s.doc[i]?cachedBounds(o):bounds(o), pad=4/s.zoom;
        return {box,pad,rect:`<rect x="${box[0]-pad}" y="${box[1]-pad}" width="${box[2]-box[0]+2*pad}" height="${box[3]-box[1]+2*pad}" fill="none" stroke="${P.select}" stroke-width="${1/s.zoom}" stroke-dasharray="4 3"/>`};
    };
    if(chosen.length>1) {
        // A lasso (or any larger) selection: one frame per piece plus a counter at the corner of
        // the group, so the result is visible piece by piece and as a total.
        let l=Infinity,t=Infinity,r=-Infinity;
        for(const i of chosen) {
            const o=items[i]; if(!o||i===skip) continue;
            const f=frameOf(o,i);
            if(!visible(o,f.box)) continue;
            selected+=f.rect;
            l=Math.min(l,f.box[0]-f.pad); t=Math.min(t,f.box[1]-f.pad); r=Math.max(r,f.box[2]+f.pad);
        }
        if(selected) selected+=countBadge(chosen.length,r,t,s.zoom,P);
    } else {
        const pick=items[s.sel];
        if(pick) {
            const committed=pick===s.doc[s.sel];
            const box=committed?cachedBounds(pick):bounds(pick);
            if(visible(pick,box)) {
                const [l,t,r,b]=box,pad=4/s.zoom;
                selected=`<rect x="${l-pad}" y="${t-pad}" width="${r-l+2*pad}" height="${b-t+2*pad}" fill="none" stroke="${P.select}" stroke-width="${1/s.zoom}" stroke-dasharray="4 3"/>`;
                // Only a free note is resized by its corner; every other selection keeps the
                // exact legacy frame and bytes.
                const state=opts&&opts.handle!==undefined?opts.handle:"rest";
                if(pick.type==="text"&&state&&s.sel!==skip) selected+=handleMark(pick,s,P,state,dark);
            }
        }
    }
    const step=paperStep(s.zoom);
    const hatch=hatchDefs(items,dark);
    const defs=layer==="ink"?`<defs>${hatch}</defs>`:`<defs><pattern id="dots" x="${s.x%step}" y="${s.y%step}" width="${step}" height="${step}" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".9" fill="${P.dots}"/></pattern>${hatch}</defs>`;
    const paperBand=layer==="ink"?"":`<rect width="100%" height="100%" fill="${P.paper}"/><rect width="100%" height="100%" fill="url(#dots)"/>`;
    // The transparent ink layer keeps the selection frame and the eraser guide on top of the
    // photo, so the caller can stack paper, photo and ink without losing what is selected.
    const inkBand=layer==="paper"?"":`<g transform="translate(${s.x} ${s.y}) scale(${s.zoom})">${photos}${body}${selected}${lassoMark(g,s.zoom,P)}</g>${guide(g,dark)}`;
    const ow=Math.max(1,Math.round(w*raster)),oh=Math.max(1,Math.round(h*raster));
    const viewAttr=raster===1?"":` viewBox="0 0 ${w} ${h}"`;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${ow}" height="${oh}"${viewAttr}>${defs}${paperBand}${inkBand}</svg>`;
}
// The dot grid is periodic in screen space with this exact step (art.js and the cached paper
// layer must agree): 24 pt at 100 %, doubled until it is at least 15 px.
function paperStep(zoom) {
    let step = 24 * zoom;
    while (step < 15) step *= 2;
    return step;
}
// The paper band of svg(...,{layer:"paper"}) at camera 0,0, without walking the document. The
// caller caches this raster and crops it by the camera phase (pan), so a board with photos does
// not rasterize a full-panel background on every pointer move. Nothing from a document reaches it.
function paperSvg(w,h,opts) {
    const dark = !(opts && opts.dark === false), P = theme.pick(theme.canvas, dark);
    const step = paperStep((opts && opts.zoom) || 1);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><pattern id="dots" x="0" y="0" width="${step}" height="${step}" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".9" fill="${P.dots}"/></pattern></defs><rect width="100%" height="100%" fill="${P.paper}"/><rect width="100%" height="100%" fill="url(#dots)"/></svg>`;
}
module.exports={outline,dashArray,svg,paperSvg,paperStep,penFactors,sample,handleAt,HANDLE};
