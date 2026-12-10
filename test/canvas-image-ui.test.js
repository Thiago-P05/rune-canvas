// Canvas UI for images: the Imagen button, the native picker, Ctrl+V on the surface, the layered
// composition (paper, photos, transparent ink), Store policy, reconciliation, release, rehydration,
// lock and board isolation. The window is rendered with a ui stub that keeps the tree; every host
// service is a scripted fake, so what is verified here is the plugin's behavior, NOT the host's:
// the real picker, the real decode and the real pixels are covered by test/images-host.py.
const test=require("node:test"), a=require("node:assert/strict"), Module=require("node:module"), fs=require("node:fs"), path=require("node:path");
// The host's task library. A short delay runs on the next tick (the decode poll, the editor's
// blur grace); a long one is queued and never fires on its own, so a status note stays readable
// for the assertion instead of needing a real six-second wait.
const longTimers=[];
global.task={defer:f=>{f();return {};},delay:(sec,f)=>{if(sec>=1){longTimers.push(f);return {};}setImmediate(f);return {};}};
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
const m=require("../plugin/model");

const PNG=()=>new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,1,2,3,4,5,6,7,8]);
const settle=async()=>{for(let i=0;i<8;i++)await new Promise(r=>setImmediate(r));};
const settleMany=async(n)=>{for(let i=0;i<n;i++)await new Promise(r=>setImmediate(r));};
function signal(){const fns=[];return {Connect(f){fns.push(f);return {Disconnect(){}};},fire(...x){for(const f of [...fns])f(...x);}};}
function editor(){return {v:"",focused:false,Changed:signal(),Submitted:signal(),FocusChanged:signal(),KeyPressed:signal(),
    Text(){return this.v;},SetText(t){this.v=t;},Focus(){this.focused=true;},Blur(){this.focused=false;},Focused(){return this.focused;},
    SelectAll(){},Undo(){},Redo(){}};}

// opts: noPick, noReadBytes, noClipboard, noWorkspace, files (Map path->bytes|null), picker (async fn -> paths|null),
//       clip (async fn), decode ("loaded"|"loading"|"never"), width, height, sessionId, directory
function host(opts={}){
    const svgs=[], docs=new Map(), locks=new Map(), listeners=new Set(), released=[], calls={pick:0,read:0,clip:0,stat:0};
    const server={key:"local"};
    let version=0, lockVersion=0, panel=null, visible="visible", seq=0;
    const store={Get:id=>docs.get(id)||[],Set:(id,v)=>{docs.set(id,v);version++;},Version:()=>version};
    const lockStore={Get:id=>locks.get(id)||false,Set:(id,v)=>{if(locks.get(id)===v)return;locks.set(id,v);for(const f of [...listeners])f(id,v);},Version:()=>0,
        Changed:{Connect(f){listeners.add(f);return {Disconnect(){listeners.delete(f);}};}}};
    const states=new Map(), decodeCalls={polls:0};
    const files=opts.files||new Map([["/a/img/foto.png",PNG()]]);
    const Images={FromSvg:s=>{svgs.push(s);return s;},Release:id=>{released.push(id);},
        FromEncoded:b=>{const id="enc-"+(++seq);states.set(id,opts.decode==="loading"||opts.decode==="never"?{status:"loading"}:{status:"loaded",width:opts.width||160,height:opts.height||120});return id;},
        State:id=>{
            if(typeof id==="string"&&id.startsWith("enc-")||typeof id==="string"&&id.startsWith("clip-")){
                if(opts.decode==="loading"&&++decodeCalls.polls>=3)states.set(id,{status:"loaded",width:160,height:120});
                return states.get(id)||{status:"failed"};
            }
            return {status:"loaded"};
        }};
    const Workspace={
        PickFileAsync:async o=>{calls.pick++;calls.pickOpts=o;return opts.picker?opts.picker(o):["/a/img/foto.png"];},
        Relative:(p,d)=>typeof p==="string"&&p.startsWith(d+"/")?p.slice(d.length+1):null,
        StatAsync:async p=>{calls.stat++;return files.has(p)&&files.get(p)?{exists:true,isDir:false,size:files.get(p).length,modified:1}:{exists:false,isDir:false,size:0,modified:0};},
        // opts.gate(path) may return a promise: a read can then be held open while the test
        // changes the board, which is how the "same id, another path" race is reproduced.
        ReadBytesAsync:async p=>{calls.read++;const g=opts.gate&&opts.gate(p);if(g)await g;return files.has(p)?files.get(p):null;}};
    if(opts.noReadBytes)delete Workspace.ReadBytesAsync;
    if(opts.noPick)delete Workspace.PickFileAsync;
    const System={ClipboardImageAsync:async()=>{calls.clip++;if(opts.clip)return opts.clip();const id="clip-"+(++seq);states.set(id,{status:"loaded",width:64,height:48});return {image:id,width:64,height:48};}};
    const services={Layout:{OpenPanel(){},PanelState:()=>visible},Images,Servers:{Current:()=>server.key},
        Store:{SessionValue:n=>n==="canvasLocks"?lockStore:store},Theme:{IsDark:()=>opts.dark!==false,Changed:{Connect(){return {};}}}};
    if(!opts.noWorkspace)services.Workspace=Workspace;
    if(!opts.noClipboard)services.System=System;
    const editors=[];
    const ctx={GetService:n=>services[n],CreateSignal:()=>({Fire(){}}),CreateEditor:()=>{const e=editor();editors.push(e);return e;},
        AddMcpTool:()=>({}),AddCommand(){},AddPanel:v=>{panel=v;},FocusChanged:{Connect(){return {};}}};
    const api=create(ctx,{locked:()=>!!locks.get("ui"),onToggleLock(){locks.set("ui",!locks.get("ui"));}});
    const view={Handler:f=>f};
    let size={width:opts.width||720,height:opts.height||700,sessionId:opts.sessionId||"s",directory:opts.directory||"/a"};
    function render(){
        const tree=panel.render(view,size),keys={},texts=[],order=[];
        (function visit(t){if(!t||typeof t!=="object")return;
            if(typeof t.p==="string")texts.push(t.p);
            else if(t.p){if(t.p.key){keys[t.p.key]=t.p;order.push(t.p.key);}if(typeof t.p.text==="string")texts.push(t.p.text);}
            (t.children||[]).forEach(visit);})(tree);
        keys.__tree=tree;keys.__texts=texts;keys.__order=order;return keys;
    }
    return {api,render,svgs,docs,store,locks,released,calls,states,editors,services,server,
        drawingsVersion:()=>version,setSize(v){size={...size,...v};},setVisible(v){visible=v;},
        st:()=>{if(!api.state())render();return api.state();},
        lock(on){locks.set("ui",on);},
        closePanel(){panel.onClose();}};
}
const press=(h,key)=>h.render()[key].onPress();
async function importFile(h){h.render();press(h,"image");await settle();return h.render();}
const piece=(h,i=0)=>h.st().doc[i];
const stored=(h)=>h.docs.get("project:/a")||[];
const down=(h,x,y)=>{h.render().paper.onPointerDown({x,y,button:"left"});h.render();};
const move=(h,x,y)=>{h.render().paper.onPointerMove({x,y});h.render();};
const up=(h,x,y)=>{h.render().paper.onPointerUp({x,y,button:"left"});h.render();};

// ------------------------------------------------------------------ the button --
test("the Imagen button is a visible 24+ pt target in the tools bar, at 350 and 720, in both schemes",()=>{
    for(const dark of [true,false])for(const width of [350,720]){
        const h=host({width,dark}),k=h.render();
        a.ok(k.image,width+" Imagen visible");a.equal(k.image.role,"button");a.equal(k.image.focusable,true);
        a.ok(k.image.w>=24&&k.image.h>=24,width+" target "+k.image.w+"x"+k.image.h);
        a.match(k.image.label,/Imagen: elegir un archivo del proyecto/);
        const bar=k.__tree.children.find(c=>c.p&&c.p.key==="bar");
        const tools=bar.children.find(c=>c.p&&c.p.key==="bar-tools").children.map(c=>c.p.key);
        const i=tools.indexOf("image"),p=tools.indexOf("paste"),l=tools.indexOf("lock");
        a.ok(i>0&&p===i+1&&l===p+1,"Imagen and Pegar sit right before the lock, after Texto/Nota: "+tools.join(","));
        a.ok(tools.includes("tool-text")&&tools.includes("tool-sticky")&&tools.includes("tool-lasso")&&tools.includes("tool-marker"));
        a.ok(!k["note-text"]&&!Object.keys(k).some(x=>/path|ruta/i.test(x)),"no path field");
        if(width>=682)a.equal(k.bar.align,"end","one row when it fits (720 pt)");
    }
});
test("the bar makes room for Pegar: the folded shapes at 24 pt, one row from 544, stacked below",()=>{
    const row=w=>host({width:w}).render().bar.align==="end";
    a.ok(row(720)&&row(544));a.ok(!row(543));
    a.equal(host({width:720}).render()["tool-rect"]!==undefined,true,"720 pt keeps every shape in the row");
    a.equal(host({width:711}).render()["tool-rect"],undefined,"below 712 the four rare shapes fold first");
    a.equal(host({width:712}).render()["tool-rect"]!==undefined,true);
    a.equal(host({width:350}).render().image.h,24,"stacked 350 pt keeps every target at the 24 pt floor");
    a.equal(host({width:350}).render().paste.h,24);
});
test("without the host's picker there is no button (never an inert one); a 1.14 host with no ReadBytesAsync says so honestly",async()=>{
    a.equal(host({noWorkspace:true}).render().image,undefined);
    a.equal(host({noPick:true}).render().image,undefined);
    const h=host({noReadBytes:true});h.render();press(h,"image");await settle();
    a.equal(h.calls.pick,0,"the picker is not even opened when the file cannot be read");
    a.match(h.api.imageNote(),/necesita un Rune más nuevo \(contrato 1\.15\)/);
    a.match(h.api.imageNote(),/Pegar una captura sí funciona/);
    a.equal(h.st().doc.length,0);a.equal(h.drawingsVersion(),0);
});

// ------------------------------------------------------- Pegar (clipboard button) --
test("Pegar is a visible 24+ pt target at 350 and 720, in both schemes, right after Imagen",()=>{
    for(const dark of [true,false])for(const width of [350,720]){
        const h=host({width,dark}),k=h.render();
        a.ok(k.paste,width+" Pegar visible");a.equal(k.paste.role,"button");a.equal(k.paste.focusable,true);
        a.ok(k.paste.w>=24&&k.paste.h>=24,width+" target "+k.paste.w+"x"+k.paste.h);
        a.equal(k.paste.label,"Pegar imagen del portapapeles");
        a.equal(k.paste.help,"Pegar imagen del portapapeles");
        const bar=k.__tree.children.find(c=>c.p&&c.p.key==="bar");
        const tools=bar.children.find(c=>c.p&&c.p.key==="bar-tools").children.map(c=>c.p.key);
        const i=tools.indexOf("image"),p=tools.indexOf("paste"),l=tools.indexOf("lock");
        a.ok(i>0&&p===i+1&&l===p+1,"Imagen, Pegar and the lock stay together: "+tools.join(","));
        a.ok(!k["note-text"]&&!Object.keys(k).some(x=>/path|ruta/i.test(x)),"no path field");
    }
});
test("without System.ClipboardImageAsync there is no Pegar button; Ctrl+V still says the truth",async()=>{
    const h=host({noClipboard:true}),k=h.render();
    a.equal(k.paste,undefined,"no inert button");
    a.ok(k.image,"the file picker keeps its own button");
    h.api.keyDown({key:"v",ctrl:true});await settle();
    a.equal(h.calls.clip,0);a.equal(h.st().doc.length,0);
    a.match(h.api.imageNote(),/no puede leer imágenes del portapapeles/);
});
test("the Pegar button pastes one clipboard image with no keyboard focus, and the flow refuses a second click",async()=>{
    const h=host();const k=h.render();
    k.paste.onPress();                                   // the paper never had focus
    a.equal(h.api.imageNote(),null,"the first click is already in flight");
    k.paste.onPress();                                   // a second click hits the existing guard
    a.equal(h.api.imageNote(),"Ya hay una imagen en curso.");
    await settle();
    a.equal(h.calls.clip,1,"one host clipboard read for the pair");
    const o=piece(h);
    a.equal(o.source,"clipboard");a.equal(o.path,null);
    a.deepEqual([o.w,o.h],[64,48]);
    a.equal(h.st().doc.length,1);a.equal(h.st().sel,0);
    a.equal(h.st().past.length,1,"one undo step, like any create");
    a.deepEqual(stored(h),[],"a capture is never written to the Store");
    a.equal(h.api.imageNote(),"Captura temporal: se pierde al recargar");
    a.equal(h.render()["photo-image-1"].image,"clip-1");
    a.ok(h.editors.every(e=>e.v===""),"nothing is typed into a field");
    a.equal(h.services.Chat,undefined,"the chat is not a service this button talks to");
});
test("a lock disables Pegar and a stale click reads no clipboard",async()=>{
    const h=host();h.render();
    const stale=h.render().paste.onPress;
    h.lock(true);
    const k=h.render();
    a.equal(k.paste.disabled,true);a.equal(k.paste.onPress,undefined);
    stale();await settle();
    a.equal(h.calls.clip,0,"a locked board never reads the clipboard");
    a.equal(h.st().doc.length,0);a.equal(h.drawingsVersion(),0);
    a.equal(h.api.imageNote(),null,"a refused click says nothing: the board already shows read-only");
    h.lock(false);
    const again=h.render();
    a.equal(again.paste.disabled,false);
    a.equal(typeof again.paste.onPress,"function","and it takes presses again");
});

// ------------------------------------------------------------- native picker import --
test("Imagen opens the native picker for rasters only, and a chosen project file is placed, selected and persisted by reference",async()=>{
    const h=host();h.render();
    const k=await importFile(h);
    a.equal(h.calls.pick,1);a.equal(h.calls.pickOpts.multiple,false);a.deepEqual(h.calls.pickOpts.extensions,["png","jpg","jpeg","gif","webp"]);
    const o=piece(h);
    a.equal(h.st().doc.length,1);a.equal(o.type,"image");a.equal(o.source,"file");a.equal(o.path,"img/foto.png");
    a.deepEqual([o.w,o.h],[160,120]);
    // centered on the visible area (720 x 700 panel)
    a.deepEqual(o.p,[[280,290]]);
    a.equal(h.st().sel,0);a.equal(h.st().tool,"select");a.equal(h.st().past.length,1);
    a.equal(h.api.images().length,1);a.equal(h.api.images()[0].status,"ready");
    // the Store holds the reference only
    const s0=stored(h);a.equal(s0.length,1);a.deepEqual(Object.keys(s0[0]).sort(),["h","id","p","path","source","type","w"]);
    a.ok(!/enc-|asset-|token/.test(JSON.stringify([...h.docs.values()])),"no handle or token in the Store");
    // a photo node exists, with the real handle, at the right place and size
    a.ok(k["photo-image-1"],"photo node");a.equal(k["photo-image-1"].image,"enc-1");
    a.deepEqual([k["photo-image-1"].pin.left,k["photo-image-1"].pin.top,k["photo-image-1"].w,k["photo-image-1"].h],[280,290,160,120]);
    a.match(k.__texts.join("|"),/Imagen · Supr para borrar/);
    a.ok(!k["pick-ink-0"]&&!k["pick-fill-0"]&&!k["pick-width-0"],"no stroke/fill/brush control for a photo");
});
test("the picture is three layers: paper under, photo, then a transparent vector surface that owns the input",async()=>{
    const h=host();const k=await importFile(h);
    const order=k.__order, ip=order.indexOf("paper-layer"), ph=order.indexOf("photo-image-1"), su=order.indexOf("paper");
    a.ok(ip>=0&&ph>ip&&su>ph,"paper-layer < photo < surface: "+order.slice(0,6).join(","));
    a.equal(k.paper.placeholder,"#00000000","the ink surface is transparent");
    a.equal(k["photo-image-1"].onPress,undefined);a.equal(k["photo-image-1"].focusable,undefined,"a photo takes no input");
    const board=h.svgs.filter(s=>s.includes('width="720"')).pop();
    const paperSvg=h.svgs.filter(s=>s.includes('id="dots"')&&s.includes('fill="#100c10"')).pop();
    a.ok(paperSvg,"a paper layer was rasterized");
    a.ok(!board.includes('fill="#100c10"')||board===paperSvg,"the ink layer has no paper of its own");
    // no photos: the single, unchanged layer
    const g=host();const e=g.render();a.equal(e["paper-layer"],undefined);a.ok(e.paper.placeholder!=="#00000000");
});
test("pan, zoom and cropping are respected: the same world->screen the vector layer uses, nothing tiled",async()=>{
    const h=host();await importFile(h);
    const s=h.st();s.x=50;s.y=-20;s.zoom=2;
    let k=h.render();
    a.deepEqual([k["photo-image-1"].pin.left,k["photo-image-1"].pin.top,k["photo-image-1"].w,k["photo-image-1"].h],[280*2+50,290*2-20,320,240]);
    s.x=-5000;k=h.render();a.equal(k["photo-image-1"],undefined,"a photo wholly outside the panel creates no node");
    s.x=-700;k=h.render();
    a.ok(k["photo-image-1"].pin.left<0&&k["photo-image-1"].pin.left+k["photo-image-1"].w>0,"a partly visible photo keeps its real box (the panel clips it)");
    a.equal(h.api.images().length,1,"panning never creates or releases a handle");
});
test("cancel, outside the project, wrong format and read failures add nothing and say the right thing",async()=>{
    let h=host({picker:async()=>null});await importFile(h);
    a.equal(h.st().doc.length,0);a.equal(h.st().past.length,0);a.equal(h.drawingsVersion(),0);a.equal(h.api.imageNote(),null,"a cancel is silent");a.equal(h.calls.read,0);
    h=host({picker:async()=>["/elsewhere/foto.png"]});await importFile(h);
    a.equal(h.api.imageNote(),"La imagen debe estar dentro del proyecto.");a.equal(h.calls.read,0,"nothing outside the project is read");a.equal(h.drawingsVersion(),0);
    h=host({picker:async()=>["/a/img/nota.txt"],files:new Map([["/a/img/nota.txt",new Uint8Array([104,105])]])});await importFile(h);
    a.match(h.api.imageNote(),/Formato no compatible/);a.equal(h.st().doc.length,0);
    h=host({files:new Map([["/a/img/foto.png",null]])});await importFile(h);
    a.match(h.api.imageNote(),/No se pudo leer el archivo del proyecto/);a.equal(h.st().doc.length,0);a.equal(h.drawingsVersion(),0);
    h=host({picker:async()=>{throw new Error("boom");}});await importFile(h);
    a.ok(h.api.imageNote(),"a host error is reported");a.equal(h.st().doc.length,0);
    a.ok(h.api.imageNote().length<120&&!/\//.test(h.api.imageNote()),"messages are short and carry no path");
});
test("a decode still loading has no size: nothing is placed until it is ready, and a decode that never finishes is released",async()=>{
    let h=host({decode:"loading"});h.render();press(h,"image");
    await settle();
    a.equal(h.st().doc.length,1,"placed once the decode reported its size");a.deepEqual([piece(h).w,piece(h).h],[160,120]);
    h=host({decode:"never"});h.render();press(h,"image");await settleMany(400);
    a.equal(h.st().doc.length,0);a.equal(h.released.filter(x=>String(x).startsWith("enc-")).length,1,"the handle is released");
    a.match(h.api.imageNote(),/tardó demasiado/);a.equal(h.api.images().length,0);a.equal(h.drawingsVersion(),0);
});

// ---------------------------------------------------------- edit, history, release --
test("move, Undo, Redo and delete treat a photo like any piece; handles are released only when history cannot reach them",async()=>{
    const h=host();await importFile(h);
    const s=h.st(), p0=piece(h).p[0].slice();
    // Cursor drag: the preview follows the pointer and the document is written once on release.
    down(h,300,300);move(h,340,330);up(h,340,330);
    const p1=piece(h).p[0].slice();
    a.deepEqual([p1[0]-p0[0],p1[1]-p0[1]],[40,30],"the photo moved with the pointer");
    a.equal(h.st().past.length,2,"one image, then one move: one undo step each");
    a.deepEqual(stored(h)[0].p,[[320,320]],"the move is what the Store holds");
    a.equal(h.released.filter(x=>String(x).startsWith("enc-")).length,0,"still reachable through Undo");
    // Undo and Redo through the bar buttons.
    press(h,"undo");
    a.deepEqual(piece(h).p[0],p0,"Undo puts the photo back");
    press(h,"redo");
    a.deepEqual(piece(h).p[0],p1);
    // Cursor press selects it again (history cleared the selection), then Supr deletes it.
    down(h,340,330);up(h,340,330);
    a.equal(h.st().sel,0);
    press(h,"delete");
    a.equal(h.st().doc.length,0,"the photo is gone from the board");
    a.deepEqual(stored(h),[],"and from the Store");
    a.equal(h.released.filter(x=>String(x).startsWith("enc-")).length,0,"Undo can still bring it back: the handle lives");
    press(h,"undo");
    a.equal(h.st().doc.length,1,"Undo restores the photo");
    a.equal(stored(h)[0].path,"img/foto.png","and its reference comes back with it");
    const k=h.render();
    a.equal(k["photo-image-1"].image,"enc-1","the same handle is drawn again, not a new import");
    // Delete again, then commit enough drawings for the history trim to drop the last copy:
    // only then does the controller give the handle back.
    down(h,340,330);up(h,340,330);
    press(h,"delete");
    a.equal(h.released.filter(x=>String(x)==="enc-1").length,0);
    press(h,"tool-rect");
    const paper=h.render().paper;      // one surface, the same handlers the host would call
    for(let i=0;i<41;i++){
        const x=40+(i%10)*12, y=60+Math.floor(i/10)*30;
        paper.onPointerDown({x,y,button:"left"});
        paper.onPointerMove({x:x+8,y:y+8});
        paper.onPointerUp({x:x+8,y:y+8,button:"left"});
    }
    a.equal(h.released.filter(x=>String(x)==="enc-1").length,1,"the trimmed history released it exactly once");
    a.equal(h.api.images().length,0,"the channel holds nothing for this board");
    h.closePanel();
    a.equal(h.released.filter(x=>String(x)==="enc-1").length,1,"closing releases nothing twice");
});

// ------------------------------------------------------------------- Ctrl+V --
function walk(tree){
    const out=[];
    (function visit(t){
        if(!t||typeof t!=="object")return;
        if(t.p&&typeof t.p==="object")out.push(t.p);
        (t.children||[]).forEach(visit);
    })(tree);
    return out;
}
test("Ctrl+V is the focused surface's own handler: a plain V stays the Cursor and there is no other listener",()=>{
    const h=host(),k=h.render();
    const keyed=walk(k.__tree).filter(n=>typeof n.onKeyDown==="function");
    a.deepEqual(keyed.map(n=>n.key),["paper"],"the surface is the only key handler in the tree");
    a.equal(keyed[0].focusable,true,"and it is the focusable node");
    h.api.keyDown({key:"v"});
    a.equal(h.calls.clip,0,"a plain V is the Cursor shortcut, not a paste");
    a.equal(h.st().tool,"select");
    h.api.keyDown({key:"v",ctrl:true,shift:true});
    a.equal(h.calls.clip,0,"Ctrl+Shift+V is not ours");
    h.api.keyDown({key:"z",ctrl:true});
    a.equal(h.calls.clip,0);
    // No global key binding and no browser clipboard: the only clipboard path is the injected
    // host service, so this test never reads the real clipboard.
    const src=fs.readFileSync(path.join(__dirname,"../plugin/window.js"),"utf8");
    a.ok(!/AddKeybind|navigator\.clipboard|globalThis|document\./.test(src),"no global key binding or browser clipboard");
    a.match(src,/ClipboardImageAsync/,"the injected host call is the only reader");
});
test("Ctrl/Cmd+V with the canvas focused pastes one image, keeps it in memory only and says it is temporary",async()=>{
    const h=host();h.render();
    h.api.keyDown({key:"v",ctrl:true});
    await settle();
    const o=piece(h);
    a.equal(h.calls.clip,1);
    a.equal(o.source,"clipboard");a.equal(o.path,null);a.deepEqual([o.w,o.h],[64,48]);
    a.equal(h.st().sel,0);a.equal(h.st().past.length,1,"one undo step, like any create");
    a.deepEqual(h.docs.get("project:/a"),[],"a capture is never written to the Store");
    a.equal(h.api.imageNote(),"Captura temporal: se pierde al recargar");
    a.equal(h.render()["photo-image-1"].image,"clip-1");
    h.api.keyDown({key:"v",ctrl:false,mod:true});
    await settle();
    a.equal(h.calls.clip,2,"Cmd+V with the canvas focused is the same chord");
    a.equal(h.st().doc.length,2);
});
test("while a text editor is open Ctrl+V belongs to the field, not to the canvas",async()=>{
    const h=host();h.render();
    press(h,"tool-text");down(h,300,200);
    a.equal(h.api.editing().kind,"text");
    h.api.keyDown({key:"v",ctrl:true});
    await settle();
    a.equal(h.calls.clip,0,"no clipboard read while the field owns the keyboard");
    a.equal(h.st().doc.length,0);
    h.api.keyDown({key:"Escape"});
    a.equal(h.api.editing(),null,"Escape closes the field");
    h.api.keyDown({key:"v",ctrl:true});
    await settle();
    a.equal(h.calls.clip,1,"and the paper listens again once the field is closed");
});

// --------------------------------------------------------------- Store policy --
test("every Store write is the m.image.forStore projection: a capture stays in memory only",async()=>{
    const h=host();await importFile(h);
    a.deepEqual(stored(h),m.image.forStore(h.st().doc),"the file piece is written as a projection");
    h.render();h.api.keyDown({key:"v",ctrl:true});await settle();
    const s=h.st();
    a.equal(s.doc.length,2);
    a.deepEqual(stored(h),m.image.forStore(s.doc),"the same projection again after the paste");
    a.equal(stored(h).length,1,"only the file reference reached the Store");
    a.equal(h.docs.get("project:/a")[0].path,"img/foto.png");
    // Removing the file piece leaves the capture on the board and nothing in the Store.
    h.render();m.selectOnly(s,0);h.render();
    press(h,"delete");
    a.equal(h.st().doc.length,1);a.equal(piece(h).source,"clipboard");
    a.deepEqual(stored(h),[]);
    a.equal(h.api.images().length,2,"both handles are still owned while the board can show them");
});

// ------------------------------------------------------------ reconciliation --
test("another window's write keeps the capture on the same board; another board or server never mixes",async()=>{
    const h=host();await importFile(h);
    h.render();h.api.keyDown({key:"v",ctrl:true});await settle();
    const clipId=piece(h,1).id, clipToken=m.image.token(h.st(),clipId);
    a.equal(piece(h,1).source,"clipboard");
    const rect={type:"rect",p:[[10,10],[60,50]],ink:"#e6a5cc",fill:"none",width:3,opacity:1};
    h.store.Set("project:/a",[...stored(h),rect]);
    h.render();
    const s=h.st();
    a.equal(s.doc.length,3,"the other window's rect and our capture both stay");
    a.ok(s.doc.some(o=>o.type==="rect"));
    a.equal(m.image.token(s,clipId),clipToken,"the capture keeps its own handle");
    a.equal(h.released.filter(x=>String(x).startsWith("clip-")).length,0);
    a.equal(h.docs.get("project:/a").filter(o=>o.type==="image").length,1,"the Store still holds only the file");
    // Another board: a fresh state from its own key, and the old capture is let go.
    h.setSize({directory:"/b"});h.render();
    a.equal(h.st().doc.length,0,"a different board starts empty");
    a.equal(h.released.filter(x=>String(x).startsWith("clip-")).length,1,"the other board's capture is released");
    a.equal(h.api.images().length,0);
    // Another server on the same board: the stored document is adopted alone, never mixed.
    const g=host();await importFile(g);g.render();g.api.keyDown({key:"v",ctrl:true});await settle();
    a.equal(g.st().doc.length,2);
    g.server.key="remote";g.render();
    a.equal(g.st().doc.filter(o=>o.source==="clipboard").length,0,"a server switch never carries the capture");
    a.equal(g.released.filter(x=>String(x).startsWith("clip-")).length,1);
});

// -------------------------------------------------------------- lock / guards --
test("a lock refuses the button before the picker, and a lock that lands during the picker adds and writes nothing",async()=>{
    let h=host();h.render();
    const onImage=h.render().image.onPress;   // the click the person already had under the pointer
    h.lock(true);
    onImage();
    await settle();
    a.equal(h.calls.pick,0,"a locked board never opens the picker");
    a.equal(h.st().doc.length,0);a.equal(h.drawingsVersion(),0);
    a.equal(h.api.imageNote(),null,"a refused click says nothing: the board already shows read-only");
    a.equal(h.render().image.onPress,undefined,"and the rendered button takes no presses at all");
    const opts={};
    h=host(opts);
    opts.picker=async()=>{h.lock(true);return ["/a/img/foto.png"];};
    h.render();press(h,"image");await settle();
    a.equal(h.calls.pick,1);
    a.equal(h.st().doc.length,0,"a lock that arrives mid-import stops the placement");
    a.equal(h.drawingsVersion(),0);a.equal(h.api.images().length,0,"and nothing is left holding a handle");
    a.match(h.api.imageNote(),/bloqueado/);
});

// ------------------------------------------------------------- reload by path --
test("reopening a board reads its stored references by the validated project path, with no picker",async()=>{
    const h=host();
    h.store.Set("project:/a",[{type:"image",id:"image-3",p:[[100,120]],w:160,h:120,source:"file",path:"img/foto.png"}]);
    h.render();await settle();
    const k=h.render();
    a.equal(h.calls.pick,0,"a reload never opens the picker");
    a.equal(h.calls.read,1);
    a.equal(m.image.token(h.st(),"image-3")!==null,true,"the piece is bound to the new handle");
    a.ok(k["photo-image-3"],"and the picture is drawn, not a card");
    a.match(k["photo-image-3"].image,/^enc-/);
    a.deepEqual([k["photo-image-3"].pin.left,k["photo-image-3"].pin.top],[100,120]);
    a.equal(h.docs.get("project:/a").length,1,"nothing was rewritten");
    a.deepEqual(h.docs.get("project:/a")[0].p,[[100,120]]);
});
test("a stored reference that cannot be resolved stays a card with the reason, never a fake picture",async()=>{
    const g=host({noWorkspace:true});
    g.store.Set("project:/a",[{type:"image",id:"image-4",p:[[10,10]],w:80,h:60,source:"file",path:"img/foto.png"}]);
    g.render();await settle();
    const k=g.render();
    a.equal(k["photo-image-4"],undefined);
    a.ok(k["photo-card-image-4"],"a card stands in for the missing picture");
    a.match(k.__texts.join("|"),/Archivo no disponible/);
    a.match(k.__texts.join("|"),/no recarga archivos/);
    a.equal(g.released.filter(x=>String(x).startsWith("enc-")).length,0);
    a.equal(g.docs.get("project:/a").length,1,"still nothing written");
});

// --------------------------------------------------- close/reopen and reused ids --
// A close and reopen of the SAME board is a different panel: anything the host was still
// answering for the old one must not land in the new one (ABA), and must give its handle back.
test("a picker answered after a close/reopen places nothing and writes nothing",async()=>{
    let open=null;
    const opts={picker:async()=>{await new Promise(r=>{open=r;});return ["/a/img/foto.png"];}};
    const h=host(opts);
    h.render();press(h,"image");           // waits on the picker
    h.closePanel();
    h.render();                            // same board, new epoch
    const v0=h.drawingsVersion();
    open();await settleMany(40);
    a.equal(h.st().doc.length,0,"nothing lands in the panel that replaced it");
    a.deepEqual(h.docs.get("project:/a")||[],[]);
    a.equal(h.drawingsVersion(),v0,"no Store write");
    a.equal(h.api.images().length,0,"nothing is left holding a handle");
    a.match(h.api.imageNote()||"",/cambió/);
    a.equal(h.render().image.disabled,false,"the button is usable again");
});
test("a clipboard read answered after a close/reopen places nothing and releases the capture",async()=>{
    let open=null;
    const opts={};
    opts.clip=async()=>{await new Promise(r=>{open=r;});h.states.set("clip-9",{status:"loaded",width:64,height:48});return {image:"clip-9",width:64,height:48};};
    const h=host(opts);
    h.render();h.api.keyDown({key:"v",ctrl:true});
    h.closePanel();h.render();
    const v0=h.drawingsVersion();
    open();await settleMany(40);
    a.equal(h.st().doc.length,0,"a capture for the closed panel is not placed");
    a.deepEqual(h.docs.get("project:/a")||[],[]);
    a.equal(h.drawingsVersion(),v0);
    a.ok(h.released.includes("clip-9"),"the capture's handle is given back");
    a.equal(h.api.images().length,0);
});
test("another writer reusing image-1 for another path reloads the new file, never the old handle",async()=>{
    let release=null;
    const gate=p=>String(p).endsWith("a.png")?new Promise(r=>{release=r;}):null;
    const h=host({gate,files:new Map([["/a/img/a.png",PNG()],["/a/img/b.png",PNG()]])});
    h.store.Set("project:/a",[{type:"image",id:"image-1",p:[[100,100]],w:160,h:120,source:"file",path:"img/a.png"}]);
    h.render();                            // the read of a.png is held open
    await settle();                        // let stat() resolve so the read reaches the gate
    a.equal(typeof release,"function","the read of a.png is in flight");
    const v0=h.drawingsVersion();
    h.store.Set("project:/a",[{type:"image",id:"image-1",p:[[100,100]],w:160,h:120,source:"file",path:"img/b.png"}]);
    h.render();                            // the other writer's board is adopted meanwhile
    release();await settleMany(60);
    const k=h.render();
    a.equal(h.st().doc.length,1);
    a.equal(h.st().doc[0].path,"img/b.png");
    a.ok(k["photo-image-1"],"the new path is painted");
    a.equal(h.calls.read,2,"a.png was read, then b.png");
    a.equal(h.api.images().length,1,"only the new file holds a handle");
    a.equal(h.drawingsVersion(),v0+1,"only the other window's write reached the Store");
    a.equal(h.st().past.length,0,"adopting another window's board resets history");
});
test("a locked board still shows its saved picture and cannot import, paste or mutate",async()=>{
    const h=host();
    h.store.Set("project:/a",[{type:"image",id:"image-1",p:[[100,100]],w:160,h:120,source:"file",path:"img/foto.png"}]);
    const v0=h.drawingsVersion();
    h.lock(true);
    h.render();await settleMany(30);
    const k=h.render();
    a.ok(k["photo-image-1"],"the stored reference is read and painted on the locked board");
    a.match(k["photo-image-1"].image,/^enc-/);
    a.equal(h.drawingsVersion(),v0,"reading it never writes the Store");
    a.equal(k.image.onPress,undefined,"no picker under the lock");
    h.api.keyDown({key:"v",ctrl:true});await settle();
    a.equal(h.calls.clip,0,"no clipboard read under the lock");
    h.api.keyDown({key:"z",ctrl:true});
    h.api.keyDown({key:"Delete"});
    a.equal(h.st().doc.length,1,"no mutation under the lock");
    a.equal(h.drawingsVersion(),v0);
});
test("closing and reopening the panel re-reads the saved picture instead of showing a card",async()=>{
    const h=host();await importFile(h);
    const first=h.render()["photo-image-1"].image;
    h.closePanel();
    a.equal(h.api.images().length,0,"closing gives the handle back");
    a.equal(h.render()["photo-image-1"],undefined,"the reopened panel starts without a handle");
    await settleMany(30);
    const k=h.render();
    a.ok(k["photo-image-1"],"the saved reference is read again");
    a.notEqual(k["photo-image-1"].image,first,"with a fresh handle");
    a.equal(h.docs.get("project:/a").length,1,"and nothing is rewritten");
});

// ------------------------------------------------ late failures and the busy channel --
test("a failing read of the previous path never marks the piece that replaced it",async()=>{
    let fail=null;
    const gate=p=>String(p).endsWith("a.png")?new Promise((res,rej)=>{fail=rej;}):null;
    const h=host({gate,files:new Map([["/a/img/a.png",PNG()],["/a/img/b.png",PNG()]])});
    h.store.Set("project:/a",[{type:"image",id:"image-1",p:[[100,100]],w:160,h:120,source:"file",path:"img/a.png"}]);
    h.render();await settle();
    a.equal(typeof fail,"function","the read of a.png is in flight");
    const v0=h.drawingsVersion();
    h.store.Set("project:/a",[{type:"image",id:"image-1",p:[[100,100]],w:160,h:120,source:"file",path:"img/b.png"}]);
    h.render();                            // adopt b.png while a.png is still being read
    fail(new Error("host refused"));await settleMany(60);
    const k=h.render();
    a.equal(h.st().doc[0].path,"img/b.png");
    a.ok(k["photo-image-1"],"the piece that replaced it is read and painted");
    a.deepEqual(h.api.missingImages(),[],"the failure is not attributed to the new path");
    a.equal(h.calls.read,2,"a.png failed, then b.png was read in the same bounded pass");
    a.equal(h.api.images().length,1,"one handle, nothing leaked");
    a.equal(h.drawingsVersion(),v0+1,"only the other window's write reached the Store");
    a.equal(h.st().past.length,0,"hydrating writes no history");
});
test("a reopen with a pending picker waits for the channel and then re-reads the saved photo",async()=>{
    let open=null;
    const opts={picker:async()=>{await new Promise(r=>{open=r;});return ["/a/img/foto.png"];}};
    const h=host(opts);
    h.store.Set("project:/a",[{type:"image",id:"image-1",p:[[100,100]],w:160,h:120,source:"file",path:"img/foto.png"}]);
    h.render();await settleMany(30);
    a.ok(h.render()["photo-image-1"],"the saved photo is there before the picker");
    h.render();press(h,"image");            // the picker holds the channel
    h.closePanel();h.render();              // reopen: the reload must stay pending, not give up
    await settleMany(20);
    a.equal(h.render()["photo-image-1"],undefined,"no handle while the stale picker owns the channel");
    const v0=h.drawingsVersion(), n0=h.calls.read;
    open();await settleMany(80);
    const k=h.render();
    a.equal(h.st().doc.length,1,"the stale picker inserts nothing");
    a.equal(h.st().doc[0].path,"img/foto.png");
    a.equal(h.drawingsVersion(),v0,"and writes nothing");
    a.ok(k["photo-image-1"],"the saved photo comes back once the channel is free");
    a.ok(h.calls.read>n0,"it was read again");
    a.equal(h.api.images().length,1,"one handle, no leak");
    a.deepEqual(h.api.missingImages(),[]);
    a.equal(k.image.disabled,false,"the button is usable again");
});
test("the same wait works when the pending flow is a clipboard paste",async()=>{
    let open=null;
    const opts={};
    opts.clip=async()=>{await new Promise(r=>{open=r;});h.states.set("clip-9",{status:"loaded",width:64,height:48});return {image:"clip-9",width:64,height:48};};
    const h=host(opts);
    h.store.Set("project:/a",[{type:"image",id:"image-1",p:[[100,100]],w:160,h:120,source:"file",path:"img/foto.png"}]);
    h.render();await settleMany(30);
    a.ok(h.render()["photo-image-1"]);
    h.render();h.api.keyDown({key:"v",ctrl:true});
    h.closePanel();h.render();
    await settleMany(20);
    a.equal(h.render()["photo-image-1"],undefined,"no handle while the paste owns the channel");
    const v0=h.drawingsVersion();
    open();await settleMany(80);
    const k=h.render();
    a.equal(h.st().doc.length,1,"the stale capture inserts nothing");
    a.ok(h.released.includes("clip-9"),"its handle is given back");
    a.equal(h.drawingsVersion(),v0);
    a.ok(k["photo-image-1"],"the saved photo is read once the channel is free");
    a.equal(h.api.images().length,1,"one handle, no leak");
    a.deepEqual(h.api.missingImages(),[]);
});
