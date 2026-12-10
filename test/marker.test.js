const test=require("node:test"), a=require("node:assert/strict");
const m=require("../plugin/model"), {svg}=require("../plugin/art");
const S=require("../plugin/canvas-style"), theme=require("../plugin/theme");

const view=(doc,extra={})=>({doc,x:0,y:0,zoom:1,sel:-1,drag:null,...extra});
const bodyOf=(out)=>{
    const at=out.indexOf('<g transform="');
    const from=out.indexOf(">",at)+1, to=out.indexOf("</g>",from);
    return out.slice(from,to);
};
const ink=(type,p,extra={})=>({type,p,ink:"#e6a5cc",fill:"none",width:3,opacity:1,...extra});
const marker=(p,extra={})=>({type:"marker",p,ink:"#e6a5cc",width:12,opacity:.45,...extra});
function drawMarker(points){
    const s=m.state(); s.tool="marker";
    m.start(s,points[0][0],points[0][1]);
    for(let i=1;i<points.length-1;i++)m.move(s,points[i][0],points[i][1]);
    m.finish(s,points[points.length-1][0],points[points.length-1][1]);
    return s;
}
const loop=()=>{
    const out=[];
    for(let i=0;i<=40;i++){
        const u=i/40*Math.PI*2;
        out.push([200+70*Math.cos(u),200+70*Math.sin(u)]);
    }
    return out;
};
function over(fg,bg,alpha){
    const f=[1,3,5].map(i=>parseInt(fg.slice(i,i+2),16)), b=[1,3,5].map(i=>parseInt(bg.slice(i,i+2),16));
    return "#"+f.map((v,i)=>Math.round(v*alpha+b[i]*(1-alpha)).toString(16).padStart(2,"0")).join("");
}

test("the marker is its own tool, wide and translucent by default, with no pen fields",()=>{
    a.equal(S.MARKER.width,12);
    a.ok(S.MARKER.opacity>.2&&S.MARKER.opacity<.7);
    a.deepEqual(S.shapeStyle("marker",{ink:"#97c9bc",width:6,opacity:1}),
        {ink:"#97c9bc",width:12,opacity:.45});
    a.ok(S.supports("marker","markerWidth")&&!S.supports("marker","penMode"));
    a.ok(!S.supports("pen","markerWidth"));
    a.equal(S.shapeStyle("marker",{ink:"#e6a5cc",markerWidth:1}).width,4);
    a.equal(S.shapeStyle("marker",{ink:"#e6a5cc",markerWidth:999}).width,48);
    a.equal(S.shapeStyle("marker",{ink:"#e6a5cc",markerOpacity:-1}).opacity,.1);
    a.equal(S.shapeStyle("marker",{ink:"#e6a5cc",markerOpacity:2}).opacity,.9);
    const s=drawMarker([[100,200],[200,200],[300,240]]);
    const o=s.doc[0];
    a.equal(o.type,"marker");
    a.deepEqual(Object.keys(o).sort(),["ink","opacity","p","type","width"]);
    a.equal(o.width,S.MARKER.width);
    a.equal(o.opacity,S.MARKER.opacity);
    a.equal(o.penMode,undefined);
    a.equal(o.fill,undefined);
    a.equal(m.reach(o),o.width/2);
    const box=bodyOf(svg(view([o]),800,600));
    a.equal((box.match(/<path /g)||[]).length,1);
    a.ok(box.includes('stroke-width="12"'));
    a.ok(box.includes('opacity="0.45"'));
    a.ok(box.includes('stroke-linecap="round"'));
});

test("one path per stroke keeps self-overlap flat; a separated stroke behaves like paint, not an eraser",()=>{
    const s=drawMarker(loop());
    a.equal(s.doc.length,1);
    const out=svg(view([s.doc[0]]),800,600), body=bodyOf(out);
    const paths=body.match(/<path [^>]+>/g)||[];
    a.equal(paths.length,1);
    a.equal((paths[0].match(/opacity=/g)||[]).length,1);
    a.ok(paths[0].includes('opacity="0.45"'));
    a.ok(!body.includes('opacity="0.9"')&&!body.includes('opacity="0.225"'));
    // A rectangle below survives the marker's paint unchanged and stays behind it.
    const rect=ink("rect",[[20,20],[180,20],[180,120],[20,120]],{fill:"#69435e",width:2});
    const rectMarkup=svg(view([rect]),800,600).match(/<rect stroke="#e6a5cc"[^>]*\/>/)[0];
    const mixed=svg(view([rect,s.doc[0]]),800,600);
    a.ok(mixed.includes(rectMarkup));
    a.ok(mixed.indexOf(rectMarkup)<mixed.indexOf('stroke-width="12"'));
    a.deepEqual(JSON.parse(JSON.stringify(rect)),{type:"rect",p:[[20,20],[180,20],[180,120],[20,120]],ink:"#e6a5cc",fill:"#69435e",width:2,opacity:1});
    // The eraser still treats the marker as the topmost object, never as a mode of the marker.
    const e=m.state([{...s.doc[0]}]); e.tool="erase"; m.start(e,270,200);
    a.equal(m.finish(e,270,200),true);
    a.equal(e.doc.length,0);
});

test("the marker preview is the same one-path paint and cancel writes nothing",()=>{
    const s=m.state(); s.tool="marker";
    m.start(s,100,200); m.move(s,200,200);
    a.equal(s.doc.length,0);
    const first=bodyOf(svg(s,800,600));
    m.move(s,300,240);
    const second=bodyOf(svg(s,800,600));
    a.notEqual(first,second);
    a.equal((second.match(/<path /g)||[]).length,1);
    a.ok(second.includes('opacity="0.45"'));
    a.equal(m.cancel(s),true);
    a.equal(s.doc.length,0);
    a.equal(s.past.length,0);
    a.ok(!svg(s,800,600).includes('stroke-width="12"'));
});

test("the marker reads on both papers at its stored per-stroke opacity",()=>{
    const o=marker([[100,200],[300,200]]);
    const dark=bodyOf(svg(view([o]),800,600));
    const light=bodyOf(svg(view([o]),800,600,{dark:false}));
    a.ok(dark.includes('stroke="#e6a5cc"'));
    a.ok(light.includes('stroke="#b4337f"'));
    for(const [paper,fg] of [[theme.canvas.dark.paper,theme.ink(o.ink,true)],[theme.canvas.light.paper,theme.ink(o.ink,false)]]){
        const mixed=over(fg,paper,o.opacity);
        a.ok(theme.contrast(mixed,paper)>=1.9,paper+" "+theme.contrast(mixed,paper).toFixed(2));
    }
    a.notEqual(dark,light);                       // the theme maps the stroke, not the document
    a.equal(o.opacity,.45);
});

test("selection, movement, lasso, eraser and undo keep the marker's style",()=>{
    const s=drawMarker([[100,200],[200,200],[300,200]]);
    const before=JSON.parse(JSON.stringify(s.doc[0]));
    // Lasso the whole stroke: the wide paint is padded by the painted reach.
    s.tool="lasso"; m.start(s,50,150); m.move(s,350,150); m.move(s,350,250); m.move(s,50,250);
    a.equal(m.finish(s,50,150),false);
    a.deepEqual(m.selection(s),[0]);
    a.equal(s.doc.length,1);
    // Drag it as one object.
    s.tool="select"; m.start(s,200,200); a.equal(s.sel,0);
    a.equal(m.finish(s,220,230),true);
    const moved=s.doc[0];
    a.deepEqual(moved.p,[[120,230],[220,230],[320,230]]);
    a.equal(moved.type,"marker");
    a.equal(moved.ink,before.ink);
    a.equal(moved.width,before.width);
    a.equal(moved.opacity,before.opacity);
    // Undo the drag, then the creation; redo restores the same style.
    a.equal(m.history(s,true),true);
    a.deepEqual(s.doc[0],before);
    a.equal(m.history(s,true),true);
    a.equal(s.doc.length,0);
    a.equal(m.history(s,false),true);
    a.deepEqual(s.doc[0],before);
    a.equal(m.history(s,false),true);
    a.equal(s.doc[0].p[0][0],120);
    // Delete the selection and undo it.
    m.selectOnly(s,0);
    a.equal(m.remove(s),true);
    a.equal(s.doc.length,0);
    a.equal(m.history(s,true),true);
    a.equal(s.doc[0].opacity,before.opacity);
});

test("a tap paints a round wide dot, a long gesture stays bounded, and off-screen paint is culled",()=>{
    const dot=m.state(); dot.tool="marker"; m.start(dot,100,100); m.finish(dot,100,100);
    a.equal(dot.doc[0].p.length,1);
    const one=bodyOf(svg(view([dot.doc[0]]),500,500));
    a.ok(one.includes('<circle cx="100" cy="100" r="6"'));
    a.ok(one.includes('opacity="0.45"'));

    const s=m.state(); s.tool="marker"; m.start(s,0,0);
    for(let x=2;x<=12000;x+=2)m.move(s,x,0);
    a.equal(s.doc.length,0);
    a.ok(s.drag.preview.p.length<=4096);
    m.finish(s,12000,0);
    a.ok(s.doc[0].p.length<=4096);
    a.deepEqual(s.doc[0].p[0],[0,0]);
    a.deepEqual(s.doc[0].p[s.doc[0].p.length-1],[12000,0]);

    const far=marker([[2000,2000],[2200,2000]]);
    a.ok(!svg(view([far]),800,600).includes("M2000 2000"));
});
