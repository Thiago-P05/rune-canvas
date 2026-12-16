const test=require("node:test"), a=require("node:assert/strict"), Module=require("node:module");
// Tree-preserving ui stub: the view is rendered exactly as in window-ui.test.js.
const ui=new Proxy({}, {get:(_,k)=>k==="hex"?(c=>c):((p,children)=>({p,children:Array.isArray(children)?children:[]}))});
const plugin={defineWindow:()=>({})};
const load=Module._load;
Module._load=function(request){
    if(request==="@opencode/plugin")return plugin;
    if(request==="@opencode/ui")return ui;
    return load.apply(this,arguments);
};
const create=require("../plugin/window");
Module._load=load;

function host(opts={}){
    const svgs=[],pending=new Set(),focusHandlers=[],theme={dark:opts.dark!==false,handlers:[]},docs=new Map(),locks=new Map(),lockListeners=new Set();
    const server={key:"local"};
    let version=0,lockVersion=0,panel=null,fires=0;
    const store={Get:id=>docs.get(id)||[],Set:(id,v)=>{docs.set(id,v);version++;},Version:()=>version};
    const lockStore={Get:id=>locks.get(id)||false,Set(){},Version:()=>0,Changed:{Connect(){return {Connected:true,Disconnect(){}};}}};
    const services={
        Layout:{OpenPanel(){},PanelState:()=>"visible"},
        Images:{FromSvg:s=>{svgs.push(s);const id="svg:"+svgs.length;if(opts.async&&s.includes('id="dots"'))pending.add(id);return id;},
            State:id=>({status:opts.async&&typeof id==="string"?(pending.has(id)?"loading":"loaded"):"loaded"}),Release(){}},
        Servers:{Current:()=>server.key},
        Store:{SessionValue:(name)=>name==="canvasLocks"?lockStore:store},
    };
    if(!opts.noTheme)services.Theme={IsDark:()=>theme.dark,Changed:{Connect(f){theme.handlers.push(f);return {};}}};
    const ctx={GetService:n=>services[n],CreateSignal:()=>({Fire(){fires++;}}),
        CreateEditor:()=>({v:"",Text(){return this.v;},SetText(v){this.v=v;}}),
        AddMcpTool:()=>({}),AddCommand(){},AddPanel:v=>{panel=v;},FocusChanged:{Connect(f){focusHandlers.push(f);return {};}}};
    const api=create(ctx,{lock:false});
    const view={Handler:f=>f};
    const size={width:opts.width||720,height:opts.height||700,sessionId:"s",directory:"/a"};
    function render(){
        const tree=panel.render(view,size),keys={},texts=[];
        (function visit(t){if(!t||typeof t!=="object")return;
            if(typeof t.p==="string")texts.push(t.p);
            else if(t.p){if(t.p.key)keys[t.p.key]=t.p;if(typeof t.p.text==="string")texts.push(t.p.text);}
            (t.children||[]).forEach(visit);})(tree);
        keys.__tree=tree;keys.__texts=texts;return keys;
    }
    return {api,render,theme,svgs,pending,fires:()=>fires,store,key:"project:/a|s",
        complete(id){pending.delete(id);},blur(){focusHandlers.forEach(f=>f(false));},
        boards:()=>svgs.filter(s=>s.includes('viewBox')||s.includes('<svg'))};
}
const widthOf=s=>{const m=/<svg[^>]*width="(\d+)"/.exec(s);return m?Number(m[1]):null;};
const heightOf=s=>{const m=/<svg[^>]*height="(\d+)"/.exec(s);return m?Number(m[1]):null;};
function timers(){
    const list=[];
    globalThis.task={delay:(sec,f)=>{list.push({sec,f});return {};},defer:f=>{f();return {};}};
    return {list,off:()=>{delete globalThis.task;}};
}
const FAST_AREA=80000,FAST_MIN=.25,FAST_MAX=.65;
const fastScale=(w,h)=>Math.max(FAST_MIN,Math.min(FAST_MAX,Math.sqrt(FAST_AREA/Math.max(1,w*h))));

test("wheel pan shifts the settled bitmap with no SVG build and bakes one full frame after idle",()=>{
    const t=timers();
    try{
        const h=host(),first=h.render(),image=first.paper.image,built=h.svgs.length;
        t.list.length=0;                                   // ignore the one-shot glyph recheck timer
        first.paper.onScroll({dx:-12,dy:7});
        const moved=h.render();
        a.equal(h.svgs.length,built);                     // no decode per wheel event
        a.equal(moved.paper.image,undefined);
        a.equal(moved["canvas-preview"].image,image);
        a.equal(moved["canvas-preview"].w,720);a.equal(moved["canvas-preview"].h,700);
        a.deepEqual(moved["canvas-preview"].pin,{left:12,top:-7});
        a.equal(moved.paper.placeholder,"#00000000");
        a.equal(t.list.length,1);
        moved.paper.onScroll({dx:3,dy:0});
        const more=h.render();
        a.equal(t.list.length,1);                         // same timer extended
        a.deepEqual(more["canvas-preview"].pin,{left:9,top:-7});
        a.equal(h.svgs.length,built);
        t.list.shift().f();                               // newer input: wait again
        a.equal(t.list.length,1);
        t.list.shift().f();                               // quiet: one full frame
        const full=h.render();
        a.equal(h.svgs.length,built+1);
        a.equal(full.paper.image,"svg:"+h.svgs.length);
        a.equal(widthOf(h.svgs[h.svgs.length-1]),720);
        a.equal(full["canvas-preview"],undefined);
        full.paper.onScroll({dx:2,dy:0});
        a.deepEqual(h.render()["canvas-preview"].pin,{left:-2,top:0}); // from the new baked camera
    }finally{t.off();}
});
test("zoom buttons use bounded fast rasters during the burst and restore full detail on idle",()=>{
    const t=timers();
    try{
        const h=host(),scale=fastScale(720,700),k0=h.render(),built=h.svgs.length;
        t.list.length=0;                                   // ignore the one-shot glyph recheck timer
        k0["zoom-in"].onPress();
        const fast=h.render(),fastImg=h.svgs[h.svgs.length-1];
        a.equal(fast["zoom-reset"].text,"125%");
        a.equal(h.svgs.length,built+1);
        a.equal(widthOf(fastImg),Math.round(720*scale));
        a.equal(heightOf(fastImg),Math.round(700*scale));
        a.ok(fastImg.includes('viewBox="0 0 720 700"'));
        a.equal(fast["canvas-preview"],undefined);         // no resized bitmap node: no host crossfade
        a.equal(fast.paper.image,"svg:"+h.svgs.length);
        a.equal(t.list.length,1);
        fast["zoom-in"].onPress();
        a.equal(t.list.length,1);
        t.list.shift().f();                               // newer click: wait again
        a.equal(t.list.length,1);
        t.list.shift().f();                               // quiet: full frame
        const full=h.render(),fullImg=h.svgs[h.svgs.length-1];
        a.equal(full["zoom-reset"].text,"156%");
        a.equal(widthOf(fullImg),720);a.equal(heightOf(fullImg),700);
        a.ok(!fullImg.includes("viewBox="));
        a.equal(full.paper.image,"svg:"+h.svgs.length);
    }finally{t.off();}
});
test("a drawing drag paints fast transient rasters and commits a full frame on release",()=>{
    const t=timers();
    try{
        const h=host(),scale=fastScale(720,700);h.render();
        const built=h.svgs.length;
        let k=h.render();k.paper.onPointerDown({x:100,y:100,button:"left"});
        k=h.render();k.paper.onPointerMove({x:150,y:140,button:"left"});
        k=h.render();
        const fastImg=h.svgs[h.svgs.length-1];
        a.equal(widthOf(fastImg),Math.round(720*scale));
        a.ok(fastImg.includes('viewBox="0 0 720 700"'));
        a.ok(h.svgs.length>built);
        k.paper.onPointerUp({x:150,y:140,button:"left"});
        k=h.render();
        const fullImg=h.svgs[h.svgs.length-1];
        a.equal(widthOf(fullImg),720);a.ok(!fullImg.includes("viewBox="));
        a.equal(h.api.state().doc.length,1);
    }finally{t.off();}
});

test("a promoted frame keeps its own camera while the next one is already queued",()=>{
    const t=timers();
    try{
        const h=host({async:true});
        h.render();
        a.equal(h.pending.size,1);
        const id1=[...h.pending][0];h.complete(id1);
        let k=h.render();
        a.equal(k.paper.image,id1);
        t.list.length=0;
        k.paper.onScroll({dx:-10,dy:0});
        k=h.render();a.equal(k["canvas-preview"].pin.left,10);
        t.list.shift().f();                         // first pause: queue the full frame at x=10
        k=h.render();
        a.equal(h.pending.size,1);
        const id2=[...h.pending][0];a.notEqual(id2,id1);
        k.paper.onScroll({dx:-5,dy:0});             // keep panning while id2 decodes (live x=15)
        k=h.render();
        t.list.shift().f();                         // second pause: a newer full frame is queued
        k=h.render();
        a.equal([...h.pending][0],id2);             // still the same one in flight
        h.complete(id2);
        k=h.render();                               // id2 promotes and id3 starts in the same pick()
        a.equal(k["canvas-preview"].image,id2);      // the preview uses id2's own camera, not id1's
        a.equal(k["canvas-preview"].pin.left,5);     // x=15 live minus x=10 baked
        a.equal(k.paper.image,undefined);
        a.equal(h.pending.size,1);
        const id3=[...h.pending][0];h.complete(id3);
        k=h.render();
        a.equal(k.paper.image,id3);
        a.equal(k["canvas-preview"],undefined);
    }finally{t.off();}
});
test("a hand drag that catches a zoom burst cannot leave a reduced frame on screen",()=>{
    const t=timers();
    try{
        const h=host(),k0=h.render();t.list.length=0;
        k0["zoom-in"].onPress();
        let k=h.render();
        a.ok(widthOf(h.svgs[h.svgs.length-1])<720);
        a.equal(t.list.length,1);
        k["tool-hand"].onPress();k=h.render();
        k.paper.onPointerDown({x:100,y:100,button:"left"});k=h.render();
        t.list.shift().f();                         // the timer fires while Mano is still held
        k=h.render();
        a.equal(widthOf(h.svgs[h.svgs.length-1]),720);
        k.paper.onPointerMove({x:130,y:110,button:"left"});k=h.render();
        k.paper.onPointerUp({x:130,y:110,button:"left"});k=h.render();
        a.equal(widthOf(h.svgs[h.svgs.length-1]),720);
    }finally{t.off();}
});
test("losing focus during a paused middle-button pan bakes the frame instead of leaving a shifted preview",()=>{
    const t=timers();
    try{
        const h=host();let k=h.render();t.list.length=0;
        k.paper.onPointerDown({x:100,y:100,button:"middle"}); // temporary Mano
        k.paper.onPointerMove({x:130,y:110});
        k=h.render();
        a.equal(k["canvas-preview"].pin.left,30);a.equal(k["canvas-preview"].pin.top,10);
        h.blur();                                   // no pointerup arrives after the pause
        k=h.render();
        a.equal(k["canvas-preview"],undefined);
        a.equal(k.paper.image,"svg:"+h.svgs.length);
        a.equal(widthOf(h.svgs[h.svgs.length-1]),720);
    }finally{t.off();}
});
