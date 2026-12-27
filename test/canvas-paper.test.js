const {flatten,ops,memo}=require("./native");
// Native paper is a memoized grid independent of photo decoding.
const test=require("node:test"), a=require("node:assert/strict"), Module=require("node:module");
// A ui stub that keeps the tree and refuses a paper layer built without a handle (the host throws
// "ui.image: give it an image or a src"; the cached path must never build that node).
const ui=new Proxy({}, {get:(_,k)=>k==="hex"?(c=>c):((p,children)=>{
    if(k==="image"&&p&&p.key==="paper-layer"&&(p.image===null||p.image===undefined))throw new Error("paper-layer without an image");
    return {p,children:Array.isArray(children)?children:[]};
})});
const plugin={defineWindow:o=>o};
const load=Module._load;
Module._load=function(request){
    if(request==="@opencode/plugin")return plugin;
    if(request==="@opencode/ui")return ui;
    return load.apply(this,arguments);
};
const create=require("../plugin/window"), art=require("../plugin/art");
require("../plugin/ink"); Module._load=load;

const PHOTO={type:"image",id:"image-1",p:[[20,20]],w:120,h:90,source:"file",path:"img/a.png"};
function host(opts={}){
    const svgs=[], released=[], pending=new Set(), docs=new Map();
    let version=0, n=0, panel=null, dark=opts.dark!==false, serverKey=opts.server||"local";
    let idMode=!!opts.ids;
    let size={width:opts.width||720,height:opts.height||700,sessionId:"s",directory:opts.directory||"/a"};
    const themeHandlers=[];
    const store={Get:id=>docs.get(id)||[],Set:(id,v)=>{docs.set(id,v);version++;},Version:()=>version};
    const locks={Get:()=>false,Set(){},Version:()=>0,Changed:{Connect(){return {Connected:true,Disconnect(){}};}}};
    const services={
        Layout:{OpenPanel(){},PanelState:()=>"visible"},
        Images:{
            FromSvg(svg){
                svgs.push(svg);
                if(!idMode)return svg;
                const id="img"+(++n);
                if(opts.paperLoading&&svg.includes('id="dots"'))pending.add(id);
                return id;
            },
            State(id){return {status:pending.has(id)?"loading":"loaded"};},
            Release(id){released.push(id);pending.delete(id);}
        },
        Servers:{Current:()=>serverKey},
        Store:{SessionValue:name=>name==="canvasLocks"?locks:store},
        Theme:{IsDark:()=>dark,Changed:{Connect(f){themeHandlers.push(f);return {Disconnect(){}};}}}
    };
    const ctx={GetService:name=>services[name],CreateSignal:()=>({Fire(){}}),
        CreateEditor:()=>({Text(){return "";},SetText(){}}),
        AddMcpTool:()=>({}),AddMenuItem(){},AddCommand(){},AddPanel:v=>{panel=v;},
        FocusChanged:{Connect(){return {Disconnect(){}};}}};
    const api=create(ctx,{locked:()=>false,onToggleLock(){}});
    const view={Memo:memo(),Handler:f=>f};
    function render(){
        const tree=panel.render(view,size), keys={};
        (function visit(t){if(!t||typeof t!=="object")return;
            if(t.p&&t.p.key)keys[t.p.key]=t.p;
            (t.children||[]).forEach(visit);})(tree);
        keys.__tree=tree;return keys;
    }
    return {api,render,store,
        sel:()=>api.state(),
        paper:()=>svgs.filter(s=>s.includes('id="dots"')).length,
        ink:()=>svgs.filter(s=>s.includes('<g transform="translate(')).length,
        svgs,released:()=>released,
        setDark(v){dark=v;for(const f of [...themeHandlers])f();},
        setDirectory(d){size={...size,directory:d};},
        setServer(v){serverKey=v;},
        resize(w,h){size={...size,width:w,height:h};},
        close(){panel.onClose();},
        seed(key,doc){docs.set(key,doc);},
        releasePaper(){pending.clear();}
    };
}
const KEY="project:/a";
const pan=(h,steps=10)=>{
    h.render()["tool-hand"].onPress();
    let k=h.render();
    k.paper.onPointerDown({x:300,y:200,button:"left"});h.render();
    for(let i=1;i<=steps;i++)h.render().paper.onPointerMove({x:300+i*7.25,y:200-i*3.5});
    k=h.render();k.paper.onPointerUp({x:300+steps*7.25,y:200-steps*3.5,button:"left"});
    return h.render();
};

test("photo layer pans under ink without a raster or decoder",()=>{
    const h=host();h.seed(KEY,[PHOTO]);
    const k=h.render(),moved=pan(h,10);
    a.equal(h.paper(),0);a.equal(h.ink(),0);
    a.equal(k.__tree.p.fill,"#000000");
    a.notDeepEqual(moved["paper-layer"].pin,k["paper-layer"].pin);
    a.ok(moved["paper-layer"].w>moved.paper.w);
    a.ok(moved["paper-layer"].h>moved.paper.h);
    a.equal(moved.paper.image,undefined);
    h.setDark(false);a.equal(h.render().__tree.p.fill,"#ffffff");
    h.resize(930,660);a.ok(h.render()["paper-layer"].w>930);
    h.setDirectory("/b");h.render();a.equal(h.sel().doc.length,0);
    h.setServer("other");h.close();a.ok(h.render()["paper-layer"]);
    a.equal(h.paper(),0);
});
test("paper is visible before a photo decodes, and with no photos",()=>{
    for(const doc of [[],[PHOTO]]){
        const h=host({async:true});h.seed(KEY,doc);
        const k=h.render();
        a.ok(ops(k.__tree).some(o=>o.color==="#303030"));
        a.equal(k.paper.placeholder,"#00000000");a.equal(h.paper(),0);
    }
});
test("paperSvg is exactly the paper band svg() emits at camera 0,0",()=>{
    const s={doc:[],sel:-1,selSet:null,drag:null,x:0,y:0};
    for(const dark of [true,false])for(const zoom of [.8,1,1.25,1.56]){
        s.zoom=zoom;
        a.equal(art.paperSvg(300,200,{zoom,dark}),art.svg(s,300,200,{dark,layer:"paper"}),"dark="+dark+" zoom="+zoom);
    }
});
