// Dedicated Canvas paper-layer contract: one cached raster per board/size/zoom/theme, cropped by
// the camera phase while panning, no image node while the handle is not ready, and the untouced
// vector/ink composition. The cached raster must equal the paper band svg() used to emit.
const test=require("node:test"), a=require("node:assert/strict"), Module=require("node:module");
// A ui stub that keeps the tree and refuses a paper layer built without a handle (the host throws
// "ui.image: give it an image or a src"; the cached path must never build that node).
const ui=new Proxy({}, {get:(_,k)=>k==="hex"?(c=>c):((p,children)=>{
    if(p&&p.key==="paper-layer"&&(p.image===null||p.image===undefined))throw new Error("paper-layer without an image");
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
Module._load=load;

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
        AddMcpTool:()=>({}),AddCommand(){},AddPanel:v=>{panel=v;},
        FocusChanged:{Connect(){return {Disconnect(){}};}}};
    const api=create(ctx,{locked:()=>false,onToggleLock(){}});
    const view={Handler:f=>f};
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

test("a photo board rasterizes the paper once and never during a pan",()=>{
    const h=host();h.seed(KEY,[PHOTO]);
    let k=h.render();
    a.equal(h.paper(),1,"one paper raster for the first layered frame");
    a.ok(k["paper-layer"],"the paper layer is present");
    const ink0=h.ink();
    k=pan(h,10);
    a.equal(h.paper(),1,"a pan crops the cached paper: no new raster");
    a.ok(h.ink()>=ink0+10,"ink still rasterizes per camera revision");
    a.ok(k.paper.image.includes('<g transform="translate('),"the ink surface keeps painting the board");
    a.ok(!k.paper.image.includes('id="dots"'),"the ink layer carries no paper background");
});

test("the cached paper covers the viewport and follows the camera phase",()=>{
    const h=host();h.seed(KEY,[PHOTO]);h.render();
    const s=h.sel(), step=art.paperStep(s.zoom);
    s.x=13.7;s.y=-7.2;
    let k=h.render(),p=k["paper-layer"];
    a.equal(p.w,Math.ceil(720+step));
    a.equal(p.h,Math.ceil(700+step));
    a.ok(Math.abs(p.pin.left-(13.7-step))<1e-9);
    const py=((-7.2%step)+step)%step;
    a.ok(Math.abs(p.pin.top-(py-step))<1e-9);
    a.ok(p.pin.left<=0&&p.pin.left>-step,"the raster starts at most one period to the left");
    a.ok(p.pin.top<=0&&p.pin.top>-step);
    s.x=-step/2;s.y=step*3.3;
    k=h.render();p=k["paper-layer"];
    a.ok(Math.abs(p.pin.left-(-step/2))<1e-9);
    a.ok(Math.abs(p.pin.top-(step*.3-step))<1e-9);
    a.equal(h.paper(),1,"moving the camera does not rasterize again");
});

test("zoom, theme, size, board, server and reopen each rasterize once more",()=>{
    const h=host();h.seed(KEY,[PHOTO]);
    h.render();const b=h.paper();
    h.render()["zoom-in"].onPress();h.render();a.equal(h.paper(),b+1,"zoom in");
    h.render()["zoom-out"].onPress();h.render();a.equal(h.paper(),b+2,"back to 100%");
    h.render()["zoom-out"].onPress();h.render();a.equal(h.paper(),b+3,"zoom below 100%");
    h.setDark(false);h.render();a.equal(h.paper(),b+4,"theme");
    h.setDark(true);h.render();a.equal(h.paper(),b+5,"theme back");
    h.resize(600,700);h.render();a.equal(h.paper(),b+6,"size");
    h.setDirectory("/b");h.seed("project:/b",[PHOTO]);h.render();a.equal(h.paper(),b+7,"another board");
    h.setServer("other");h.render();a.equal(h.paper(),b+8,"another server");
    h.close();
    a.ok(h.released().some(s=>s.includes('id="dots"')),"closing releases the paper handle");
    h.render();a.equal(h.paper(),b+9,"reopen after close");
});

test("no image node is built while the paper handle is not ready, and the box stays solid paper",()=>{
    const h=host({ids:true,paperLoading:true});h.seed(KEY,[PHOTO]);
    let k=h.render();
    a.ok(!k["paper-layer"],"no paper node without a handle");
    a.equal(k.__tree.p.fill,"#100c10","the solid dark paper fills the panel meanwhile");
    a.equal(k.paper.placeholder,"#00000000","the ink layer stays transparent over it");
    a.equal(h.paper(),1);
    h.releasePaper();
    k=h.render();
    a.ok(k["paper-layer"],"the handle promotes into the layer");
    a.equal(h.paper(),1,"promoting reuses the same raster, it does not request another");
});

test("a board without photos keeps its single full layer and never builds a paper node",()=>{
    const h=host();
    const k=h.render();
    a.ok(!k["paper-layer"]);
    a.ok(k.paper.image.includes('width="720" height="700"'),"the surface is the unchanged full layer");
    a.ok(k.paper.image.includes('id="dots"'),"paper and grid stay inside that single layer");
    a.equal(h.paper(),1);
});

test("the paper layer sits under the photos and under the ink surface",()=>{
    const h=host();h.seed(KEY,[PHOTO]);
    const k=h.render();
    const keys=k.__tree.children.filter(c=>c.p&&c.p.key).map(c=>c.p.key);
    const paper=keys.indexOf("paper-layer"), photo=keys.findIndex(x=>/^photo-(card-)?image-1$/.test(x)), ink=keys.indexOf("paper");
    a.ok(paper>=0&&photo>paper&&ink>photo,"order is paper -> photo -> ink");
});

test("paperSvg is exactly the paper band svg() emits at camera 0,0",()=>{
    const s={doc:[],sel:-1,selSet:null,drag:null,x:0,y:0};
    for(const dark of [true,false])for(const zoom of [.8,1,1.25,1.56]){
        s.zoom=zoom;
        a.equal(art.paperSvg(300,200,{zoom,dark}),art.svg(s,300,200,{dark,layer:"paper"}),"dark="+dark+" zoom="+zoom);
    }
});
