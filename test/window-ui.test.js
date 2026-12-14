const test=require("node:test"), a=require("node:assert/strict"), Module=require("node:module");
// A ui stub that keeps the tree: every constructor returns {p, children}. window.js is rendered
// exactly as the host would, and the tests read keys/props instead of coordinates.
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
    const svgs=[], theme={dark:opts.dark!==false,handlers:[]}, docs=new Map(), locks=new Map(), lockListeners=new Set();
    const server={key:opts.server||"local"};
    let version=0, lockVersion=0, panel=null, fires=0;
    const store={Get:id=>docs.get(id)||[],Set:(id,v)=>{docs.set(id,v);version++;},Version:()=>version};
    const lockStore={
        Get:id=>locks.get(id)||false,
        Set:(id,v)=>{if(locks.get(id)===v)return;locks.set(id,v);lockVersion++;for(const f of [...lockListeners])f(id,v);},
        Version:()=>lockVersion,
        Changed:{Connect(f){lockListeners.add(f);return {Connected:true,Disconnect(){lockListeners.delete(f);}};}},
    };
    const services={
        Layout:{OpenPanel(){},PanelState:()=>"visible"},
        Images:{FromSvg:s=>{svgs.push(s);return s;},State:()=>({status:"loaded"}),Release(){}},
        Servers:{Current:()=>server.key},
        Store:{SessionValue:(name)=>name==="canvasLocks"?lockStore:store},
    };
    if(!opts.noTheme)services.Theme={IsDark:()=>theme.dark,Changed:{Connect(f){theme.handlers.push(f);return {};}}};
    const ctx={GetService:n=>services[n],CreateSignal:()=>({Fire(){fires++;}}),
        CreateEditor:()=>({v:"",Text(){return this.v;},SetText(v){this.v=v;}}),
        AddMcpTool:()=>({}),AddCommand(){},AddPanel:v=>{panel=v;},FocusChanged:{Connect(){return {};}}};
    const state={locked:false,toggles:0};
    const options=opts.production?undefined:opts.lock===false?{lock:false}:{locked:()=>state.locked,onToggleLock(){state.toggles++;state.locked=!state.locked;}};
    const api=create(ctx,options);
    const view={Handler:f=>f};
    let size={width:opts.width||720,height:opts.height||700,sessionId:opts.sessionId||"s",directory:opts.directory||"/a"};
    function render(){
        const tree=panel.render(view,size),keys={},texts=[];
        (function visit(t){if(!t||typeof t!=="object")return;
            if(typeof t.p==="string")texts.push(t.p);
            else if(t.p){if(t.p.key)keys[t.p.key]=t.p;if(typeof t.p.text==="string")texts.push(t.p.text);}
            (t.children||[]).forEach(visit);})(tree);
        keys.__tree=tree;keys.__texts=texts;return keys;
    }
    return {api,render,state,theme,svgs,locks,lockStore,server,fires:()=>fires,
        lockVersion:()=>lockVersion,drawingsVersion:()=>version,
        resize(w,h){size={...size,width:w,height:h||size.height};},
        boards:()=>svgs.filter(s=>s.includes('id="dots"'))};
}
const down=(k,x,y)=>k.paper.onPointerDown({x,y,button:"left"});
const TOOLS=["select","hand","lasso","pen","marker","erase","rect","arrow","line","ellipse","text","sticky"];

test("one bar row, as in 0.5.0: history and zoom on the left, tools on its right, with stable keys",()=>{
    const h=host(),k=h.render();
    for(const key of ["bar","bar-history","bar-tools","undo","redo","delete","zoom-out","zoom-reset","zoom-in",...TOOLS.map(t=>"tool-"+t)])a.ok(k[key],key);
    a.equal(k.bar.pin.bottom,8);a.equal(k.bar.pin.left,8);a.equal(k.bar.pin.right,8);       // one row, side by side
    a.equal(k.bar.gap,6);a.equal(k.bar.align,"end");
    const row=k.__tree.children.find(c=>c.p.key==="bar");
    const order=row.children.filter(c=>c.p&&c.p.key).map(c=>c.p.key);
    a.deepEqual(order,["bar-history","bar-tools"]);
    a.ok(!k.more&&!k["more-menu"]);
    a.equal(k["zoom-reset"].text,"100%");
});
test("tools are icons with an accessible name and a shortcut hint; Cursor and Mano come first",()=>{
    const h=host(),k=h.render();
    const tools=k.__tree.children.find(c=>c.p.key==="bar").children.find(c=>c.p.key==="bar-tools").children.map(c=>c.p.key);
    a.deepEqual(tools.slice(0,4),["tool-select","tool-hand","tool-lasso","tool-pen"]);
    a.match(k["tool-select"].label,/Cursor.*\(V\)/);a.match(k["tool-hand"].label,/Mano.*\(H\)/);
    a.match(k["tool-erase"].label,/\(E\)/);
    a.equal(k["tool-pen"].role,"button");a.equal(k["tool-pen"].focusable,true);
    a.ok(k["tool-pen"].label.includes("(activo)"));a.ok(!k["tool-hand"].label.includes("(activo)"));
});
test("on a narrow panel only the four rarer shapes fold into a more menu; Texto, Nota and delete stay in reach",()=>{
    const h=host({width:350}),k=h.render();
    a.ok(k.more&&k.lock&&k.delete);
    for(const id of ["select","hand","lasso","pen","marker","erase","text","sticky"])a.ok(k["tool-"+id],id);
    for(const gone of ["tool-line","tool-arrow","tool-rect","tool-ellipse"])a.ok(!k[gone],gone);
    a.deepEqual(Object.keys(k.bar.pin).sort(),["bottom","left","right"]);
    k.more.onPress();let m=h.render();
    for(const id of ["rect","arrow","line","ellipse"])a.ok(m["tool-"+id],id);
    a.ok(m["more-menu"]&&!m.hint,"the hint steps aside while the menu is open");
    m["tool-rect"].onPress();m=h.render();a.ok(!m["more-menu"]);a.ok(m.more.label.includes("(activo)"),"the folded tool stays visible as active");
});
test("zoom, history and delete buttons keep their behavior",()=>{
    const h=host(),s=()=>h.api.state();
    let k=h.render();a.ok(k.undo.disabled&&k.redo.disabled&&k.delete.disabled&&!k["zoom-in"].disabled);
    k["zoom-in"].onPress();a.equal(s().zoom,1.25);k=h.render();a.equal(k["zoom-reset"].text,"125%");
    k["zoom-out"].onPress();k["zoom-out"].onPress();a.ok(Math.abs(s().zoom-.8)<1e-9);
    k["zoom-reset"].onPress();a.equal(s().zoom,1);a.equal(s().x,0);
    h.render().tool;                                     // pen is the default tool
    down(h.render(),100,100);h.render().paper.onPointerMove({x:160,y:140});h.render().paper.onPointerUp({x:160,y:140,button:"left"});
    k=h.render();a.equal(s().doc.length,1);a.ok(!k.undo.disabled);
    k.undo.onPress();a.equal(s().doc.length,0);k=h.render();a.ok(!k.redo.disabled);k.redo.onPress();a.equal(s().doc.length,1);
});
test("V, H, P and E change the tool only for a plain key press on the canvas",()=>{
    const h=host(),s=()=>h.api.state();
    const press=(key,extra={})=>{h.render().paper.onKeyDown({key,...extra});};
    press("h");a.equal(s().tool,"hand");press("v");a.equal(s().tool,"select");press("e");a.equal(s().tool,"erase");press("p");a.equal(s().tool,"pen");
    press("h",{mod:true});a.equal(s().tool,"pen");press("h",{alt:true});a.equal(s().tool,"pen");
    press("z",{mod:true});                                                                     // undo path untouched
    a.equal(h.render().paper.cursor,"crosshair");press("h");a.equal(h.render().paper.cursor,"grab");
});
test("the hint above the bar says what Cursor, Mano and the other tools will do",()=>{
    const h=host(),s=()=>h.api.state();
    h.render()["tool-select"].onPress();a.ok(h.render().__texts.some(t=>/Cursor: tocá para seleccionar/.test(t)));
    h.render()["tool-hand"].onPress();a.ok(h.render().__texts.some(t=>/Mano: arrastrá para mover la vista/.test(t)));
    h.render()["tool-erase"].onPress();a.ok(h.render().__texts.some(t=>/Borrador/.test(t)));
    a.equal(s().tool,"erase");
});

// ---------------------------------------------------------------------- style --
test("the style palette: round swatches for stroke and fill, 25/50/75/100 opacity, six widths, legacy keys intact",()=>{
    const h=host(),k=h.render();
    for(let i=0;i<8;i++)a.ok(k["pick-ink-"+i],"ink "+i);
    for(let i=0;i<6;i++)a.ok(k["pick-fill-"+i],"fill "+i);
    for(let i=0;i<4;i++)a.ok(k["pick-opacity-"+i],"opacity "+i);
    for(let i=0;i<6;i++)a.ok(k["pick-width-"+i],"width "+i);
    a.ok(!k["pick-ink-8"]&&!k["pick-fill-6"]&&!k["pick-opacity-4"]&&!k["pick-width-6"]);
    for(const key of ["pick-ink-0","pick-fill-0","pick-opacity-0","pick-width-0"])a.equal(k[key].radius,k[key].w/2,key+" is a circle");
    a.equal(k["pick-fill-0"].label,"Relleno: Ninguno (seleccionado)");           // "none" is a marked choice
    const pick=(key)=>h.render()[key].onPress();
    pick("pick-fill-2");a.equal(h.api.state().style.fill,"#3b635d");               // Pino, as before
    pick("pick-ink-1");a.equal(h.api.state().style.ink,"#f7edde");
    pick("pick-ink-3");a.equal(h.api.state().style.ink,"#93baff");
    pick("pick-opacity-0");a.equal(h.api.state().style.opacity,.25);
    pick("pick-opacity-3");a.equal(h.api.state().style.opacity,1);
    pick("pick-width-5");a.equal(h.api.state().style.width,12);
});
test("a swatch restyles the selected object as one undo step and marks the current value with a ring",()=>{
    const h=host(),s=()=>h.api.state();
    down(h.render(),100,100);h.render().paper.onPointerMove({x:180,y:150});h.render().paper.onPointerUp({x:180,y:150,button:"left"});
    h.render()["tool-select"].onPress();down(h.render(),140,125);h.render().paper.onPointerUp({x:140,y:125,button:"left"});
    a.equal(s().sel,0);
    let k=h.render();a.ok(k.__texts.includes("Objeto seleccionado"));
    k["pick-ink-5"].onPress();a.equal(s().doc[0].ink,"#f08a8a");a.equal(s().past.length,2);
    k=h.render();a.ok(k["pick-ink-5"].label.endsWith("(seleccionado)")&&!k["pick-ink-0"].label.endsWith("(seleccionado)"));
    a.equal(k["pick-ink-5"].borderWidth,2);a.notEqual(k["pick-ink-5"].border,k["pick-ink-0"].border);
    h.api.undo();a.equal(s().doc[0].ink,"#eeeeee");
});
test("the inspector starts folded on a narrow panel and opens from its toggle",()=>{
    let h=host({width:350}),k=h.render();
    a.ok(k["style-toggle"]&&!k["pick-ink-0"]);
    k["style-toggle"].onPress();a.ok(h.render()["pick-ink-0"]);
    h=host({width:720});a.ok(h.render()["pick-ink-0"]);
});

// ----------------------------------------------------------------------- lock --
test("the lock button exists only when a toggle is wired and shows the state",()=>{
    let h=host({lock:false});a.ok(!h.render().lock);
    h=host();let k=h.render();a.ok(k.lock);a.match(k.lock.label,/Bloquear edición/);a.ok(!k.lock.label.includes("(activo)"));
    k.lock.onPress();a.equal(h.state.toggles,1);k=h.render();a.match(k.lock.label,/Edición bloqueada/);
});
test("locked is read-only: every write is refused, Mano pans and zoom stays",()=>{
    const h=host(),s=()=>h.api.state();
    down(h.render(),100,100);h.render().paper.onPointerMove({x:180,y:150});h.render().paper.onPointerUp({x:180,y:150,button:"left"});
    a.equal(s().doc.length,1);
    h.render()["tool-erase"].onPress();a.equal(s().tool,"erase");
    h.render().lock.onPress();                       // the demo flips its flag; the next render sees it
    let k=h.render();a.equal(s().tool,"hand");a.equal(s().sel,-1);
    for(const id of TOOLS.filter(t=>t!=="hand"))a.ok(k["tool-"+id].disabled&&!k["tool-"+id].onPress,id+" must be disabled");
    a.ok(!k["tool-hand"].disabled);a.ok(k.undo.disabled&&k.redo.disabled&&k.delete.disabled);
    a.ok(!k["zoom-in"].disabled&&!k["zoom-out"].disabled);
    a.ok(k.__texts.includes("Solo lectura: podés mover la vista y hacer zoom."));
    // nothing mutates: draw, delete key, undo key, style swatch, tool shortcut
    k.paper.onKeyDown({key:"p"});a.equal(s().tool,"hand");
    k.paper.onKeyDown({key:"Delete"});k.paper.onKeyDown({key:"z",mod:true});a.equal(s().doc.length,1);
    a.ok(k["pick-fill-2"].disabled);a.equal(k["pick-fill-2"].onPress,undefined);
    a.equal(s().style.fill,"none");
    k.paper.onPointerDown({x:300,y:300,button:"left"});k.paper.onPointerMove({x:340,y:330});k.paper.onPointerUp({x:340,y:330,button:"left"});
    a.equal(s().doc.length,1);a.equal(s().past.length,1);
    // the camera still moves with a plain wheel; a modified wheel is inert
    const z0=s().zoom,y0=s().y;k.paper.onScroll({dx:0,dy:20,x:10,y:10});
    a.notEqual(s().y,y0);a.equal(s().zoom,z0);
    k.paper.onScroll({ctrl:true,mod:true,dy:-1,precise:false,x:10,y:10});a.equal(s().zoom,z0);
    // unlock restores the previous tool
    h.render().lock.onPress();k=h.render();a.equal(s().tool,"erase");a.ok(!k["tool-pen"].disabled);
});
test("unlocking restores Mano when that was the tool before the lock",()=>{
    const h=host();let k=h.render();
    k["tool-hand"].onPress();k=h.render();a.equal(h.api.state().tool,"hand");
    k.lock.onPress();k=h.render();a.equal(h.api.state().tool,"hand");
    k.lock.onPress();k=h.render();a.equal(h.api.state().tool,"hand");
});

test("locking drops a gesture in progress and the sweep guide",()=>{
    const h=host(),s=()=>h.api.state();
    h.render()["tool-erase"].onPress();down(h.render(),200,200);h.render().paper.onPointerMove({x:260,y:200});
    a.ok(s().drag);
    h.state.locked=true;h.render();
    a.equal(s().drag,null);
    h.render().paper.onPointerUp({x:300,y:200,button:"left"});a.equal(s().doc.length,0);
});
test("Texto has no field in the inspector: the editor opens on the paper and a lock drops it",()=>{
    const h=host();h.render()["tool-text"].onPress();
    a.ok(!h.render()["note-text"],"the old inspector field is gone");
    down(h.render(),300,200);let k=h.render();
    a.ok(k["edit-text"]&&k["text-editor"],"the press opens the editor");
    h.state.locked=true;k=h.render();
    a.ok(!k["edit-text"]&&!k["text-editor"]&&!h.api.editing(),"the lock closes it without writing");
    a.equal(h.api.state().doc.length,0);
});

// ---------------------------------------------------------------------- theme --
test("the Canvas follows Theme.IsDark: white paper in light, the Canvas paper in dark, repaint on Changed",()=>{
    const h=host();h.render();
    const dark=h.boards().pop();a.ok(dark.includes('fill="#000000"'));
    h.theme.dark=false;h.theme.handlers.forEach(f=>f());a.ok(h.fires()>0);
    const k=h.render();const light=h.boards().pop();
    a.ok(light.includes('<rect width="100%" height="100%" fill="#ffffff"/>')&&!light.includes("#000000"));
    a.equal(k.__tree.p.fill,"#ffffff");
    a.equal(k.paper.image,light);
    a.equal(k.paper.placeholder,"#00000000"); // let the backing image cover the upload
    h.theme.dark=true;h.render();a.ok(h.boards().pop().includes('fill="#000000"'));
});
test("without a Theme service the Canvas stays dark",()=>{
    const h=host({noTheme:true});h.render();a.ok(h.boards().pop().includes('fill="#000000"'));
});
test("a theme flip repaints once and fields or palette picks do not repaint the board",()=>{
    const h=host();h.render();const base=h.boards().length;
    h.render()["pick-ink-2"].onPress();h.render()["pick-width-3"].onPress();h.render()["style-toggle"].onPress();h.render();
    // a pick without a selection and a fold only refresh the interface: the board image is reused
    a.equal(h.boards().length,base);
    h.render()["tool-text"].onPress();h.render();
    a.ok(h.boards().length-base<=1,h.boards().length-base);          // the tool switch repaints at most once
    const before=h.boards().length;h.theme.dark=false;h.render();h.render();a.equal(h.boards().length,before+1);
});

// ------------------------------------------------------------ production lock --
test("production create(ctx) persists the board lock, blocks every manual write and restores the tool",()=>{
    const h=host({production:true});let k=h.render();
    a.ok(k.lock);a.equal(h.api.locked(),false);
    a.equal(h.locks.get("project:/a"),undefined);
    down(k,100,100);k.paper.onPointerMove({x:180,y:140});k.paper.onPointerUp({x:180,y:140,button:"left"});
    a.equal(h.api.state().doc.length,1);
    const afterDraw=h.drawingsVersion();
    k=h.render();k.lock.onPress();
    a.equal(h.locks.get("project:/a"),true);
    a.equal(h.drawingsVersion(),afterDraw);      // the lock is a separate store, never a drawing write
    k=h.render();
    a.match(k.lock.label,/Edición bloqueada/);
    a.equal(h.api.state().tool,"hand");
    a.ok(k.undo.disabled&&k.redo.disabled&&k.delete.disabled);
    a.ok(k["pick-fill-2"].disabled&&!k["pick-fill-2"].onPress);
    const doc=JSON.stringify(h.api.state().doc), past=h.api.state().past.length;
    k.paper.onKeyDown({key:"p"});a.equal(h.api.state().tool,"hand");
    k.paper.onKeyDown({key:"Delete"});k.paper.onKeyDown({key:"z",mod:true});
    down(k,300,300);k.paper.onPointerMove({x:340,y:340});k.paper.onPointerUp({x:340,y:340,button:"left"});
    a.equal(JSON.stringify(h.api.state().doc),doc);
    a.equal(h.api.state().past.length,past);
    const y=h.api.state().y, z=h.api.state().zoom;
    k.paper.onScroll({precise:false,dx:0,dy:-40,x:400,y:200});
    a.notEqual(h.api.state().y,y);
    k.paper.onScroll({ctrl:true,mod:true,precise:false,dy:-1,x:400,y:200});
    a.equal(h.api.state().zoom,z);
    k=h.render();k.lock.onPress();a.equal(h.locks.get("project:/a"),false);
    k=h.render();a.equal(h.api.state().tool,"pen");a.ok(!k["tool-pen"].disabled);
    down(k,100,100);k.paper.onPointerMove({x:180,y:140});k.paper.onPointerUp({x:180,y:140,button:"left"});
    a.equal(h.api.state().doc.length,2);
});

test("a lock that lands after a render still cannot mutate through stale undo/delete buttons",()=>{
    const h=host({production:true});let k=h.render();
    down(k,100,100);k.paper.onPointerMove({x:180,y:140});k.paper.onPointerUp({x:180,y:140,button:"left"});
    a.equal(h.api.state().doc.length,1);
    k=h.render();k["tool-select"].onPress();k=h.render();
    down(k,140,120);k.paper.onPointerUp({x:140,y:120,button:"left"});
    a.equal(h.api.state().sel,0);
    k=h.render();
    a.ok(!k.undo.disabled&&!k.delete.disabled);
    const undoBtn=k.undo, deleteBtn=k.delete;
    h.lockStore.Set("project:/a",true);          // the lock lands without a render
    undoBtn.onPress();
    deleteBtn.onPress();
    a.equal(h.api.state().doc.length,1);
    a.equal(h.api.state().past.length,1);
    a.equal(h.api.state().sel,0);
    h.api.undo();a.equal(h.api.state().doc.length,1);
    k=h.render();
    a.equal(h.api.state().tool,"hand");
    a.ok(k.undo.disabled&&k.delete.disabled);
});

test("a stale production lock button cannot write another server's board",()=>{
    const h=host({production:true});const k=h.render();
    h.server.key="remote";
    k.lock.onPress();                            // the button belongs to the previous local render
    a.equal(h.locks.size,0);
    a.equal(h.api.locked(),false);
    const settled=h.render();settled.lock.onPress();
    a.equal(h.locks.get("project:/a"),true);
});

// ------------------------------------------------------------ style context --
test("the contextual pen row commits one style step and other types' attributes are disabled",()=>{
    const h=host(),s=()=>h.api.state();
    let k=h.render();
    a.ok(k["pick-penMode-0"]&&k["pick-penMode-1"]&&k["pick-penMode-2"]);
    a.ok(!k["pick-lineStyle-0"]&&!k["pick-fillStyle-0"]);
    down(k,100,100);k.paper.onPointerMove({x:180,y:150});k.paper.onPointerUp({x:180,y:150,button:"left"});
    k=h.render();k["tool-select"].onPress();k=h.render();
    down(k,140,125);k.paper.onPointerUp({x:140,y:125,button:"left"});
    a.equal(s().sel,0);
    k=h.render();
    a.ok(k["pick-penMode-0"]);
    const penVersion=h.drawingsVersion();
    k["pick-penMode-2"].onPress();
    a.equal(s().doc[0].penMode,"fountain");
    a.equal(h.drawingsVersion(),penVersion+1);   // the optional field is persisted, not only painted
    a.equal(s().doc[0].fill,undefined);          // a pen carries no fill attribute at all
    a.equal(s().past.length,2);                  // draw + one style commit
    a.ok(k["pick-fill-2"].disabled&&!k["pick-fill-2"].onPress);
    a.equal(s().doc[0].fill,undefined);
});

test("line and fill style rows commit only their type and share the same undo",()=>{
    const h=host(),s=()=>h.api.state();
    let k=h.render();
    k["tool-line"].onPress();k=h.render();
    a.ok(k["pick-lineStyle-0"]&&!k["pick-penMode-0"]&&!k["pick-fillStyle-0"]);
    down(k,100,300);k.paper.onPointerUp({x:260,y:300,button:"left"});
    a.equal(s().doc.length,1);
    k=h.render();k["tool-select"].onPress();k=h.render();
    down(k,180,300);k.paper.onPointerUp({x:180,y:300,button:"left"});
    a.equal(s().sel,0);
    k=h.render();
    a.ok(k["pick-lineStyle-0"]&&!k["pick-penMode-0"]);
    const past=s().past.length;
    k["pick-lineStyle-1"].onPress();
    a.equal(s().doc[0].lineStyle,"dashed");
    a.equal(s().past.length,past+1);
    a.ok(k["pick-fill-2"].disabled);
    h.api.undo();a.equal(s().doc[0].lineStyle,"solid");
    k=h.render();k["tool-rect"].onPress();k=h.render();k["pick-fill-2"].onPress();
    k=h.render();
    a.ok(k["pick-fillStyle-0"]&&k["pick-fillStyle-1"]&&k["pick-fillStyle-2"]);
    down(k,300,100);k.paper.onPointerUp({x:380,y:160,button:"left"});
    a.equal(s().doc.length,2);
    k=h.render();k["tool-select"].onPress();k=h.render();
    down(k,340,130);k.paper.onPointerUp({x:340,y:130,button:"left"});
    a.equal(s().sel,1);
    k=h.render();
    const p2=s().past.length, fillVersion=h.drawingsVersion();
    k["pick-fillStyle-1"].onPress();
    a.equal(s().doc[1].fillStyle,"soft");
    a.equal(s().past.length,p2+1);
    a.equal(h.drawingsVersion(),fillVersion+1);
    h.api.undo();a.equal(s().doc[1].fillStyle,"solid");
});

test("pan keeps the last opaque frame under the input surface without writing or crossing servers",()=>{
    const h=host(), first=h.render();
    a.equal(first["paper-frame"],undefined);
    a.match(first["pick-ink-7"].label,/Neutro \(seleccionado\)/);
    first.paper.onScroll({dx:13,dy:17});
    const moved=h.render();
    a.notEqual(moved.paper.image,first.paper.image);
    a.equal(moved["paper-frame"].image,first.paper.image);
    a.equal(moved.paper.placeholder,"#00000000");
    a.equal(h.drawingsVersion(),0);
    h.server.key="other";
    a.equal(h.render()["paper-frame"],undefined);
});
