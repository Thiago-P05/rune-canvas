const test=require("node:test"), a=require("node:assert/strict");
const m=require("../plugin/model"), {svg}=require("../plugin/art");
const notes=require("../plugin/text"), S=require("../plugin/canvas-style"), theme=require("../plugin/theme");

const view=(doc,extra={})=>({doc,x:0,y:0,zoom:1,sel:-1,drag:null,...extra});
const bodyOf=(out)=>{
    const at=out.indexOf('<g transform="');
    const from=out.indexOf(">",at)+1, to=out.indexOf("</g>",from);
    return out.slice(from,to);
};
const card=()=>({type:"sticky",p:[[200,200]],text:"uno\ndos",ink:"#2a2230",fill:"#f6d977",width:1,opacity:1});
const cardMarkup=(out)=>(out.match(/<rect x="200" y="200" width="[^"]+" height="[^"]+" fill="#f6d977" stroke="#7a5c14" stroke-width="1"\/>/)||[])[0];
const line=(type,p,extra={})=>({type,p,ink:"#e6a5cc",fill:"none",width:3,opacity:1,...extra});

test("a sticky is its own model: opaque card, wrapped multiline text, bounded defaults",()=>{
    a.equal(notes.STICKY.width,160);
    a.equal(notes.STICKY.fontSize,14);
    a.equal(notes.STICKY.maxChars,280);
    a.equal(notes.STICKY.maxLines,8);
    a.deepEqual(S.shapeStyle("sticky",{ink:"#97c9bc",width:9,opacity:.3}),
        {ink:"#2a2230",width:1,opacity:1,fill:"#f6d977"});
    a.ok(S.supports("sticky","stickyFill")&&S.supports("sticky","stickyWidth")&&S.supports("sticky","stickyFont"));
    a.ok(!S.supports("sticky","penMode")&&!S.supports("sticky","ink"));
    a.ok(!S.supports("sticky","opacity")&&!S.supports("sticky","width"));
    a.ok(S.supports("marker","ink")&&S.supports("marker","opacity")&&S.supports("marker","width"));
    const s=m.state();
    a.equal(m.sticky.create(s,200,200,"Comprar leche\nLlamar a Ana"),0);
    const o=s.doc[0];
    a.equal(o.type,"sticky");
    a.deepEqual(Object.keys(o).sort(),["fill","ink","opacity","p","text","type","width"]);
    a.equal(o.text,"Comprar leche\nLlamar a Ana");
    a.equal(o.fill,"#f6d977");
    a.equal(o.ink,"#2a2230");
    a.equal(o.opacity,1);
    a.equal(o.w,undefined);
    a.equal(o.fontSize,undefined);
    a.equal(s.past.length,1);
    const L=m.sticky.layout(o);
    a.equal(L.fontSize,14);
    a.equal(L.width,160);
    a.ok(Math.abs(L.height-(2*8+2*14*1.35))<1e-9,L.height);
    a.deepEqual(L.lines,["Comprar leche","Llamar a Ana"]);
    a.deepEqual(m.bounds(o),L.frame);
    a.deepEqual(m.sticky.frame(o),L.frame);
    a.equal(m.reach(o),0);                       // the frame is the hit area, not half a stroke
});

test("creation converts the screen point through pan and zoom; the card size stays in points",()=>{
    const a1=m.state();
    a1.zoom=1;a1.x=0;a1.y=0;
    a.equal(m.sticky.create(a1,300,250,"Hola",{width:200,fontSize:20}),0);
    a.deepEqual(a1.doc[0].p,[[300,250]]);
    a.equal(a1.doc[0].w,200);
    a.equal(a1.doc[0].fontSize,20);
    const z=m.state();
    z.zoom=4;z.x=100;z.y=50;
    a.equal(m.sticky.create(z,300*4+100,250*4+50,"Hola",{width:200,fontSize:20}),0);
    a.deepEqual(z.doc[0].p,[[300,250]]);
    a.equal(z.doc[0].w,a1.doc[0].w);
    a.equal(z.doc[0].fontSize,a1.doc[0].fontSize);
    a.deepEqual(m.sticky.frame(z.doc[0]),m.sticky.frame(a1.doc[0]));
});

test("a free note and a sticky are different models in the paint and in the document",()=>{
    const free=line("text",[[200,200]],{text:"uno",width:1,fill:"none"});
    const sticky=card();
    const outFree=svg(view([free]),500,400), outSticky=svg(view([sticky]),500,400);
    a.ok(!outFree.includes('fill="#f6d977"'));
    a.ok(!outFree.includes('stroke="#7a5c14"'));
    a.ok(outSticky.includes('fill="#f6d977"'));
    a.ok(outSticky.includes('stroke="#7a5c14"'));
    a.ok(outSticky.includes('fill="#2a2230"'));
    a.ok(!outSticky.includes("<text"));
    a.ok((outSticky.match(/<path /g)||[]).length>(outFree.match(/<path /g)||[]).length); // two lines of glyphs
    // The card is opaque and painted in document order: above earlier ink, below later ink.
    const before=line("pen",[[20,220],[60,220]]);
    const after=line("pen",[[400,220],[440,220]]);
    const all=svg(view([before,sticky,after]),500,400);
    a.equal(cardMarkup(all).includes("fill-opacity"),false);
    a.ok(all.indexOf('M20 220')<all.indexOf('fill="#f6d977"'));
    a.ok(all.indexOf('fill="#f6d977"')<all.indexOf('M400 220'));
});

test("the card and its text keep contrast on both papers without being rewritten",()=>{
    const outD=svg(view([card()]),500,400);
    const outL=svg(view([card()]),500,400,{dark:false});
    a.equal(bodyOf(outD),bodyOf(outL));          // the sticky is physical paper, not a theme ink
    a.ok(theme.contrast(notes.STICKY.ink,notes.STICKY.fill)>=7);
    a.ok(theme.contrast(notes.STICKY.border,"#ffffff")>=3);
    a.ok(theme.contrast(notes.STICKY.border,"#100c10")>=3);
    a.ok(theme.contrast(notes.STICKY.fill,"#100c10")>=7);
});

test("multiline editing has a clear character and line limit and is one undo step",()=>{
    const s=m.state();
    a.equal(m.sticky.create(s,200,200,"uno\ndos"),0);
    a.equal(s.past.length,1);
    a.equal(m.sticky.edit(s,0,"uno\ndos\ntres"),true);
    a.equal(s.doc[0].text,"uno\ndos\ntres");
    a.equal(m.sticky.layout(s.doc[0]).lines.length,3);
    a.equal(s.past.length,2);
    a.equal(m.sticky.edit(s,0,"uno\ndos\ntres"),false);   // no-op: no undo
    a.equal(s.past.length,2);
    a.equal(m.sticky.edit(s,0,"  \n  "),false);            // empty never writes
    a.equal(m.sticky.edit(s,0,"uno\ndos"),true);
    a.equal(s.past.length,3);
    a.equal(m.history(s,true),true);
    a.equal(s.doc[0].text,"uno\ndos\ntres");
    a.equal(m.history(s,true),true);
    a.equal(s.doc.length,1);
    a.equal(s.doc[0].text,"uno\ndos");
    a.equal(m.history(s,true),true);                 // the creation is one more undo step
    a.equal(s.doc.length,0);
    a.equal(m.history(s,false),true);
    a.equal(s.doc[0].text,"uno\ndos");
    // Clear limits: 281 code units, or a ninth wrapped/explicit line, is rejected whole.
    a.equal(m.sticky.MAX_CHARS,notes.STICKY.maxChars);
    a.equal(m.sticky.MAX_LINES,notes.STICKY.maxLines);
    a.equal(m.sticky.normalize("x".repeat(281),{width:480,fontSize:14}),null);
    a.equal(m.sticky.normalize("x".repeat(280),{width:480,fontSize:14}).length,280);
    a.equal(m.sticky.normalize("a\nb\nc\nd\ne\nf\ng\nh\ni",{}),null);
    const before=JSON.stringify(s.doc),past=s.past.length;
    a.equal(m.sticky.edit(s,0,"x".repeat(281)),false);
    a.equal(m.sticky.edit(s,0,"a\nb\nc\nd\ne\nf\ng\nh\ni"),false);
    a.equal(m.sticky.edit(s,0,""),false);
    a.equal(m.sticky.edit(s,9,"x"),false);
    a.equal(JSON.stringify(s.doc),before);
    a.equal(s.past.length,past);
});

test("normalization preserves lines, turns tabs into blanks and trims the edges",()=>{
    const s=m.state();
    m.sticky.create(s,200,200,"  uno\r\n\tdos  \r\n\r\n",{});
    a.equal(s.doc[0].text,"uno\ndos");               // blanks at each line edge are trimmed
    a.equal(m.sticky.normalize("a\rb",{}),"a\nb");         // lone CR is a line break
    a.equal(m.sticky.normalize("a\u0007b",{}),"a b");
    a.equal(m.sticky.normalize("   ",{}),null);
    a.equal(m.sticky.normalize(42,{}),null);
});

test("long words wrap inside the card; the frame grows with the wrapped line count",()=>{
    const s=m.state();
    a.equal(m.sticky.create(s,200,200,"palabra ".repeat(8),{}),0);
    const o=s.doc[0], L=m.sticky.layout(o);
    a.ok(L.lines.length>1);
    a.ok(L.lines.length<=notes.STICKY.maxLines);
    for(const text of L.lines)a.ok(notes.advance(text,L.fontSize)<=L.width-2*L.padding+1e-9);
    a.ok(Math.abs(L.height-(2*8+L.lines.length*L.fontSize*1.35))<1e-9);
    // A single huge token is hard-broken instead of overflowing the card.
    const hard=m.state();
    m.sticky.create(hard,200,200,"x".repeat(120),{});
    const HL=m.sticky.layout(hard.doc[0]);
    a.ok(HL.lines.length>1);
    for(const text of HL.lines)a.ok(notes.advance(text,HL.fontSize)<=HL.width-2*HL.padding+1e-9);
});

test("width, font size and card color come from the dedicated style fields when present",()=>{
    const s=m.state();
    s.style.stickyWidth=240; s.style.stickyFont=20; s.style.stickyFill="#d7e3fb";
    a.equal(m.sticky.create(s,0,0,"a"),0);
    a.equal(s.doc[0].w,240);
    a.equal(s.doc[0].fontSize,20);
    a.equal(s.doc[0].fill,"#d7e3fb");
    m.sticky.create(s,0,100,"b",{width:400,fontSize:24});
    a.equal(s.doc[1].w,400);
    a.equal(s.doc[1].fontSize,24);
    a.equal(s.doc[1].fill,"#d7e3fb");
});

test("width and font size are bounded; the optional fields appear only when they differ",()=>{
    const s=m.state();
    m.sticky.create(s,0,0,"a",{width:1000,fontSize:999});
    a.equal(s.doc[0].w,notes.STICKY.maxWidth);
    a.equal(s.doc[0].fontSize,notes.STICKY.maxFont);
    m.sticky.create(s,0,100,"a",{width:1,fontSize:1});
    a.equal(s.doc[1].w,notes.STICKY.minWidth);
    a.equal(s.doc[1].fontSize,notes.STICKY.minFont);
    m.sticky.create(s,0,200,"a",{width:160,fontSize:14});
    a.equal("w" in s.doc[2],false);
    a.equal("fontSize" in s.doc[2],false);
});

test("hit, selection, movement, lasso, eraser and undo operate on the card as a whole",()=>{
    const s=m.state();
    m.sticky.create(s,200,200,"uno\ndos");
    const o=s.doc[0], f=m.sticky.frame(o);
    s.tool="select"; m.start(s,210,210); a.equal(s.sel,0);
    m.start(s,f[0]-30,f[1]-30); a.equal(s.sel,-1);
    m.start(s,210,210); a.equal(m.finish(s,240,230),true);
    const moved=s.doc[0];
    a.deepEqual(moved.p,[[230,220]]);
    a.equal(moved.text,"uno\ndos");
    a.equal(moved.fill,"#f6d977");
    a.equal(m.history(s,true),true);
    a.deepEqual(s.doc[0].p,[[200,200]]);
    // Lasso by the painted card frame, not a seeded index.
    const l=m.state([JSON.parse(JSON.stringify(o))]);
    l.tool="lasso"; m.start(l,150,150); m.move(l,420,150); m.move(l,420,420); m.move(l,150,420);
    a.equal(m.finish(l,150,150),false);
    a.deepEqual(m.selection(l),[0]);
    // A tap and a sweep through the card both remove it.
    const tap=m.state([JSON.parse(JSON.stringify(o))]); tap.tool="erase"; m.start(tap,210,210);
    a.equal(m.finish(tap,210,210),true);
    a.equal(tap.doc.length,0);
    const sweep=m.state([JSON.parse(JSON.stringify(o))]); sweep.tool="erase"; m.start(sweep,100,220);
    m.move(sweep,450,220);
    a.equal(sweep.drag.hit.size,1);
    a.equal(m.finish(sweep,450,220),true);
    a.equal(sweep.doc.length,0);
    a.equal(m.history(sweep,true),true);
    a.equal(sweep.doc.length,1);
});

test("the manual sticky path creates on press without a drag, and writes nothing when empty",()=>{
    const s=m.state(); s.tool="sticky";
    a.equal(m.start(s,200,200,"  "),false);
    a.equal(s.doc.length,0);a.equal(s.past.length,0);a.equal(s.drag,null);
    a.equal(m.start(s,200,200,"nota\nlinea"),true);
    a.equal(s.doc.length,1);
    a.equal(s.doc[0].text,"nota\nlinea");
    a.equal(s.drag,null);
    a.equal(m.finish(s,200,200),false);
    a.equal(s.doc.length,1);
});

test("a loaded sticky keeps its text while other shapes still lose editor-only text",()=>{
    const sticky=card(), stale={...line("pen",[[0,0],[10,10]]),text:"stale"};
    const s=m.state([sticky,stale]);
    a.equal(s.doc[0].text,"uno\ndos");
    a.equal("text" in s.doc[1],false);
    a.deepEqual(JSON.parse(JSON.stringify(s.doc)),JSON.parse(JSON.stringify([sticky,line("pen",[[0,0],[10,10]])])));
    a.deepEqual(m.state(JSON.parse(JSON.stringify(s.doc))).doc,s.doc);
});

test("a far sticky is culled; its card and glyphs are bounded by the line limit",()=>{
    const far={...card(),p:[[5000,5000]]};
    a.ok(!svg(view([far]),800,600).includes('fill="#f6d977"'));
    const s=m.state();
    m.sticky.create(s,200,200,"a\nb\nc\nd\ne\nf\ng\nh",{});
    const L=m.sticky.layout(s.doc[0]);
    a.equal(L.lines.length,8);
    a.ok((bodyOf(svg(view([s.doc[0]]),800,600)).match(/<path /g)||[]).length<=8*40);
});
