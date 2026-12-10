const test=require("node:test"), a=require("node:assert/strict");
const m=require("../plugin/model"),{svg}=require("../plugin/art");
test("continuous line; selection move, erase, undo/redo",()=>{
    const s=m.state();m.start(s,10,20);m.move(s,20,30);m.finish(s,40,50);
    a.equal(s.doc[0].p.length,3);
    s.tool="select";m.start(s,20,30);m.finish(s,25,40);
    a.deepEqual(s.doc[0].p[0],[15,30]);s.tool="erase";m.start(s,15,30);
    a.equal(s.doc.length,1);a.equal(m.finish(s,15,30),true);
    a.equal(s.doc.length,0);m.history(s,true);a.equal(s.doc.length,1);
    m.history(s,false);a.equal(s.doc.length,0);
});
test("pan and pointer-anchored zoom do not edit document",()=>{
    const s=m.state();s.tool="hand";m.start(s,0,0);m.finish(s,20,30);
    const before=m.world(s,300,200);m.scale(s,2,300,200);
    a.deepEqual(m.world(s,300,200),before);a.equal(s.past.length,0);
});
test("shape styles, text escaping, render, bounded history",()=>{
    const s=m.state();s.style.fill="#69435e";
    for(const t of ["rect","ellipse","line","arrow"]){s.tool=t;m.start(s,40,40);m.finish(s,10,10);}
    s.tool="text";for(let i=0;i<50;i++)m.start(s,8,8,"a<b&c");
    const art=svg(s,350,550);
    for(const text of ["<rect","<ellipse","<path",'fill="#69435e"'])a.ok(art.includes(text));
    a.ok(!art.includes("<text"));
    a.ok(!art.includes("a&lt;"));
    a.equal(s.past.length,40);
});
test("a note keeps its z-order above earlier ink and below later ink",()=>{
    const s=m.state();
    s.tool="pen";m.start(s,0,0);m.finish(s,30,0);
    s.tool="text";m.start(s,10,20,"Hola");
    s.tool="pen";m.start(s,0,40);m.finish(s,30,40);
    const art=svg(s,350,550);
    const note=art.indexOf('<g transform="translate(10 20)');
    const before=art.indexOf('<path stroke="#e6a5cc"');
    const after=art.lastIndexOf('<path stroke="#e6a5cc"');
    a.ok(note>before&&note<after);
});
test("notes are vector outlines, including Spanish accents and missing glyphs",()=>{
    const glyphs=require("../plugin/glyphs");
    for(const cp of [0xE1,0xE9,0xED,0xF3,0xFA,0xFC,0xF1,0xC1,0xBF,0xA1,0x20AC]) {
        a.ok(glyphs.chars[cp] && glyphs.chars[cp][1], "glyph "+cp.toString(16));
    }
    const s=m.state();s.tool="text";
    m.start(s,10,20,"Hola");
    m.start(s,10,40,"Canción ¿qué? ñandú €");
    m.start(s,10,60,"😀");
    const art=svg(s,350,550);
    a.ok(!art.includes("<text"));
    a.ok(!art.includes("Hola"));
    a.ok(!art.includes("Canción"));
    a.ok((art.match(/<path /g)||[]).length>20);
    a.ok(art.includes('fill="#e6a5cc"'));
});
test("directory preferred, no cross-namespace collisions",()=>{
    a.equal(m.key("a","1"),m.key("a","2"));a.notEqual(m.key("a","1"),m.key("b","1"));
    a.notEqual(m.key("a","1"),m.key("","a"));a.equal(m.key("",""),null);
});
function draw(s,tool,x,y,xx,yy){
    s.tool=tool;m.start(s,x,y);m.finish(s,xx,yy);
}
test("erase through an ellipse's unpainted corner, including a filled ellipse",()=>{
    for(const fill of ["none","#69435e"]){
        const s=m.state();
        draw(s,"pen",1,1,1,1);s.style.fill=fill;draw(s,"ellipse",0,0,100,100);
        s.tool="erase";m.start(s,1,1);a.equal(m.finish(s,1,1),true);
        a.deepEqual(s.doc.map(o=>o.type),["ellipse"]);
    }
});
test("hollow centers pass through, filled centers and painted edges select topmost",()=>{
    for(const tool of ["rect","ellipse"]){
        const s=m.state();draw(s,"pen",50,50,50,50);draw(s,tool,0,0,100,100);
        s.tool="select";m.start(s,50,50);a.equal(s.sel,0);
        m.start(s,50,0);a.equal(s.sel,1);
        s.style.fill="#69435e";draw(s,tool,0,0,100,100);
        s.tool="select";m.start(s,50,50);a.equal(s.sel,2);
        s.zoom=4;m.start(s,200,-11);a.equal(s.sel,2);
        m.start(s,200,-13);a.equal(s.sel,-1);
    }
});
test("thin ellipse uses distance to perimeter, not its box or center ray",()=>{
    const s=m.state();draw(s,"ellipse",0,0,500,30);s.zoom=4;s.tool="select";
    // Top half of the ellipse at x=375 has y≈2.01.
    m.start(s,375*4,0);a.equal(s.sel,0);
    m.start(s,375*4,8*4);a.equal(s.sel,-1);
});
test("arrow tip can be selected beyond the shaft bounds",()=>{
    const s=m.state();s.style.width=6;draw(s,"arrow",0,0,100,0);
    s.zoom=4;s.tool="select";m.start(s,88*4,6*4);a.equal(s.sel,0);
});
test("long strokes stay bounded and preserve both ends, even on subpixel release",()=>{
    const s=m.state();m.start(s,0,0);
    for(let x=2;x<=10002;x+=2){
        m.move(s,x,0);a.ok(s.drag.preview.p.length<=4096);
    }
    m.finish(s,10002.2,0);
    const pts=s.doc[0].p;
    a.deepEqual(pts[0],[0,0]);a.deepEqual(pts.at(-1),[10002.2,0]);a.ok(pts.length<=4096);
});
test("only notes retain editor text, including after loading older shapes",()=>{
    const s=m.state();
    for(const tool of ["pen","line","arrow","rect","ellipse","text"]){
        s.tool=tool;m.start(s,0,0," nota ");m.finish(s,1,1);
    }
    for(const shape of s.doc.slice(0,-1))a.ok(!("text" in shape));
    a.equal(s.doc.at(-1).text,"nota");
    const legacy=s.doc.map(o=>({...o,text:o.type==="text"?"nota":"stale"}));
    a.deepEqual(m.state(legacy).doc,s.doc);a.equal(legacy[0].text,"stale");
});

test("a fast sweep deletes every figure it crosses, as one undo step",()=>{
    const s=m.state();
    s.style.fill="#69435e";
    for(const x of [100,200,300]) draw(s,"ellipse",x-30,70,x+30,130);
    draw(s,"rect",50,200,150,260);
    a.equal(s.doc.length,4);
    s.style.fill="none";s.tool="erase";m.start(s,20,100);
    m.move(s,380,100); // one event: the capsule crosses all three circles
    a.equal(s.drag.hit.size,3);
    a.equal(s.doc.length,4);          // the preview did not change the document
    a.equal(s.past.length,4);
    a.deepEqual(JSON.parse(JSON.stringify(s.doc)).map(o=>o.type),["ellipse","ellipse","ellipse","rect"]);
    a.equal(m.finish(s,380,100),true);
    a.deepEqual(s.doc.map(o=>o.type),["rect"]);
    a.equal(s.past.length,5);         // exactly one commit
    m.history(s,true);a.equal(s.doc.length,4);
    m.history(s,false);a.equal(s.doc.length,1);
});
test("a hollow interior is not swept by its bounding box, and an empty pass adds no undo",()=>{
    const s=m.state();
    draw(s,"rect",0,0,200,200);
    s.tool="erase";m.start(s,50,50);m.move(s,150,150);
    a.equal(s.drag.hit.size,0);
    a.equal(m.finish(s,150,150),false);
    a.equal(s.doc.length,1);a.equal(s.past.length,1);
    m.start(s,-10,100);a.equal(m.finish(s,5,100),true);
    a.equal(s.doc.length,0);
});
test("a hollow ellipse keeps its empty middle; only its outline is swept",()=>{
    const s=m.state();
    draw(s,"ellipse",300,0,500,100);
    s.tool="erase";
    m.start(s,360,50);m.move(s,440,50); // inside the empty middle
    a.equal(s.drag.hit.size,0);
    a.equal(m.finish(s,440,50),false);
    m.start(s,305,0);m.move(s,315,10);   // through the empty bbox corner
    a.equal(s.drag.hit.size,0);
    a.equal(m.finish(s,315,10),false);
    m.start(s,290,50);a.equal(m.finish(s,310,50),true); // crosses the left outline
    a.equal(s.doc.length,0);
});
test("a tap still deletes only the topmost visible object",()=>{
    const s=m.state();
    s.style.fill="#69435e";
    draw(s,"rect",50,50,150,150);
    draw(s,"rect",60,60,140,140);
    s.tool="erase";m.start(s,100,100);a.equal(s.doc.length,2);
    a.equal(m.finish(s,100,100),true);
    a.equal(s.doc.length,1);
    a.deepEqual(m.bounds(s.doc[0]),[50,50,150,150]);
    a.equal(s.past.length,3);
});
test("a sweep takes what it touches behind the topmost and leaves the rest",()=>{
    const s=m.state();
    draw(s,"pen",0,100,200,100);       // behind the box
    s.style.fill="#69435e";
    draw(s,"rect",80,60,120,140);      // on top, crossing the stroke
    s.style.fill="none";
    draw(s,"pen",0,300,200,300);       // untouched
    s.tool="erase";m.start(s,40,100);m.move(s,160,100);
    a.equal(s.drag.hit.size,2);
    a.equal(m.finish(s,160,100),true);
    a.deepEqual(s.doc.map(o=>o.type),["pen"]);
    a.deepEqual(m.bounds(s.doc[0]),[0,300,200,300]);
});
test("a sweep leaves figures just outside its width, at any zoom",()=>{
    const s=m.state();
    draw(s,"pen",0,100,200,100);
    s.tool="erase";
    m.start(s,0,110);m.move(s,200,110);   // 10 pt away; tolerance is 9.5
    a.equal(s.drag.hit.size,0);
    a.equal(m.finish(s,200,110),false);
    m.start(s,0,109);m.move(s,200,109);   // 9 pt away is inside
    a.equal(s.drag.hit.size,1);
    a.equal(m.finish(s,200,109),true);
    a.equal(s.doc.length,0);
    const z=m.state();
    draw(z,"pen",0,100,200,100);
    z.zoom=4;z.tool="erase";              // guide half-width is 2 document points
    m.start(z,0,416);m.move(z,800,416);   // 4 pt away
    a.equal(z.drag.hit.size,0);m.finish(z,800,416);
    m.start(z,0,412);m.move(z,800,412);   // 3 pt away
    a.equal(z.drag.hit.size,1);
    a.equal(m.finish(z,800,412),true);
});
test("a sweep catches text, arrows and single-point strokes",()=>{
    const s=m.state();
    s.tool="text";m.start(s,50,100,"Hola");
    s.style.width=6;s.tool="arrow";m.start(s,200,100);m.finish(s,300,100);
    s.tool="pen";m.start(s,400,100);m.finish(s,400,100);
    a.equal(s.doc.length,3);
    s.tool="erase";m.start(s,0,100);m.move(s,450,100);
    a.equal(s.drag.hit.size,3);
    a.equal(m.finish(s,450,100),true);
    a.equal(s.doc.length,0);
});
test("the sweep preview is a white guide plus dimmed objects, never in the document",()=>{
    const s=m.state();
    s.style.fill="#69435e";draw(s,"ellipse",100,60,180,140);
    const before=JSON.stringify(s.doc), past=s.past.length;
    s.style.fill="none";s.zoom=2;s.tool="erase";
    m.start(s,40,200);m.move(s,520,200);
    a.equal(JSON.stringify(s.doc),before);
    a.equal(s.past.length,past);
    const art=svg(s,400,300);
    a.ok(art.includes('stroke="#ffffff"'));
    a.ok(art.includes('stroke-width="16"'));   // screen points, unaffected by zoom
    a.ok(art.includes('opacity="0.3"'));
    a.ok(art.includes('opacity="0.35"'));      // dimmed preview
    a.equal(m.cancel(s),true);
    const rest=svg(s,400,300);
    a.ok(!rest.includes('stroke="#ffffff"'));
    a.ok(!rest.includes('opacity="0.35"'));
    a.equal(s.past.length,past);
});
test("cancelling a sweep restores the view without writing or touching history",()=>{
    const s=m.state();
    s.style.fill="#69435e";draw(s,"ellipse",100,60,180,140);
    const before=JSON.stringify(s.doc), past=s.past.length;
    s.style.fill="none";s.tool="erase";m.start(s,80,100);m.move(s,200,100);
    a.ok(s.drag.hit.size>0);
    a.equal(m.cancel(s),true);
    a.equal(s.drag,null);
    a.equal(JSON.stringify(s.doc),before);
    a.equal(s.past.length,past);a.equal(s.future.length,0);
    a.equal(m.cancel(s),false);
});
test("a fast sweep across a populated board stays bounded and catches every stroke",()=>{
    const s=m.state(Array.from({length:1000},(_,i)=>({type:"pen",p:[[i*2,100],[i*2,120]],ink:"#e6a5cc",fill:"none",width:3,opacity:1})));
    s.tool="erase";m.start(s,0,110);m.move(s,2000,110);
    a.equal(s.drag.hit.size,1000);
    a.equal(m.finish(s,2000,110),true);
    a.equal(s.doc.length,0);a.equal(s.past.length,1);
});
test("the guide keeps a bounded trail while hits follow every event",()=>{
    const s=m.state([{type:"pen",p:[[0,0],[2000,0]],ink:"#e6a5cc",fill:"none",width:3,opacity:1}]);
    s.tool="erase";m.start(s,0,0);
    for(let i=1;i<=2000;i++)m.move(s,i,0);
    a.ok(s.drag.trail.length<=512);
    a.equal(s.drag.travel,2000);
    a.equal(s.drag.hit.size,1);
});

test("a solid rect or ellipse is swept when the guide reaches its painted stroke",()=>{
    const r=m.state();
    r.style.fill="#69435e";r.style.width=6;
    draw(r,"rect",20,20,60,60);
    r.tool="erase";m.start(r,10,28);m.move(r,10,52);
    a.equal(r.drag.hit.size,1);
    a.equal(m.finish(r,10,52),true);
    a.equal(r.doc.length,0);
    const e=m.state();
    e.style.fill="#69435e";e.style.width=6;
    draw(e,"ellipse",20,20,60,60);
    e.tool="erase";m.start(e,10,28);m.move(e,10,52);
    a.equal(e.drag.hit.size,1);
    a.equal(m.finish(e,10,52),true);
    a.equal(e.doc.length,0);
});
test("the eraser bounds include an arrowhead past the shaft",()=>{
    const s=m.state();
    s.style.width=6;s.tool="arrow";m.start(s,30,10);m.finish(s,30,60);
    s.zoom=4;s.tool="erase";
    m.start(s,154,196);m.move(s,154,217);
    a.equal(s.drag.hit.size,1);
    a.equal(m.finish(s,154,217),true);
    a.equal(s.doc.length,0);
});
test("a short tangent to a large hollow ellipse is caught beyond the polygon samples",()=>{
    const s=m.state([{type:"ellipse",p:[[-4000,-4000],[4000,4000]],ink:"#e6a5cc",fill:"none",width:3,opacity:1}]);
    s.zoom=4;s.tool="erase";
    const R=4000,th=Math.PI/64,d=1,half=5;
    const px=(R+d)*Math.cos(th), py=(R+d)*Math.sin(th);
    const tx=-Math.sin(th), ty=Math.cos(th);
    m.start(s,(px-tx*half)*4,(py-ty*half)*4);
    m.move(s,(px+tx*half)*4,(py+ty*half)*4);
    a.equal(s.drag.hit.size,1);
    a.equal(m.finish(s,(px+tx*half)*4,(py+ty*half)*4),true);
    a.equal(s.doc.length,0);
});

// ---------------------------------------------------------- optional styles --
test("optional pen, line and fill styles travel only with the type that paints them",()=>{
    const s=m.state();
    s.style.penMode="fountain";s.style.lineStyle="dashed";s.style.fillStyle="soft";s.style.fill="#3b635d";
    s.tool="pen";m.start(s,10,10);m.finish(s,20,20);
    s.tool="line";m.start(s,10,40);m.finish(s,80,40);
    s.tool="arrow";m.start(s,10,60);m.finish(s,80,60);
    s.tool="rect";m.start(s,10,80);m.finish(s,60,120);
    s.tool="ellipse";m.start(s,70,80);m.finish(s,120,120);
    s.tool="text";m.start(s,10,160,"Hola");
    a.deepEqual(Object.keys(s.doc[0]).sort(),["ink","opacity","p","penMode","type","width"]);
    a.equal(s.doc[0].penMode,"fountain");
    a.deepEqual(Object.keys(s.doc[1]).sort(),["ink","lineStyle","opacity","p","type","width"]);
    a.equal(s.doc[1].lineStyle,"dashed");
    a.equal(s.doc[2].lineStyle,"dashed");
    a.deepEqual(Object.keys(s.doc[3]).sort(),["fill","fillStyle","ink","opacity","p","type","width"]);
    a.equal(s.doc[3].fillStyle,"soft");a.equal(s.doc[3].fill,"#3b635d");
    a.equal(s.doc[4].fillStyle,"soft");
    a.deepEqual(Object.keys(s.doc[5]).sort(),["ink","opacity","p","text","type","width"]);
});

test("old shapes keep their exact fields and a reload preserves the optional ones",()=>{
    const old={type:"pen",p:[[0,0],[10,10]],ink:"#e6a5cc",fill:"none",width:3,opacity:1};
    const next={...old,penMode:"fountain"};
    const s=m.state([old,next]);
    a.equal(s.doc[0].penMode,undefined);a.equal(s.doc[1].penMode,"fountain");
    a.deepEqual(m.state(m.clean(s.doc)).doc,s.doc);
});

test("a variable pen's painted reach is used by hit and the eraser",()=>{
    const stroke={type:"pen",p:[[0,100],[200,100]],ink:"#e6a5cc",fill:"none",width:6,opacity:1};
    const plain=m.state([{...stroke}]), pen=m.state([{...stroke,penMode:"pen"}]), fountain=m.state([{...stroke,penMode:"fountain"}]);
    a.equal(m.reach(plain.doc[0]),3);
    a.ok(m.reach(pen.doc[0])>3);a.ok(m.reach(fountain.doc[0])>m.reach(pen.doc[0]));
    plain.tool="select";m.start(plain,100,109.5);a.equal(plain.sel,-1);
    pen.tool="select";m.start(pen,100,109.5);a.equal(pen.sel,0);
    plain.tool="erase";m.start(plain,0,111.5);m.move(plain,200,111.5);a.equal(plain.drag.hit.size,0);
    pen.tool="erase";m.start(pen,0,111.5);m.move(pen,200,111.5);a.equal(pen.drag.hit.size,1);
});


