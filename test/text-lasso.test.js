const test=require("node:test"), a=require("node:assert/strict");
const m=require("../plugin/model"), {svg}=require("../plugin/art");
const notes=require("../plugin/text");

const ink=(type,p,extra={})=>({type,p,ink:"#e6a5cc",fill:"#69435e",width:3,opacity:1,...extra});
const line=(type,p,extra={})=>ink(type,p,{fill:"none",...extra});
const box=(type,l,t,r,b,extra={})=>ink(type,[[l,t],[r,t],[r,b],[l,b]],extra);
const note=(text,extra={})=>line("text",[[100,100]],{text,width:1,...extra});
const view=(doc,opts={})=>({doc,x:0,y:0,zoom:1,sel:-1,drag:null,...opts});
const paint=(doc,opts)=>svg(view(doc,opts),800,600,opts&&opts.dark===false?{dark:false}:undefined);
const scaleOf=(out)=>Number([...out.matchAll(/scale\(([-0-9.]+) /g)].at(-1)[1]);

function lasso(s,pts){
    s.tool="lasso";
    m.start(s,pts[0][0],pts[0][1]);
    for(let i=1;i<pts.length;i++)m.move(s,pts[i][0],pts[i][1]);
    const end=pts[pts.length-1];
    return m.finish(s,end[0],end[1]);
}
const square=(l,t,r,b)=>[[l,t],[r,t],[r,b],[l,b],[l,t]];

// ------------------------------------------------------------ legacy text --
test("legacy 16 pt notes keep no fontSize field and paint byte-identical outlines",()=>{
    const s=m.state();
    s.tool="text";m.start(s,10,20,"Hola");
    const o=s.doc[0];
    a.equal(o.fontSize,undefined);
    a.deepEqual(Object.keys(o).sort(),["ink","opacity","p","text","type","width"]);
    a.equal(m.text.size(o),16);
    a.deepEqual(m.bounds(o),m.text.frame(o));
    // An explicit optional 16 is only a stored field: the painted bytes are the same.
    a.equal(paint([{...o,fontSize:16}]),paint([o]));
    a.ok(!paint([o]).includes("fontSize"));
});

test("the optional size scales the same glyph outlines and the measured frame",()=>{
    const base=note("Hola",{fontSize:16}), big=note("Hola",{fontSize:32});
    const one=paint([base]),two=paint([big]);
    a.ok(Math.abs(scaleOf(two)/scaleOf(one)-2)<1e-12);
    a.equal((one.match(/<path /g)||[]).length,(two.match(/<path /g)||[]).length);
    a.ok(!two.includes("<text"));
    const f16=m.text.frame(base),f32=m.text.frame(big);
    a.deepEqual(f16,[100,84,135.046875,104]);
    a.equal(f32[1],68);a.equal(f32[3],108);
    a.ok(Math.abs((f32[2]-100)/2-(f16[2]-100))<1e-9);
});

test("sizes are bounded and invalid values fall back to the legacy default",()=>{
    a.equal(m.text.size({fontSize:1}),m.text.MIN);
    a.equal(m.text.size({fontSize:999}),m.text.MAX);
    a.equal(m.text.size({fontSize:NaN}),16);
    a.equal(m.text.size({fontSize:"24"}),16);
    a.equal(m.text.size({}),16);
    a.equal(notes.normalizeSize(20.5),20.5);
});

// ------------------------------------------------------------ text editor --
test("creating a note never writes blank text and normalizes one line",()=>{
    const s=m.state(), before=JSON.stringify(s.doc);
    a.equal(m.text.create(s,100,200,"   "),-1);
    a.equal(m.text.create(s,100,200,"\n\t "),-1);
    a.equal(JSON.stringify(s.doc),before);
    a.equal(s.past.length,0);

    a.equal(m.text.create(s,100,200,"  Hola\nmundo\t!  "),0);
    a.equal(s.doc.length,1);
    a.equal(s.doc[0].text,"Hola mundo    !");
    a.equal(s.doc[0].fontSize,undefined);
    a.equal(s.past.length,1);
    a.deepEqual(s.doc[0].p,[[100,200]]);
});

test("creating at a screen point converts through pan and zoom, and keeps the size in world points",()=>{
    const a1=m.state();
    a1.zoom=1;a1.x=0;a1.y=0;
    a.equal(m.text.create(a1,300,250,"Hola",{fontSize:40}),0);
    a.deepEqual(a1.doc[0].p,[[300,250]]);

    const z=m.state();
    z.zoom=4;z.x=100;z.y=50;
    a.equal(m.text.create(z,300*4+100,250*4+50,"Hola",{fontSize:40}),0);
    a.deepEqual(z.doc[0].p,[[300,250]]);
    a.equal(z.doc[0].fontSize,a1.doc[0].fontSize);
});

test("create clamps an explicit size; 16 stays implicit and new notes carry the legacy shape fields",()=>{
    const s=m.state();
    m.text.create(s,0,0,"small",{fontSize:1});
    m.text.create(s,0,20,"big",{fontSize:999});
    m.text.create(s,0,40,"default",{fontSize:16});
    a.equal(s.doc[0].fontSize,m.text.MIN);
    a.equal(s.doc[1].fontSize,m.text.MAX);
    a.equal(s.doc[2].fontSize,undefined);
    a.deepEqual(Object.keys(s.doc[2]).sort(),["ink","opacity","p","text","type","width"]);
});

test("editing normalizes, preserves the rest of the note and treats a no-op as no undo",()=>{
    const s=m.state();
    m.text.create(s,100,100,"Hola",{fontSize:24});
    const past=s.past.length,p=s.doc[0].p,font=s.doc[0].fontSize;
    a.equal(m.text.edit(s,0,"  Hola  "),false);
    a.equal(m.text.edit(s,0,"   "),false);
    a.equal(m.text.edit(s,0,"x"),true);
    a.equal(s.doc[0].text,"x");
    a.equal(s.past.length,past+1);
    a.deepEqual(s.doc[0].p,p);
    a.equal(s.doc[0].fontSize,font);
    a.equal(m.text.edit(s,0,"x"),false);
    a.equal(m.text.edit(s,9,"x"),false);
    a.equal(m.text.edit(s,-1,"x"),false);
    a.equal(s.past.length,past+1);
});

test("rejecting an empty edit never removes or rewrites the note",()=>{
    const s=m.state([note("Hola")]),before=JSON.stringify(s.doc);
    a.equal(m.text.edit(s,0,""),false);
    a.equal(m.text.edit(s,0,"\t\r\n"),false);
    a.equal(JSON.stringify(s.doc),before);
    a.equal(s.past.length,0);
});

test("resizing is bounded, changing only changes once, and 16 removes the optional field",()=>{
    const s=m.state([note("Hola")]);
    a.equal(m.text.resize(s,0,16),false);
    a.equal(s.past.length,0);
    a.equal(m.text.resize(s,0,32),true);
    a.equal(s.doc[0].fontSize,32);
    a.equal(s.past.length,1);
    a.equal(m.text.resize(s,0,32),false);
    a.equal(s.past.length,1);
    a.equal(m.text.resize(s,0,999),true);
    a.equal(s.doc[0].fontSize,m.text.MAX);
    a.equal(m.text.resize(s,0,1),true);
    a.equal(s.doc[0].fontSize,m.text.MIN);
    a.equal(m.text.resize(s,0,16),true);
    a.equal(s.doc[0].fontSize,undefined);
    a.equal(m.text.resize(s,0,16),false);
    a.equal(m.text.resize(s,9,20),false);
    a.equal(m.text.resize(s,0,"24"),false); // not a number: ignored, never a silent shrink
    a.equal(s.doc[0].fontSize,undefined);
    a.equal(m.text.resize(s,0,20),true);
    a.equal(m.text.resize(s,0,"30"),false);
    a.equal(s.doc[0].fontSize,20);
});

test("the opposite bottom-left corner stays fixed and the top-right handle follows the frame",()=>{
    const o=note("Hola",{p:[[100,200]],fontSize:16});
    const f0=m.text.frame(o),a0=m.text.anchor(o),h0=m.text.handle(o);
    a.deepEqual(a0,[f0[0],f0[3]]);
    a.deepEqual(a0,[100,204]);
    a.deepEqual(h0,[f0[2],f0[1]]);
    const s=m.state([o]);
    a.equal(m.text.resize(s,0,32),true);
    const next=s.doc[0],f1=m.text.frame(next),h1=m.text.handle(next);
    a.deepEqual(m.text.anchor(next),[100,204]);
    a.equal(f1[3],204);
    a.equal(f1[1],164);
    a.equal(next.p[0][1],196);       // baseline moved up only to keep the anchor still
    a.deepEqual(h1,[f1[2],164]);
    a.ok(h1[0]>h0[0]);
});

test("the corner drag is pure world geometry: same drag, same size at any zoom",()=>{
    const o=note("Hola",{fontSize:16}),a0=m.text.anchor(o),h0=m.text.handle(o);
    const point=[a0[0]+(h0[0]-a0[0])*1.5,a0[1]+(h0[1]-a0[1])*1.5];
    const size=m.text.sizeFromDrag(16,a0,h0,point);
    a.equal(size,24);
    a.equal(m.text.sizeFromDrag(16,a0,h0,point),size);
    a.equal(m.text.sizeFromDrag(16,a0,h0,a0),m.text.MIN);
    a.equal(m.text.sizeFromDrag(16,a0,h0,h0),16);
    // A long note does not make the handle insensitive: the vertical span drives the size.
    const wide=note("Una nota bastante larga",{fontSize:16});
    const wa=m.text.anchor(wide),wh=m.text.handle(wide);
    a.ok(m.text.sizeFromDrag(16,wa,wh,[wh[0],wh[1]-16])>24);
    // The pure helper has no camera input; the stored size is document points, not screen.
    const z1=m.state([o]),z4=m.state([o]);
    z4.zoom=4;z4.x=100;z4.y=50;
    a.equal(m.text.resize(z1,0,size),true);
    a.equal(m.text.resize(z4,0,size),true);
    a.equal(z1.doc[0].fontSize,z4.doc[0].fontSize);
});

// ----------------------------------------------------------------- lasso --
test("a lasso selects several non-neighbouring objects without writing the document",()=>{
    const doc=[box("ellipse",90,90,110,110),box("ellipse",290,290,310,310),box("ellipse",490,90,510,110)];
    const s=m.state(doc),before=JSON.stringify(s.doc),past=s.past.length;
    a.equal(lasso(s,square(50,50,550,150)),false);
    a.deepEqual(m.selection(s),[0,2]);
    a.equal(s.sel,2);
    a.deepEqual(s.selSet,[0,2]);
    a.equal(JSON.stringify(s.doc),before);
    a.equal(s.past.length,past);
    a.equal(s.future.length,0);

    const again=m.state(doc);
    lasso(again,square(50,50,550,150));
    a.deepEqual(m.selection(again),[0,2]);
});

test("the lasso polygon decides, not its bounding box: a concave notch excludes an object",()=>{
    const s=m.state([box("rect",7,7,13,13),box("rect",60,60,70,70)]);
    const path=[[0,0],[100,0],[100,20],[20,20],[20,100],[0,100],[0,0]];
    a.equal(lasso(s,path),false);
    a.deepEqual(m.selection(s),[0]);
    // The excluded object's bounds sit inside the lasso's bounding box.
    const b=m.bounds(s.doc[1]);
    a.ok(b[0]>=0&&b[2]<=100&&b[1]>=0&&b[3]<=100);
});

test("a segment with both endpoints inside but crossing a notch is not enclosed",()=>{
    const s=m.state([line("line",[[10,80],[90,80]])]);
    const u=[[0,0],[100,0],[100,100],[70,100],[70,30],[30,30],[30,100],[0,100],[0,0]];
    a.equal(lasso(s,u),false);
    a.deepEqual(m.selection(s),[]);
  });

test("a minimum padding keeps an object touching the lasso edge out",()=>{
    const pick=(docs)=>{const s=m.state(docs);lasso(s,square(0,0,100,100));return m.selection(s);};
    a.deepEqual(pick([box("rect",1,1,10,10)]),[]);
    a.deepEqual(pick([box("rect",7,7,16,16)]),[0]);
    const s=m.state([box("rect",1,1,10,10),box("rect",7,7,16,16)]);
    lasso(s,square(0,0,100,100));
    a.deepEqual(m.selection(s),[1]);
});

test("a tiny lasso selects nothing, writes nothing and only clears the previous selection",()=>{
    const s=m.state([box("ellipse",90,90,110,110)]);
    m.selectMany(s,[0]);
    const before=JSON.stringify(s.doc),past=s.past.length;
    lasso(s,[[10,10],[13,10],[13,13],[10,13],[10,10]]);
    a.deepEqual(m.selection(s),[]);
    a.equal(s.sel,-1);
    a.equal(JSON.stringify(s.doc),before);
    a.equal(s.past.length,past);
});

test("the lasso sample path stays bounded on a very long freehand gesture",()=>{
    const s=m.state([box("ellipse",290,290,310,310)]);
    s.tool="lasso";m.start(s,800,300);
    let max=0;
    for(let i=1;i<=4000;i++){
        const u=2*Math.PI*i/4000;
        m.move(s,300+500*Math.cos(u),300+500*Math.sin(u));
        max=Math.max(max,s.drag.pts.length);
    }
    a.ok(max<=m.lasso.maxSamples,max);
    m.finish(s,800,300);
    a.deepEqual(m.selection(s),[0]);
});

test("cancelling a lasso restores nothing but the gesture and keeps the old selection",()=>{
    const s=m.state([box("ellipse",90,90,110,110)]);
    m.selectMany(s,[0]);
    const before=JSON.stringify(s.doc),past=s.past.length;
    s.tool="lasso";m.start(s,50,50);m.move(s,150,50);m.move(s,150,150);
    a.equal(m.cancel(s),true);
    a.equal(s.drag,null);
    a.deepEqual(m.selection(s),[0]);
    a.equal(JSON.stringify(s.doc),before);
    a.equal(s.past.length,past);
});

// -------------------------------------------------------------- selection --
test("selection helpers validate, dedupe and never touch the document or history",()=>{
    const s=m.state([note("a"),note("b"),note("c")]);
    const before=JSON.stringify(s.doc),past=s.past.length;
    a.equal(m.selectMany(s,[2,0,2,0,99,-1]),2);
    a.deepEqual(m.selection(s),[0,2]);
    a.equal(s.sel,2);
    a.deepEqual(s.selSet,[0,2]);
    a.equal(JSON.stringify(s.doc),before);
    a.equal(s.past.length,past);

    s.selSet=[2,0,2,99];
    a.deepEqual(m.selection(s),[0,2]);
    s.sel=-1;
    a.deepEqual(m.selection(s),[]);
    s.sel=99;
    a.deepEqual(m.selection(s),[]);
});

test("deleting several indices is one validated, deduped undo step",()=>{
    const doc=[note("a"),note("b"),note("c")];
    const s=m.state(doc),before=JSON.stringify(s.doc);
    m.selectMany(s,[2,0,2,0]);
    a.equal(m.deleteIndices(s,[0,2]),true);
    a.equal(s.doc.length,1);
    a.deepEqual(s.doc[0],doc[1]);
    a.equal(s.past.length,1);
    a.equal(s.sel,-1);
    a.equal(m.history(s,true),true);
    a.equal(JSON.stringify(s.doc),before);
    a.equal(m.history(s,false),true);
    a.equal(s.doc.length,1);
    a.deepEqual(s.doc[0],doc[1]);
});

test("a stale or out-of-range index rejects the whole deletion",()=>{
    const s=m.state([note("a"),note("b")]),before=JSON.stringify(s.doc);
    m.selectMany(s,[0]);
    a.equal(m.deleteIndices(s,[0,9]),false);
    a.equal(JSON.stringify(s.doc),before);
    a.equal(s.past.length,0);
    a.deepEqual(m.selection(s),[0]);
    a.equal(m.deleteIndices(s,[0,-1]),false);
    a.equal(m.deleteIndices(s,[]),false);
});

test("remove follows the lasso set, while a single drag still moves only the hit object",()=>{
    const doc=[box("ellipse",90,90,110,110),box("ellipse",290,290,310,310),box("ellipse",490,490,510,510)];
    const s=m.state(doc);
    m.selectMany(s,[0,2]);
    a.equal(m.remove(s),true);
    a.equal(s.doc.length,1);
    a.deepEqual(m.bounds(s.doc[0]),[290,290,310,310]);
    a.equal(s.past.length,1);
    a.equal(m.history(s,true),true);
    a.equal(s.doc.length,3);

    const d=m.state(doc);
    m.selectMany(d,[0,1,2]);
    d.tool="select";m.start(d,100,100);
    a.equal(d.sel,0);
    a.equal(d.selSet,null);
    a.equal(m.finish(d,120,100),true);
    a.deepEqual(m.bounds(d.doc[0]),[110,90,130,110]);
    a.deepEqual(m.bounds(d.doc[1]),[290,290,310,310]);
    a.deepEqual(m.bounds(d.doc[2]),[490,490,510,510]);
});

// --------------------------------------------------------------- text lasso --
test("a lasso can select a note using the same measured frame the handle uses",()=>{
    const s=m.state([note("Hola"),box("ellipse",300,100,340,140)]);
    lasso(s,square(80,60,220,140));
    a.deepEqual(m.selection(s),[0]);
    const f=m.text.frame(s.doc[0]);
    a.ok(f[0]>80&&f[2]<220&&f[1]>60&&f[3]<140);
});
