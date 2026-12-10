const test=require("node:test"), a=require("node:assert/strict");
const m=require("../plugin/model"), draw=require("../plugin/draw"), {svg}=require("../plugin/art");

const VIEW={w:800,h:699,x:0,y:0,zoom:1};
const SMILE=[
    {x:.38,y:.64},{x:.41,y:.673},{x:.45,y:.693},{x:.50,y:.70},
    {x:.55,y:.693},{x:.59,y:.673},{x:.62,y:.64}
];
const FACE={items:[
    {type:"ellipse",x:.5,y:.58,rx:.28,ry:.28,ink:"malva",fill:"none",width:6,opacity:1},
    {type:"ellipse",x:.40,y:.47,rx:.035,ry:.035,ink:"malva",fill:"malva",width:1,opacity:1},
    {type:"ellipse",x:.60,y:.47,rx:.035,ry:.035,ink:"malva",fill:"malva",width:1,opacity:1},
    {type:"pen",points:SMILE,ink:"malva",width:6,opacity:1}
]};
const ELLIPSE={type:"ellipse",x:.5,y:.5,rx:.2,ry:.2};
const PANEL={open:true,state:"visible",sessionId:"ses_a",directory:"/a",key:m.key("/a","ses_a")};
const CONTEXT={sessionId:"ses_a",directory:"/a"};

test("the smiley appends as one atomic undo/redo step",()=>{
    const s=m.state();
    const r=draw.apply(s,VIEW,FACE);
    a.equal(r.added,4);a.equal(r.total,4);a.equal(s.past.length,1);
    a.deepEqual(s.doc.map(o=>o.type),["ellipse","ellipse","ellipse","pen"]);
    const before=JSON.stringify(s.doc);
    a.equal(m.history(s,true),true);a.equal(s.doc.length,0);
    a.equal(m.history(s,false),true);a.equal(JSON.stringify(s.doc),before);
});

test("the batch renders ring, eyes and smile with no text element",()=>{
    const s=m.state();draw.apply(s,VIEW,FACE);
    const art=svg(s,800,699);
    a.equal((art.match(/<ellipse/g)||[]).length,3);
    a.equal((art.match(/<path /g)||[]).length,1);
    a.ok(!art.includes("<text"));
    a.ok(art.includes('fill="#e6a5cc"'));
    a.ok(art.includes('fill="none"'));
});

test("an invalid item rejects the whole batch before state changes",()=>{
    const s=m.state();
    a.throws(()=>draw.apply(s,VIEW,{items:[ELLIPSE,{...ELLIPSE,ink:"#ff0000"}]}),/items\[1\]\.ink/);
    a.equal(s.doc.length,0);a.equal(s.past.length,0);a.equal(s.future.length,0);
});

test("unknown keys, clear-like ops and destination fields are refused",()=>{
    const bad=[
        [{type:"clear"}],
        [{...ELLIPSE,docKey:"x"}],
        [{...ELLIPSE,id:"ses_b"}],
        [{type:"pen",points:[{x:0,y:0},{x:.5,y:.5}],fill:"malva"}],
    ];
    for(const items of bad)a.throws(()=>draw.apply(m.state(),VIEW,{items}));
    a.throws(()=>draw.apply(m.state(),VIEW,{items:[ELLIPSE],store:"drawings"}),/payload\.store/);
});

test("the palette, widths and opacity are a closed set",()=>{
    for(const patch of [{ink:"#123456"},{fill:"#123456"},{width:2},{width:4},{opacity:.5},{opacity:0}]){
        a.throws(()=>draw.apply(m.state(),VIEW,{items:[{...ELLIPSE,...patch}]}));
    }
});

test("finite coordinates and fitted sizes are enforced",()=>{
    for(const patch of [{x:-.01},{x:1.01},{y:NaN},{rx:Infinity},{rx:0},{ry:0}]){
        a.throws(()=>draw.apply(m.state(),VIEW,{items:[{...ELLIPSE,...patch}]}));
    }
    a.throws(()=>draw.apply(m.state(),VIEW,{items:[{...ELLIPSE,rx:.9}]}),/leave the visible canvas/);
    a.throws(()=>draw.apply(m.state(),VIEW,{items:[{...ELLIPSE,x:.02,rx:.5}]}),/leave the visible canvas/);
});

test("counts stay bounded: items, points, text and document size",()=>{
    a.throws(()=>draw.apply(m.state(),VIEW,{items:Array(33).fill(ELLIPSE)}),/1 to 32/);
    const many=Array.from({length:513},(_,i)=>({x:i/512,y:.5}));
    a.throws(()=>draw.apply(m.state(),VIEW,{items:[{type:"pen",points:many}]}),/at most 512 points/);
    a.throws(()=>draw.apply(m.state(),VIEW,{items:[{type:"pen",points:[{x:.5,y:.5}]}]}),/at least 2 points/);
    a.throws(()=>draw.apply(m.state(),VIEW,{items:[{type:"line",points:[{x:0,y:0},{x:.5,y:.5},{x:1,y:1}]}]}),/exactly 2 points/);
    a.throws(()=>draw.apply(m.state(),VIEW,{items:[{type:"text",x:.1,y:.2,text:"x".repeat(161)}]}),/at most 160/);
    const pens=Array.from({length:5},()=>({type:"pen",points:Array.from({length:500},(_,i)=>({x:i/499,y:.5}))}));
    a.throws(()=>draw.apply(m.state(),VIEW,{items:pens}),/2048 points/);
    const full=m.state(Array.from({length:999},()=>({type:"ellipse",p:[[0,0],[1,1]],ink:"#e6a5cc",fill:"none",width:3,opacity:1})));
    a.throws(()=>draw.apply(full,VIEW,{items:[ELLIPSE,ELLIPSE]}),/1000 elements/);
    a.equal(full.doc.length,999);
});

test("text is one line of glyph-covered characters",()=>{
    const s=m.state();
    draw.apply(s,VIEW,{items:[{type:"text",x:.1,y:.3,text:"Canción ¿qué? ñandú"}]});
    a.equal(s.doc[0].text,"Canción ¿qué? ñandú");
    a.throws(()=>draw.apply(m.state(),VIEW,{items:[{type:"text",x:.1,y:.3,text:"a\nb"}]}),/line breaks/);
    a.throws(()=>draw.apply(m.state(),VIEW,{items:[{type:"text",x:.1,y:.3,text:"😀"}]}),/no glyph/);
    a.throws(()=>draw.apply(m.state(),VIEW,{items:[{type:"text",x:.1,y:.3,text:"   "}]}),/non-blank/);
    a.throws(()=>draw.apply(m.state(),VIEW,{items:[{type:"text",x:.95,y:.3,text:"Hola mundo"}]}),/horizontally/);
});

test("pan and zoom keep the batch inside the visible viewport",()=>{
    for(const view of [
        {w:800,h:699,x:-150,y:-80,zoom:2},
        {w:350,h:699,x:1200,y:-900,zoom:.25},
        {w:800,h:699,x:-9000,y:4000,zoom:4},
    ]){
        const s=m.state();draw.apply(s,view,FACE);
        for(const item of s.doc){
            const [l,t,r,b]=m.bounds(item);
            const box=[l*view.zoom+view.x,t*view.zoom+view.y,r*view.zoom+view.x,b*view.zoom+view.y];
            a.ok(box[0]>=0&&box[1]>=0&&box[2]<=view.w&&box[3]<=view.h,JSON.stringify(box));
            a.ok(box[0]>=draw.margin-1&&box[1]>=draw.margin-1&&box[2]<=view.w-draw.margin+1&&box[3]<=view.h-draw.margin+1);
        }
    }
});

test("pan and zoom do not move existing ink",()=>{
    const s=m.state();
    s.tool="pen";m.start(s,10,10);m.finish(s,20,20);
    const first=JSON.stringify(s.doc[0]);
    draw.apply(s,{w:800,h:699,x:-300,y:200,zoom:3},FACE);
    a.equal(JSON.stringify(s.doc[0]),first);
    a.equal(s.doc.length,5);a.equal(s.past.length,2);
});

test("a manual gesture is refused and its preview survives",()=>{
    const s=m.state();s.tool="pen";m.start(s,10,10);m.move(s,20,20);
    const preview=JSON.stringify(s.drag.preview);
    a.throws(()=>draw.apply(s,VIEW,FACE),/manual gesture/);
    a.equal(JSON.stringify(s.drag.preview),preview);
    a.equal(s.doc.length,0);a.equal(s.past.length,0);
});

test("the destination must be the open, visible panel of the calling session",()=>{
    a.deepEqual(draw.destination(PANEL,CONTEXT),CONTEXT);
    a.throws(()=>draw.destination({...PANEL,open:false},CONTEXT),/not open/);
    a.throws(()=>draw.destination({...PANEL,state:"selected"},CONTEXT),/not on screen/);
    a.throws(()=>draw.destination({...PANEL,state:"listed"},CONTEXT),/not on screen/);
    a.throws(()=>draw.destination(PANEL,{sessionId:"ses_b",directory:"/a"}),/shows ses_a/);
    a.throws(()=>draw.destination(PANEL,{sessionId:"ses_a",directory:"/b"}),/workspace/);
    a.throws(()=>draw.destination(PANEL,{sessionId:"",directory:"/a"}),/no sessionId/);
});

test("sameDoc ignores object key order but keeps content and array order",()=>{
    a.equal(draw.sameDoc([{a:1,b:[2,{c:3,d:4}]}],[{b:[2,{d:4,c:3}],a:1}]),true);
    a.equal(draw.sameDoc([{a:1}],[{a:2}]),false);
    a.equal(draw.sameDoc([{a:1,b:2}],[{a:1}]),false);
    a.equal(draw.sameDoc([1,2],[2,1]),false);
    a.equal(draw.sameDoc([{p:[[0,0],[1,1]]}],[{p:[[1,1],[0,0]]}]),false);
    a.equal(draw.sameDoc([],[]),true);
  });

test("the schema is plain JSON with closed objects and fixed enums",()=>{
    const schema=draw.schema();
    a.equal(JSON.stringify(JSON.parse(JSON.stringify(schema))),JSON.stringify(schema));
    a.equal(schema.additionalProperties,false);
    a.deepEqual(schema.required,["items"]);
    const item=schema.properties.items.items;
    a.equal(item.additionalProperties,false);
    a.deepEqual(item.properties.ink.enum,["malva","marfil","menta"]);
    a.deepEqual(item.properties.width.enum,[1,3,6]);
    a.deepEqual(item.properties.opacity.enum,[.35,.65,1]);
    a.equal(schema.properties.items.maxItems,32);
});
