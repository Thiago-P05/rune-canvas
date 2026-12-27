const {flatten,ops,memo}=require("./native");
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
require("../plugin/ink"); Module._load=load;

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
        AddMcpTool:()=>({}),AddMenuItem(){},AddCommand(){},AddPanel:v=>{panel=v;},FocusChanged:{Connect(f){focusHandlers.push(f);return {};}}};
    const api=create(ctx,{lock:false});
    const view={Memo:memo(),Handler:f=>f};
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
const layerOf=(keys,name)=>keys[Object.keys(keys).find(k=>new RegExp("^layer-"+name+"-\\d+$").test(k))];
test("native ink survives 40 pans and zoom without timers or raster requests",()=>{
    const h=host(),k=h.render(),s=h.api.state();
    k.paper.onPointerDown({button:"left",x:50,y:60});
    for(let i=1;i<=6;i++){
        h.render().paper.onPointerMove({x:50+i*10,y:80});
        a.ok(ops(h.render().__tree).some(o=>o.points?.[0][0]===50));
        a.equal(s.doc.length,0);
    }
    h.render().paper.onPointerUp({button:"left",x:110,y:80});
    a.equal(s.past.length,1);
    const before=layerOf(h.render(),"ink0");
    for(let i=0;i<40;i++)h.render().paper.onScroll({dx:1,dy:1});
    a.equal(layerOf(h.render(),"ink0").pin.left,before.pin.left-40);
    h.render().paper.onScroll({dx:0,dy:-10,x:100,y:120,alt:true});
    a.ok(s.zoom>1);a.equal(s.past.length,1);
    a.ok(!h.svgs.some(s=>s.includes('id="dots"')));
    h.render().paper.onPointerDown({button:"middle",x:80,y:50});
    h.render().paper.onPointerMove({x:150,y:50});h.blur();
    const x=s.x;h.render().paper.onPointerMove({x:180,y:50});a.equal(s.x,x);
});