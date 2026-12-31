const test=require("node:test"), a=require("node:assert/strict"), Module=require("node:module");

// The host modules are not present outside Rune: stub only what window.js reads at setup/render.
const surfaces=[];
const ui=new Proxy({}, {get:(_,key)=>key==="hex"?(()=>"#000000"):((...args)=>{
    if(key==="surface")surfaces.push(args[0]);
    return {};
})});
const plugin={defineWindow:()=>({})};
const load=Module._load;
Module._load=function(request,parent,isMain){
    if(request==="@opencode/plugin")return plugin;
    if(request==="@opencode/ui")return ui;
    return load.apply(this,arguments);
};
const create=require("../plugin/window");
const m=require("../plugin/model");

const FACE={items:[
    {type:"ellipse",x:.5,y:.58,rx:.28,ry:.28,width:6},
    {type:"ellipse",x:.40,y:.47,rx:.035,ry:.035,fill:"malva"},
    {type:"ellipse",x:.60,y:.47,rx:.035,ry:.035,fill:"malva"},
    {type:"pen",points:[{x:.38,y:.64},{x:.5,y:.70},{x:.62,y:.64}],width:6}
]};
const ELLIPSE={type:"ellipse",x:.5,y:.5,rx:.1,ry:.1};
const INK={type:"ellipse",p:[[1,1],[9,9]],ink:"#e6a5cc",fill:"none",width:3,opacity:1};

function makeWorld(){
    const docs=new Map(), locks=new Map(), listeners=new Set();
    let version=0, lockVersion=0;
    const drawings={Get:id=>docs.get(id)||[],Set:(id,value)=>{docs.set(id,value);version++;},Version:()=>version};
    const lockStore={
        Get:id=>locks.get(id)||false,
        Set:(id,value)=>{
            if(locks.get(id)===value) return;
            locks.set(id,value); lockVersion++;
            for(const fn of [...listeners]) fn(id,value);
        },
        Version:()=>lockVersion,
        Changed:{Connect(fn){listeners.add(fn);return {Connected:true,Disconnect(){listeners.delete(fn);}};}},
    };
    return {docs,locks,listeners,drawings,lockStore,get version(){return version;},get lockVersion(){return lockVersion;}};
}
function host(opts={}){
    const world=opts.world||makeWorld(), state={visible:"visible"}, server={key:opts.server||"local"};
    const store=world.drawings, locks=world.lockStore;
    let fires=0,spec=null,panel=null;
    const focus={cb:null,Connect(fn){focus.cb=fn;return {Connected:true};}};
    const services={
        Layout:{OpenPanel(){},PanelState:()=>state.visible},
        Images:{FromSvg:()=>null,State:()=>({status:"missing"}),Release(){}},
        Servers:{Current:()=>server.key},
        ...(opts.sessions?{Sessions:opts.sessions}:{}),
        Store:{SessionValue:(name)=>name==="canvasLocks"?locks:store},
    };
    const ctx={
        GetService:(name)=>services[name],
        CreateSignal:()=>({Fire:()=>{fires++;}}),
        CreateEditor:()=>({Text:()=>"",SetText(){}}),
        AddMcpTool:(value)=>{spec=value;return {key:"rune-canvas.canvas_draw"};},
        AddMenuItem(){},AddCommand(){},AddPanel:(value)=>{panel=value;},
        FocusChanged:focus,
    };
    const api=create(ctx,opts.create);
    const view={Memo:(key,version,build)=>build(),Handler:(fn)=>fn};
    const directory=opts.directory||"/a", sessionId=opts.sessionId||"ses_a";
    const key=m.key(directory,sessionId);
    const props={width:800,height:699,sessionId,directory};
    panel.render(view,props);
    return {api,spec,panel,view,props,store,locks,world,state,server,key,focus,
        surface:()=>surfaces[surfaces.length-1],
        adds:{get fires(){return fires;},get version(){return world.version;},get doc(){return world.docs.get(key)||[];}}};
}
const CALL={sessionId:"ses_a",directory:"/a"};

test("the window registers canvas_draw with the typed schema",()=>{
    const h=host();
    a.equal(h.spec.name,"canvas_draw");
    a.equal(typeof h.spec.call,"function");
    a.equal(h.spec.inputSchema.additionalProperties,false);
    a.deepEqual(h.spec.inputSchema.required,["items"]);
    a.ok(h.spec.description.includes("side panel"));
});

test("a successful call appends, persists once and reports the applied count",()=>{
    const h=host();
    const before=h.adds.version;
    const r=h.spec.call(FACE,CALL);
    a.equal(r.ok,true);a.equal(r.added,4);a.equal(r.total,4);a.equal(r.undo,1);a.equal(r.redo,0);
    a.equal(h.store.Version(),before+1);
    a.equal(h.adds.doc.length,4);
    a.equal(h.adds.doc.length,h.api.state().doc.length);
    a.ok(r.rev>=1);
    a.deepEqual(r.viewport,{width:800,height:699,zoom:1,pan:[0,0]});
    a.equal(r.bounds.length,4);
});

test("the tool refuses when the panel is hidden, closed or another session's",()=>{
    const h=host();
    h.state.visible="selected";
    a.throws(()=>h.spec.call(FACE,CALL),/not on screen/);
    a.equal(h.adds.doc.length,0);a.equal(h.adds.version,0);
    h.state.visible="visible";
    a.throws(()=>h.spec.call(FACE,{sessionId:"ses_b",directory:"/a"}),/shows ses_a/);
    a.throws(()=>h.spec.call(FACE,{sessionId:"ses_a",directory:"/b"}),/workspace/);
    a.equal(h.adds.doc.length,0);
});

test("a rejected batch leaves the visible document, history and Store intact",()=>{
    const h=host();
    a.throws(()=>h.spec.call({items:[FACE.items[0],{...FACE.items[1],ink:"red"}]},CALL),/items\[1\]\.ink/);
    a.equal(h.api.state().doc.length,0);
    a.equal(h.api.state().past.length,0);
    a.equal(h.adds.version,0);
});

test("a manual gesture is refused without touching its preview",()=>{
    const h=host();
    h.api.state().drag={tool:"pen",preview:{type:"pen",p:[[0,0],[1,1]]}};
    a.throws(()=>h.spec.call(FACE,CALL),/manual gesture/);
    a.equal(h.adds.version,0);
    h.api.state().drag=null;
    a.equal(h.spec.call(FACE,CALL).added,4);
});

test("the tool's batch survives a re-render and stays one undo step",()=>{
    const h=host();
    h.spec.call(FACE,CALL);
    h.panel.render(h.view,{width:800,height:699,sessionId:"ses_a",directory:"/a"});
    a.equal(h.api.state().doc.length,4);
    a.equal(h.api.state().past.length,1);
    h.api.undo();
    a.equal(h.api.state().doc.length,0);
    a.equal(h.adds.doc.length,0);
    h.api.redo();
    a.equal(h.api.state().doc.length,4);
});

test("a stale panel never overwrites ink written by another window",()=>{
    const h=host();
    h.store.Set(h.key,[INK]); // another window writes after this panel's render
    a.throws(()=>h.spec.call(FACE,CALL),/changed in another window/);
    a.equal(h.api.state().doc.length,0);   // the local model was not mutated
    a.equal(h.api.state().past.length,0);
    a.equal(h.adds.doc.length,1);          // the external ink is still there
    a.equal(h.adds.version,1);             // and the tool did not write over it
    h.panel.render(h.view,h.props);        // the refresh the error asks for
    a.equal(h.api.state().doc.length,1);
    const r=h.spec.call(FACE,CALL);
    a.equal(r.ok,true);a.equal(r.added,4);a.equal(r.total,5);
    a.equal(h.adds.doc.length,5);
    h.api.undo();
    a.equal(h.api.state().doc.length,1);   // only the batch went away
    a.equal(h.adds.doc.length,1);
});

test("a change to another board neither blocks nor clears undo",()=>{
    const h=host();
    h.spec.call(FACE,CALL);
    h.store.Set("project:/other",[INK]); // an unrelated board changes
    const r=h.spec.call({items:[ELLIPSE]},CALL);
    a.equal(r.ok,true);a.equal(r.total,5);
    a.equal(h.api.state().past.length,2);  // history survived the unrelated version bump
    a.equal(h.adds.doc.length,5);
});

test("key order alone neither blocks nor clears undo",()=>{
    const h=host();
    h.spec.call(FACE,CALL);
    const reordered=h.adds.doc.map(o=>Object.fromEntries(Object.entries(o).sort()));
    h.store.Set(h.key,reordered); // same content, Store's key order
    const r=h.spec.call({items:[ELLIPSE]},CALL);
    a.equal(r.ok,true);a.equal(r.total,5);
    a.equal(h.api.state().past.length,2);  // the store's key sorting is not a content change
});

test("a server switch since the render is refused before persisting",()=>{
    const h=host();
    h.server.key="remote";
    a.throws(()=>h.spec.call(FACE,CALL),/server changed/);
    a.equal(h.adds.version,0);
    a.equal(h.api.state().doc.length,0);
    a.equal(h.api.state().past.length,0);
});

const ROW={items:[
    {type:"rect",x:.2,y:.3,w:.06,h:.06,fill:"malva",width:1},
    {type:"rect",x:.5,y:.3,w:.06,h:.06,fill:"malva",width:1},
    {type:"rect",x:.8,y:.3,w:.06,h:.06,fill:"malva",width:1},
    {type:"rect",x:.5,y:.7,w:.06,h:.06,fill:"malva",width:1}
]};

test("a sweep previews, commits once on release and undo/redo restores it",()=>{
    const h=host();h.spec.call(ROW,CALL);
    const doc=JSON.stringify(h.api.state().doc), past=h.api.state().past.length;
    const version=h.store.Version();
    h.api.state().tool="erase";
    const surface=h.surface();
    surface.onPointerDown({button:"left",x:100,y:215});
    a.equal(h.api.state().doc.length,4);        // nothing removed on press
    a.equal(h.store.Version(),version);         // nothing persisted
    surface.onPointerMove({x:300,y:215});
    surface.onPointerMove({x:700,y:215});
    a.equal(JSON.stringify(h.api.state().doc),doc); // preview only
    a.equal(h.api.state().drag.hit.size,3);
    a.equal(h.store.Version(),version);
    surface.onPointerUp({x:700,y:215});
    a.equal(h.api.state().doc.length,1);
    a.equal(h.store.Version(),version+1);       // one persist for the whole sweep
    a.equal(h.api.state().past.length,past+1);  // one commit for the whole sweep
    h.api.undo();
    a.equal(h.api.state().doc.length,4);
    h.api.redo();
    a.equal(h.api.state().doc.length,1);
});

test("a tap with the eraser still removes one object and commits once",()=>{
    const h=host();h.spec.call(ROW,CALL);
    const version=h.store.Version();
    h.api.state().tool="erase";
    const surface=h.surface();
    surface.onPointerDown({button:"left",x:400,y:215});
    surface.onPointerUp({x:400,y:215});
    a.equal(h.api.state().doc.length,3);
    a.equal(h.store.Version(),version+1);
    a.equal(h.api.state().past.length,2);
});

test("an empty sweep adds no undo entry and writes nothing",()=>{
    const h=host();h.spec.call(ROW,CALL);
    const version=h.store.Version(), past=h.api.state().past.length;
    h.api.state().tool="erase";
    const surface=h.surface();
    surface.onPointerDown({button:"left",x:60,y:80});
    surface.onPointerMove({x:80,y:90});
    surface.onPointerUp({x:80,y:90});
    a.equal(h.api.state().doc.length,4);
    a.equal(h.api.state().past.length,past);
    a.equal(h.store.Version(),version);
});

test("Escape cancels a sweep without persisting or changing the document",()=>{
    const h=host();h.spec.call(ROW,CALL);
    const doc=JSON.stringify(h.api.state().doc), version=h.store.Version(), past=h.api.state().past.length;
    h.api.state().tool="erase";
    const surface=h.surface();
    surface.onPointerDown({button:"left",x:100,y:215});
    surface.onPointerMove({x:700,y:215});
    a.ok(h.api.state().drag.hit.size>0);
    surface.onKeyDown({key:"Escape"});
    a.equal(h.api.state().drag,null);
    a.equal(JSON.stringify(h.api.state().doc),doc);
    a.equal(h.store.Version(),version);
    a.equal(h.api.state().past.length,past);
});

test("an external write during a sweep wins and the sweep never persists",()=>{
    const h=host();h.spec.call(ROW,CALL);
    h.api.state().tool="erase";
    const surface=h.surface();
    surface.onPointerDown({button:"left",x:100,y:215});
    surface.onPointerMove({x:700,y:215});
    h.store.Set(h.key,[INK]);                   // another window writes mid-gesture
    const external=h.store.Version();
    surface.onPointerUp({x:700,y:215});
    a.equal(h.store.Version(),external);        // no write over it
    a.equal(h.adds.doc.length,1);
    a.equal(h.api.state().doc.length,1);
    a.equal(h.api.state().drag,null);
});

test("a sweep that lost its board is dropped instead of committing",()=>{
    const h=host();h.spec.call(ROW,CALL);
    const version=h.store.Version();
    h.api.state().tool="erase";
    const surface=h.surface();
    surface.onPointerDown({button:"left",x:100,y:215});
    surface.onPointerMove({x:700,y:215});
    h.api.state().drag.board="project:/other";
    surface.onPointerUp({x:700,y:215});
    a.equal(h.store.Version(),version);
    a.equal(h.api.state().drag,null);
    a.equal(h.api.state().doc.length,4);
});


test("losing focus cancels a sweep without writing (FocusChanged mock)",()=>{
    const h=host();h.spec.call(ROW,CALL);
    const doc=JSON.stringify(h.api.state().doc), version=h.store.Version();
    h.api.state().tool="erase";
    const surface=h.surface();
    surface.onPointerDown({button:"left",x:100,y:215});
    surface.onPointerMove({x:700,y:215});
    a.ok(h.api.state().drag);
    h.focus.cb(true);
    a.ok(h.api.state().drag);
    h.focus.cb(false);
    a.equal(h.api.state().drag,null);
    a.equal(JSON.stringify(h.api.state().doc),doc);
    a.equal(h.store.Version(),version);
    surface.onPointerUp({button:"left",x:700,y:215});
    a.equal(h.store.Version(),version);
});

test("a right-button release during a sweep never commits; the left release still can",()=>{
    const h=host();h.spec.call(ROW,CALL);
    const doc=JSON.stringify(h.api.state().doc), version=h.store.Version();
    h.api.state().tool="erase";
    const surface=h.surface();
    surface.onPointerDown({button:"left",x:100,y:215});
    surface.onPointerMove({x:700,y:215});
    surface.onPointerUp({button:"right",x:700,y:215});
    a.ok(h.api.state().drag);
    a.equal(JSON.stringify(h.api.state().doc),doc);
    a.equal(h.store.Version(),version);
    surface.onPointerUp({button:"left",x:700,y:215});
    a.equal(h.api.state().doc.length,1);
    a.equal(h.store.Version(),version+1);
});

test("a session mismatch during a sweep aborts it before Store",()=>{
    const h=host();h.spec.call(ROW,CALL);
    const doc=JSON.stringify(h.api.state().doc), version=h.store.Version();
    h.api.state().tool="erase";
    const surface=h.surface();
    surface.onPointerDown({button:"left",x:100,y:215});
    surface.onPointerMove({x:700,y:215});
    h.api.state().drag.session="ses_other";
    surface.onPointerUp({button:"left",x:700,y:215});
    a.equal(h.api.state().drag,null);
    a.equal(JSON.stringify(h.api.state().doc),doc);
    a.equal(h.store.Version(),version);
});

test("a server switch during a sweep aborts it before Store",()=>{
    const h=host();h.spec.call(ROW,CALL);
    const doc=JSON.stringify(h.api.state().doc), version=h.store.Version();
    h.api.state().tool="erase";
    const surface=h.surface();
    surface.onPointerDown({button:"left",x:100,y:215});
    surface.onPointerMove({x:700,y:215});
    h.server.key="remote";
    surface.onPointerUp({button:"left",x:700,y:215});
    a.equal(h.api.state().drag,null);
    a.equal(JSON.stringify(h.api.state().doc),doc);
    a.equal(h.store.Version(),version);
});

test("a camera change during a sweep drops it before the pan/zoom lands",()=>{
    const h=host();h.spec.call(ROW,CALL);
    const doc=JSON.stringify(h.api.state().doc), version=h.store.Version(), zoom=h.api.state().zoom, cam=h.api.state().y;
    h.api.state().tool="erase";
    const surface=h.surface();
    surface.onPointerDown({button:"left",x:100,y:215});
    surface.onPointerMove({x:700,y:215});
    surface.onScroll({precise:true,dx:0,dy:-30,x:400,y:215});
    a.equal(h.api.state().drag,null);
    a.notEqual(h.api.state().y,cam);a.equal(h.api.state().zoom,zoom);
    a.equal(JSON.stringify(h.api.state().doc),doc);
    a.equal(h.store.Version(),version);
    surface.onPointerUp({button:"left",x:700,y:215});
    a.equal(h.store.Version(),version);
});
test("canvas_draw is refused while an erase sweep is in progress",()=>{
    const h=host();h.spec.call(ROW,CALL);
    const version=h.store.Version();
    h.api.state().tool="erase";
    const surface=h.surface();
    surface.onPointerDown({button:"left",x:100,y:215});
    surface.onPointerMove({x:700,y:215});
    a.throws(()=>h.spec.call(FACE,CALL),/manual gesture/);
    a.equal(h.store.Version(),version);
    a.equal(h.api.state().doc.length,4);
    a.ok(h.api.state().drag.hit.size>0);
});


test("Ctrl/Cmd/Alt wheel zooms at the pointer, a horizontal one does nothing, and none of them writes",()=>{
    const h=host();h.spec.call(ROW,CALL);
    const s=h.surface(),z0=h.api.state().zoom,x0=h.api.state().x,y0=h.api.state().y;
    const doc=JSON.stringify(h.api.state().doc),version=h.store.Version(),past=h.api.state().past.length;
    s.onScroll({ctrl:true,mod:true,dx:6,dy:0,x:400,y:200});
    a.equal(h.api.state().zoom,z0);
    a.equal(h.api.state().x,x0);a.equal(h.api.state().y,y0);
    const under=()=>{const st=h.api.state();return [(400-st.x)/st.zoom,(200-st.y)/st.zoom];},p0=under();
    for(const mod of [{ctrl:true,mod:true},{mod:true},{meta:true},{alt:true}]){
        const before=h.api.state().zoom;
        s.onScroll({...mod,dy:-40,x:400,y:200});a.ok(h.api.state().zoom>before);
        under().forEach((v,i)=>a.ok(Math.abs(v-p0[i])<1e-6));
        s.onScroll({...mod,dy:40,x:400,y:200});a.ok(Math.abs(h.api.state().zoom-before)<1e-9);
    }
    a.equal(JSON.stringify(h.api.state().doc),doc);
    a.equal(h.api.state().past.length,past);
    a.equal(h.store.Version(),version);
});

test("a plain wheel still pans without zoom",()=>{
    const h=host(),s=h.surface(),z=h.api.state().zoom;
    s.onScroll({precise:false,dx:0,dy:-40,x:400,y:200});
    a.equal(h.api.state().zoom,z);
    a.notEqual(h.api.state().y,0);
});

test("a held middle button pans temporarily like Mano and never edits or changes the tool",()=>{
    const h=host();h.spec.call(FACE,CALL);
    const st=h.api.state(),s=h.surface();
    const x=st.x,y=st.y,tool=st.tool,sel=st.sel,doc=JSON.stringify(st.doc),past=st.past.length,version=h.store.Version();
    // The press is over a shape: it must still pan, not select or draw.
    s.onPointerDown({button:"middle",x:400,y:300});
    s.onPointerMove({button:"middle",x:450,y:340});
    a.equal(st.tool,tool);a.equal(st.sel,sel);a.equal(JSON.stringify(st.doc),doc);
    a.equal(st.past.length,past);a.equal(h.store.Version(),version);
    a.equal(st.x,x+50);a.equal(st.y,y+40);
    s.onPointerUp({button:"middle",x:450,y:340});
    a.equal(st.drag,null);
    // The pen is still the tool: the next left drag draws and commits one object.
    s.onPointerDown({button:"left",x:600,y:300});
    s.onPointerMove({x:650,y:330});
    s.onPointerUp({button:"left",x:650,y:330});
    a.equal(st.doc.length,5);
    a.equal(st.past.length,past+1);
});

test("a middle pan works on a locked board and leaves every write refused",()=>{
    const h=host();h.spec.call(FACE,CALL);
    h.locks.Set(h.key,true);h.panel.render(h.view,h.props);
    const st=h.api.state(),s=h.surface();
    const doc=JSON.stringify(st.doc),past=st.past.length,version=h.store.Version();
    a.equal(st.tool,"hand");
    s.onPointerDown({button:"middle",x:200,y:200});
    s.onPointerMove({x:240,y:230});
    s.onPointerUp({button:"middle",x:240,y:230});
    a.equal(st.tool,"hand");a.equal(st.x,40);a.equal(st.y,30);
    s.onPointerDown({button:"left",x:400,y:300});
    s.onPointerUp({button:"left",x:400,y:300});
    a.equal(JSON.stringify(st.doc),doc);a.equal(st.past.length,past);a.equal(h.store.Version(),version);
});

test("a middle release reported as button none still ends the temporary Mano",()=>{
    const h=host(),st=h.api.state(),s=h.surface(),x=st.x,y=st.y;
    s.onPointerDown({button:"middle",x:400,y:300});
    s.onPointerMove({x:440,y:330});
    s.onPointerUp({button:"none",x:440,y:330});
    a.equal(st.x,x+40);a.equal(st.y,y+30);
    s.onPointerMove({x:500,y:400});
    a.equal(st.x,x+40);a.equal(st.y,y+30);
    // The next left press is a normal edit, not a stuck middle gesture.
    s.onPointerDown({button:"left",x:600,y:300});
    a.notEqual(st.drag,null);
    s.onPointerUp({button:"left",x:600,y:300});
});

test("right, back and forward never start the temporary Mano or move the view",()=>{
    const h=host(),st=h.api.state(),s=h.surface(),x=st.x,y=st.y;
    for(const button of ["right","back","forward"]){
        s.onPointerDown({button,x:900,y:400});
        s.onPointerMove({x:940,y:430});
        a.equal(st.x,x,button);a.equal(st.y,y,button);
        s.onPointerUp({button,x:940,y:430});
        a.equal(st.drag,null,button);
    }
});

test("a middle press never feeds or finishes an open left-button gesture",()=>{
    const h=host(),st=h.api.state(),s=h.surface();
    s.onPointerDown({button:"left",x:400,y:300});
    s.onPointerMove({x:450,y:330});
    const preview=JSON.stringify(st.drag),x=st.x,y=st.y;
    s.onPointerDown({button:"middle",x:500,y:200});
    s.onPointerMove({x:550,y:250});
    a.equal(st.x,x);a.equal(st.y,y);a.equal(JSON.stringify(st.drag),preview);
    s.onPointerUp({button:"middle",x:550,y:250});
    a.ok(st.drag);a.equal(st.doc.length,0);
    s.onPointerUp({button:"left",x:450,y:330});
    a.equal(st.doc.length,1);
});

// ------------------------------------------------------------------- lock --
test("the production board lock blocks canvas_draw at call time and writes no drawings",()=>{
    const h=host();
    a.equal(h.api.locked(),false);
    a.equal(h.world.locks.size,0);
    const version=h.store.Version(), doc=JSON.stringify(h.adds.doc);
    h.locks.Set(h.key,true);                       // the panel button (or another window) locks
    a.equal(h.api.locked(),true);
    a.throws(()=>h.spec.call(FACE,CALL),/locked/);
    a.equal(h.store.Version(),version);            // nothing persisted in drawings
    a.equal(JSON.stringify(h.adds.doc),doc);
    h.locks.Set(h.key,false);
    const r=h.spec.call(FACE,CALL);
    a.equal(r.ok,true);a.equal(r.total,4);
});

test("a locked board reopens read-only from the Store and keeps its saved ink",()=>{
    const w=makeWorld();
    const first=host({world:w});
    first.spec.call(FACE,CALL);
    first.locks.Set(first.key,true);
    const second=host({world:w});                  // a new window on the same board
    a.equal(second.api.locked(),true);
    a.equal(second.api.state().doc.length,4);      // the drawing is still there
    a.equal(second.api.state().tool,"hand");       // the transition parks the tool on Mano
    a.throws(()=>second.spec.call(FACE,CALL),/locked/);
    second.locks.Set(second.key,false);
    a.equal(second.spec.call(FACE,CALL).total,8);  // unlock keeps the four old shapes
});

test("another project keeps its own lock and its own ink",()=>{
    const w=makeWorld();
    const first=host({world:w,directory:"/a"});
    const second=host({world:w,directory:"/b"});
    first.locks.Set(first.key,true);
    a.equal(first.api.locked(),true);
    a.equal(second.api.locked(),false);
    const r=second.spec.call(FACE,{sessionId:"ses_a",directory:"/b"});
    a.equal(r.ok,true);a.equal(r.total,4);
    a.equal(w.docs.get("project:/b").length,4);
    a.equal(w.docs.get("project:/a"),undefined);
    a.throws(()=>first.spec.call(FACE,{sessionId:"ses_a",directory:"/a"}),/locked/);
    a.equal(w.docs.get("project:/a"),undefined);
});

test("an external lock mid-gesture cancels the preview before any Store write",()=>{
    const h=host(),s=h.surface();
    h.api.state().tool="pen";
    s.onPointerDown({button:"left",x:100,y:100});
    s.onPointerMove({x:160,y:130});
    a.ok(h.api.state().drag);
    h.locks.Set(h.key,true);                       // no re-render: the gate must read the Store
    s.onPointerMove({x:200,y:160});
    a.equal(h.api.state().drag,null);
    s.onPointerUp({button:"left",x:200,y:160});
    a.equal(h.api.state().doc.length,0);
    a.equal(h.store.Version(),0);
    a.equal(h.api.state().past.length,0);
});

test("the lock subscription refreshes only this board on this server",()=>{
    const h=host();
    const before=h.adds.fires;
    h.locks.Set("project:/other",true);
    a.equal(h.adds.fires,before);                  // another board's lock does not repaint this one
    h.locks.Set(h.key,true);
    a.ok(h.adds.fires>before);                     // this board's lock does
    h.server.key="remote";
    const after=h.adds.fires;
    h.locks.Set(h.key,false);
    a.equal(h.adds.fires,after);                   // a server switch invalidates the subscription target
});

test("the agent tool and its controller expose no lock input or unlock path",()=>{
    const h=host();
    a.equal(h.spec.inputSchema.properties.lock,undefined);
    a.equal(typeof h.api.locked,"function");
    a.equal(typeof h.api.unlock,"undefined");
    a.equal(typeof h.api.toggleLock,"undefined");
    a.equal(typeof h.spec.call,"function");
    a.equal(h.spec.call.lock,undefined);
});

test("optional style fields survive the board Store and a new window",()=>{
    const w=makeWorld();
    w.docs.set(m.key("/a","ses_a"),[
        {type:"pen",p:[[10,10],[40,20]],ink:"#e6a5cc",fill:"none",width:6,opacity:1,penMode:"fountain"},
        {type:"line",p:[[10,50],[100,50]],ink:"#97c9bc",fill:"none",width:3,opacity:1,lineStyle:"dashed"},
        {type:"rect",p:[[10,70],[110,70],[110,110],[10,110]],ink:"#f7edde",fill:"#69435e",width:3,opacity:1,fillStyle:"hatch"},
    ]);
    const h=host({world:w});
    a.deepEqual(h.api.state().doc.map(o=>({penMode:o.penMode,lineStyle:o.lineStyle,fillStyle:o.fillStyle})),[
        {penMode:"fountain",lineStyle:undefined,fillStyle:undefined},
        {penMode:undefined,lineStyle:"dashed",fillStyle:undefined},
        {penMode:undefined,lineStyle:undefined,fillStyle:"hatch"},
    ]);
    a.equal(w.docs.get(h.key).length,3);
});

test("a call for a chat that is not on screen is saved, unless its board is locked",async()=>{
    const h=host({sessions:{Routed:()=>({id:"ses_z",directory:"/z"}),Get:id=>id==="ses_n"?{id,directory:"/n"}:null}});
    const call={sessionId:"ses_n",directory:"/n"},key=m.key("/n","ses_n");
    const r=await h.spec.call(FACE,call);
    a.equal(r.ok,true);a.equal(r.onScreen,false);a.equal(h.world.docs.get(key).length,4);a.equal(h.adds.doc.length,0);
    h.locks.Set(key,true);
    await a.rejects(h.spec.call(FACE,call),/locked/);a.equal(h.world.docs.get(key).length,4);
});
