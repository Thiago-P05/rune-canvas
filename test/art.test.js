const test=require("node:test"),a=require("node:assert/strict"),crypto=require("node:crypto");
const {svg,penFactors}=require("../plugin/art.js");
const ink=(type,p,extra={})=>({type,p,ink:"#e6a5cc",fill:"none",width:3,opacity:1,...extra});
const state=(doc,extra={})=>({doc,x:0,y:0,zoom:1,sel:-1,drag:null,...extra});

test("objects outside the viewport contribute no bytes, not even a background difference",()=>{
  const near=ink("pen",[[10,10],[60,60]]);
  const far=ink("pen",[[2000,2000],[2050,2050]]);
  const left=ink("pen",[[-900,-800],[-850,-750]]);
  const only=svg(state([near]),800,699);
  const all=svg(state([near,far,left]),800,699);
  a.equal(all,only);
  a.ok(only.includes("M10 10 L60 60"));
  a.ok(!all.includes("M2000 2000"));
});

test("a pen preview is never cached: the same object gaining points keeps drawing them",()=>{
  const preview=ink("pen",[[10,10],[20,20]]);
  const st=state([],{drag:{tool:"pen",preview}});
  const first=svg(st,800,699);
  a.ok(first.includes("M10 10 L20 20"));
  preview.p.push([30,35]);
  const second=svg(st,800,699);
  a.ok(second.includes("L30 35"));
  a.notEqual(first,second);
});

test("a selection preview also redraws after the preview object moves",()=>{
  const o=ink("rect",[[10,10],[110,10],[110,60],[10,60]]);
  const preview={...o,p:[[30,30],[130,30],[130,80],[30,80]]};
  const st=state([o],{sel:0,drag:{tool:"select",o,preview}});
  a.ok(svg(st,800,699).includes('x="30" y="30" width="100" height="50"'));
  preview.p=[[50,50],[150,50],[150,100],[50,100]];
  a.ok(svg(st,800,699).includes('x="50" y="50" width="100" height="50"'));
});

test("the erase preview still dims committed objects and draws the guide",()=>{
  const o=ink("rect",[[10,10],[110,10],[110,60],[10,60]]);
  const st=state([o],{drag:{tool:"erase",trail:[[0,0],[200,200]],hit:new Set([0])}});
  const out=svg(st,800,699);
  a.ok(out.includes('opacity="0.35"'));
  a.ok(out.includes('stroke="#ffffff"'));
  a.ok(!out.includes('opacity="1"'));
});

test("a selection box follows a committed object but is dropped when it leaves the view",()=>{
  const o=ink("rect",[[10,10],[110,10],[110,60],[10,60]]);
  a.ok(svg(state([o],{sel:0}),800,699).includes("#eeeeee"));
  a.ok(!svg(state([o],{sel:0,x:-5000,y:-5000}),800,699).includes("#eeeeee"));
});

test("notes are vector outlines with accents, and no native text",()=>{
  const note=ink("text",[[20,220]],{text:"Canción ¿qué? ñandú"});
  const out=svg(state([note]),800,699);
  a.ok(out.includes("<path transform="));
  a.ok(!out.includes("<text"));
  a.ok(out.length>120);
});

// ------------------------------------------------------------------- schemes --
const th=require("../plugin/theme");
const DOC=[
  ink("rect",[[30,40],[110,40],[110,90],[30,90]],{ink:"#f7edde",fill:"#69435e",width:6,opacity:.65}),
  ink("ellipse",[[150,40],[210,40],[210,80],[150,80]],{ink:"#97c9bc",fill:"#3b4f7a",width:1}),
  ink("text",[[20,220]],{text:"Hola",ink:"#f7edde"}),
  ink("pen",[[10,10],[40,20],[80,60]]),
];
test("light paints a real white paper with the mapped inks; dark stays the Canvas paper",()=>{
  const dark=svg(state(DOC),800,699),light=svg(state(DOC),800,699,{dark:false});
  a.ok(dark.includes('fill="#000000"')&&dark.includes('fill="#303030"'));
  a.ok(light.includes('<rect width="100%" height="100%" fill="#ffffff"/>')&&light.includes('fill="#dddddd"'));
  a.ok(!light.includes("#000000")&&!light.includes("#f7edde")&&!light.includes("#e6a5cc"));
  a.ok(light.includes("#2a2230")&&light.includes("#f1cfe4")&&light.includes("#b4337f")&&light.includes("#d3def7"));
  a.equal(svg(state(DOC),800,699,{dark:true}),dark);                       // explicit dark is the default
});
test("the document is never rewritten: both schemes read the same stored inks",()=>{
  const doc=DOC.map(o=>({...o})),before=JSON.stringify(doc);
  svg(state(doc),800,699,{dark:false});svg(state(doc),800,699);
  a.equal(JSON.stringify(doc),before);
});
test("the shape cache is per scheme: flipping never serves the other scheme's string",()=>{
  const st=state(DOC);
  const d1=svg(st,800,699),l1=svg(st,800,699,{dark:false}),d2=svg(st,800,699),l2=svg(st,800,699,{dark:false});
  a.equal(d1,d2);a.equal(l1,l2);a.notEqual(d1,l1);
  const hash=s=>crypto.createHash("sha256").update(s).digest("hex").slice(0,16);
  a.equal(hash(svg(state(DOC,{sel:1}),800,699,{dark:false})),hash(svg(state(DOC,{sel:1}),800,699,{dark:false})));
});
test("the eraser guide and the selection box keep contrast on white without changing their geometry",()=>{
  const o=ink("rect",[[10,10],[110,10],[110,60],[10,60]]);
  const st=state([o],{sel:0,drag:{tool:"erase",trail:[[0,0],[200,200]],hit:new Set([0])}});
  const dark=svg(st,800,699),light=svg(st,800,699,{dark:false});
  a.ok(dark.includes('stroke="#ffffff"')&&light.includes('stroke="#171717"')&&!light.includes('stroke="#ffffff"'));
  a.ok(light.includes('opacity="0.35"'));                                   // the dimming is unchanged
  const strip=s=>s.match(/stroke-width="16" opacity="[^"]+"/)[0];
  a.equal(strip(dark),strip(light));
  a.ok(svg(state([o],{sel:0}),800,699,{dark:false}).includes("#363636"));
});
test("every stored ink reads on white: strokes ≥3:1, fills keep their stroke visible",()=>{
  for(const [dark,light] of Object.entries(th.canvasInk)){
    const fill=["#69435e","#3b635d","#3b4f7a","#6e5a2a","#6b3a3f"].includes(dark);
    if(fill){a.ok(th.contrast(light,"#ffffff")<=1.8,dark+" fill must be a pale tint");a.ok(th.contrast("#2a2230",light)>=7,dark);}
    else a.ok(th.contrast(light,"#ffffff")>=4.5,dark+" stroke "+th.contrast(light,"#ffffff").toFixed(2));
  }
  a.ok(th.contrast(th.canvas.light.guide,"#ffffff")>=10);
  a.ok(th.contrast(th.canvas.light.select,"#ffffff")>=4.5);
  a.equal(th.ink("#abcdef",false),"#abcdef");a.equal(th.ink("none",false),"none");a.equal(th.ink("#e6a5cc",true),"#e6a5cc");
});

test("the painted SVG at rest is pinned to the neutral palette (golden hash)",()=>{
  const doc=[
    ink("pen",[[10,10],[40,20],[80,60]]),
    ink("rect",[[30,40],[110,40],[110,90],[30,90]],{ink:"#f7edde",fill:"#69435e",width:6,opacity:.65}),
    ink("ellipse",[[150,40],[210,40],[210,80],[150,80]],{ink:"#97c9bc",width:1}),
    ink("arrow",[[10,120],[90,160]]),
    ink("text",[[20,220]],{text:"Canción ¿qué? ñandú",ink:"#f7edde"}),
  ];
  const hash=crypto.createHash("sha256").update(svg(state(doc,{sel:1}),800,699)).digest("hex").slice(0,16);
  a.equal(hash,"24133ec7a1003d13");
});

// ---------------------------------------------------------- optional styles --
const bodyOf=(out)=>{
  const at=out.indexOf('<g transform="');
  const from=out.indexOf(">",at)+1, to=out.indexOf("</g>",from);
  return out.slice(from,to);
};

test("missing and monoline penMode paint exactly the same bytes; the new modes paint one bounded ribbon with caps",()=>{
  const pts=[[10,10],[30,14],[60,24],[100,40]];
  a.equal(svg(state([ink("pen",pts,{penMode:"monoline"})]),800,699),svg(state([ink("pen",pts)]),800,699));
  for(const mode of ["pen","fountain"]){
    const out=svg(state([ink("pen",pts,{penMode:mode})]),800,699);
    a.ok(out.includes('fill="#e6a5cc"'));
    a.ok(!out.includes('stroke="#e6a5cc"'));
    a.equal((out.match(/<path d="[^"]+"/g)||[]).length,1);
    a.equal((bodyOf(out).match(/<circle/g)||[]).length,2);
  }
  // A 4096-point stroke is sampled to at most 512 outline pieces: one bounded path plus caps.
  const many=Array.from({length:4096},(_,i)=>[i*.1,Math.sin(i/40)*20]);
  const out=svg(state([ink("pen",many,{penMode:"fountain"})]),800,699);
  const d=out.match(/<path d="([^"]+)"/)[1];
  a.ok((d.match(/L/g)||[]).length<=2*512+2,(d.match(/L/g)||[]).length);
});

test("Pluma tapers by arc length and Plumín by the nib direction, never by event speed or the camera",()=>{
  const P=require("../plugin/canvas-style").PEN;
  // Two points are enough: a real gesture would deliver many, not a special dense seeding.
  const tap=penFactors(ink("pen",[[10,10],[200,10]],{penMode:"pen"}));
  a.equal(tap[0],P.pen.entry);
  a.equal(tap[1],P.pen.tip);
  a.ok(P.pen.body/Math.min(...tap)>3);           // the body is unmistakably wider than the tip
  // The same geometry reversed keeps the same silhouette from its own start.
  const back=penFactors(ink("pen",[[200,10],[10,10]],{penMode:"pen"}));
  a.equal(back[0],P.pen.entry);
  a.equal(back[1],P.pen.tip);
  // A straight line drawn in opposite directions crosses the fixed nib axis differently.
  const fw=penFactors(ink("pen",[[10,10],[200,10]],{penMode:"fountain"}))[0];
  const rv=penFactors(ink("pen",[[200,10],[10,10]],{penMode:"fountain"}))[0];
  a.ok(fw/rv>2.5,fw+" / "+rv);
  // A perpendicular stroke sits at the nib's neutral width, so the contrast is directional.
  a.ok(Math.abs(penFactors(ink("pen",[[10,10],[100,100]],{penMode:"fountain"}))[0]-1)<.01);
  // The caps follow the profile: the Pluma start is visibly wider than its tail.
  const caps=[...bodyOf(svg(state([ink("pen",[[10,10],[200,10]],{penMode:"pen"})]),800,699)).matchAll(/<circle cx="[^"]+" cy="[^"]+" r="([^"]+)"/g)].map(m=>Number(m[1]));
  a.equal(caps.length,2);
  a.ok(caps[0]/caps[1]>2.5,caps.join(","));
  const styled=[
    ink("pen",[[10,10],[40,20],[70,40]],{penMode:"fountain"}),
    ink("line",[[10,80],[200,80]],{lineStyle:"dashed"}),
    ink("rect",[[10,120],[110,120],[110,180],[10,180]],{fill:"#69435e",fillStyle:"soft"}),
    ink("ellipse",[[150,120],[250,120],[250,180],[150,180]],{fill:"#69435e",fillStyle:"hatch"}),
  ];
  const one=svg(state(styled),800,699), three=svg(state(styled,{zoom:3}),800,699);
  a.equal(bodyOf(one),bodyOf(three));            // styles are document-space, not camera-space
  a.ok(one.includes('stroke-dasharray="9 6"'));
});

test("dashed and dotted lines get a dash array; a dashed arrow keeps its head solid",()=>{
  const dashed=svg(state([ink("line",[[10,10],[200,10]],{lineStyle:"dashed"})]),800,699);
  a.ok(dashed.includes('stroke-dasharray="9 6"'));
  const dotted=svg(state([ink("line",[[10,10],[200,10]],{lineStyle:"dotted"})]),800,699);
  a.ok(dotted.includes('stroke-dasharray="0.3 6.6"'));
  const arrow=svg(state([ink("arrow",[[10,10],[200,10]],{lineStyle:"dashed"})]),800,699);
  const paths=arrow.match(/<path [^>]+>/g)||[];
  a.equal(paths.length,2);
  a.ok(paths[0].includes("stroke-dasharray"));
  a.ok(!paths[1].includes("stroke-dasharray"));
  const solid=svg(state([ink("line",[[10,10],[200,10]],{lineStyle:"solid"})]),800,699);
  a.equal(solid,svg(state([ink("line",[[10,10],[200,10]])]),800,699));
});

test("soft and hatch fills add only their paint; a missing fillStyle keeps the old bytes",()=>{
  const solid=svg(state([ink("rect",[[10,10],[110,10],[110,60],[10,60]],{fill:"#69435e"})]),800,699);
  a.equal(solid,svg(state([ink("rect",[[10,10],[110,10],[110,60],[10,60]],{fill:"#69435e",fillStyle:"solid"})]),800,699));
  const soft=svg(state([ink("rect",[[10,10],[110,10],[110,60],[10,60]],{fill:"#69435e",fillStyle:"soft"})]),800,699);
  a.ok(soft.includes('fill="#69435e" fill-opacity="0.5"'));
  const hatch=svg(state([ink("ellipse",[[150,40],[210,40],[210,80],[150,80]],{fill:"#69435e",fillStyle:"hatch"})]),800,699);
  a.ok(hatch.includes('fill="url(#hatch-d-69435e)"'));
  a.ok(hatch.includes('<pattern id="hatch-d-69435e"'));
  const light=svg(state([ink("ellipse",[[150,40],[210,40],[210,80],[150,80]],{fill:"#69435e",fillStyle:"hatch"})]),800,699,{dark:false});
  a.ok(light.includes('fill="url(#hatch-l-69435e)"')&&light.includes('fill="#f1cfe4"'));
});

test("a styled stroke keeps the selection box and the eraser dimming",()=>{
  const o=ink("pen",[[10,10],[100,10]],{penMode:"fountain"});
  a.ok(svg(state([o],{sel:0}),800,699).includes("#eeeeee"));
  const dim=svg(state([o],{drag:{tool:"erase",trail:[[0,0],[200,200]],hit:new Set([0])}}),800,699);
  a.ok(dim.includes('opacity="0.35"'));
});

test("a variable preview is repainted as points arrive and a committed object is cached",()=>{
  const preview=ink("pen",[[10,10],[30,20]],{penMode:"fountain"});
  const st=state([],{drag:{tool:"pen",preview}});
  const first=svg(st,800,699);
  preview.p.push([70,45]);
  const second=svg(st,800,699);
  a.notEqual(first,second);
  const committed=ink("pen",[[10,10],[30,20],[70,45]],{penMode:"fountain"});
  const s1=svg(state([committed]),800,699), s2=svg(state([committed]),800,699);
  a.equal(s1,s2);
});