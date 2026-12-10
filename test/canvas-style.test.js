const test=require("node:test"), a=require("node:assert/strict");
const S=require("../plugin/canvas-style");
const createLock=require("../plugin/canvas-lock");

// ------------------------------------------------------------------- style --
test("the style defaults keep the 0.4.0 look; the new fields are optional",()=>{
    a.deepEqual(S.DEFAULTS,{ink:"#e6a5cc",fill:"none",width:3,opacity:1,penMode:"monoline",lineStyle:"solid",fillStyle:"solid"});
    a.deepEqual(S.PEN_MODES.map(v=>v[0]),["monoline","pen","fountain"]);
    a.deepEqual(S.LINE_STYLES.map(v=>v[0]),["solid","dashed","dotted"]);
    a.deepEqual(S.FILL_STYLES.map(v=>v[0]),["solid","soft","hatch"]);
});

test("supports() and shapeStyle() keep each attribute with its own type",()=>{
    for(const key of ["ink","opacity","width"]) for(const type of ["pen","line","arrow","rect","ellipse","text"]) a.ok(S.supports(type,key));
    for(const type of ["pen","line","arrow","text"]){a.ok(!S.supports(type,"fill"));a.ok(!S.supports(type,"fillStyle"));}
    for(const type of ["rect","ellipse"]){a.ok(S.supports(type,"fill"));a.ok(S.supports(type,"fillStyle"));}
    a.ok(S.supports("pen","penMode"));a.ok(!S.supports("line","penMode"));
    a.ok(S.supports("line","lineStyle"));a.ok(S.supports("arrow","lineStyle"));a.ok(!S.supports("pen","lineStyle"));
    const style={ink:"#97c9bc",width:6,opacity:.65,fill:"#3b635d",fillStyle:"soft",penMode:"fountain",lineStyle:"dashed"};
    a.deepEqual(S.shapeStyle("pen",style),{ink:"#97c9bc",width:6,opacity:.65,penMode:"fountain"});
    a.deepEqual(S.shapeStyle("line",style),{ink:"#97c9bc",width:6,opacity:.65,lineStyle:"dashed"});
    a.deepEqual(S.shapeStyle("rect",style),{ink:"#97c9bc",width:6,opacity:.65,fill:"#3b635d",fillStyle:"soft"});
    a.deepEqual(S.shapeStyle("text",style),{ink:"#97c9bc",width:6,opacity:.65});
});

test("value() treats a missing optional field as its default, for old documents",()=>{
    a.equal(S.value({},"penMode"),"monoline");
    a.equal(S.value({},"lineStyle"),"solid");
    a.equal(S.value({},"fillStyle"),"solid");
    a.equal(S.value({penMode:"fountain"},"penMode"),"fountain");
});

// -------------------------------------------------------------------- lock --
function fakeStore(){
    const map=new Map(), listeners=new Set();
    let version=0;
    return {
        map,
        Get:id=>map.get(id)||false,
        Set:(id,value)=>{map.set(id,value);version++;for(const fn of [...listeners])fn(id,value);},
        Version:()=>version,
        Changed:{Connect(fn){listeners.add(fn);return {Connected:true,Disconnect(){listeners.delete(fn);}};}},
    };
}
function fakeCtx(store){
    let calls=0;
    return {calls:()=>calls,GetService(name){
        if(name!=="Store") throw new Error("unexpected service "+name);
        return {SessionValue:(name,def)=>{calls++;a.equal(name,"canvasLocks");a.equal(def,false);return store;}};
    }};
}
function board(){
    return {open:true,key:"project:/a",sessionId:"ses_a",directory:"/a",server:"local",renderedServer:"local"};
}

test("the production lock is lazy, per board, and refreshes only its own board",()=>{
    const store=fakeStore(), ctx=fakeCtx(store), b=board();
    let refreshes=0;
    const lock=createLock(ctx,undefined,()=>b,()=>{refreshes++;});
    a.equal(ctx.calls(),0);                         // no SessionValue during setup
    a.equal(lock.available(),true);
    a.equal(ctx.calls(),1);
    a.equal(lock.value(),false);
    lock.toggle();
    a.equal(store.map.get("project:/a"),true);
    a.equal(lock.value(),true);
    store.Set("project:/b",true);
    a.equal(refreshes,1);                           // the unrelated board did not refresh
    store.Set("project:/a",false);
    a.equal(refreshes,2);                           // this board did
    a.equal(lock.value(),false);
    store.Set("project:/b",false);
    a.equal(refreshes,2);
});

test("an explicit toggle target follows the button's visible intent",()=>{
    const store=fakeStore(), ctx=fakeCtx(store), b=board();
    const lock=createLock(ctx,undefined,()=>b,()=>{});
    lock.toggle(true);a.equal(store.map.get("project:/a"),true);
    lock.toggle(true);a.equal(store.map.get("project:/a"),true);   // same target, never a flip
    lock.toggle(false);a.equal(store.map.get("project:/a"),false);
});

test("a stale window never writes another board or server",()=>{
    const store=fakeStore(), ctx=fakeCtx(store), b=board();
    const lock=createLock(ctx,undefined,()=>b,()=>{});
    lock.available();
    b.server="remote";
    lock.toggle();
    a.equal(store.map.size,0);                      // server changed since the render
    b.server="local";b.directory="/b";
    lock.toggle();
    a.equal(store.map.size,0);                      // key and directory no longer agree
    b.directory="/a";b.key="project:/b";
    lock.toggle();
    a.equal(store.map.size,0);                      // the event belongs to another board
});

test("a host that refuses the undeclared store still gets a working in-memory lock",()=>{
    const b=board();
    let calls=0;
    const ctx={GetService(){return {SessionValue(){calls++;throw new Error("undeclared store");}};}};
    const lock=createLock(ctx,undefined,()=>b,()=>{});
    a.equal(lock.available(),true);
    a.equal(calls,1);
    a.equal(lock.value(),false);
    a.equal(lock.persistent,false);
    lock.toggle(true);a.equal(lock.value(),true);
    lock.toggle();a.equal(lock.value(),false);
    const other=board();
    const perBoard=createLock(ctx,undefined,()=>other,()=>{});
    perBoard.available();perBoard.toggle(true);
    a.equal(perBoard.value(),true);
    other.key="project:/b";a.equal(perBoard.value(),false);
    other.key="project:/a";a.equal(perBoard.value(),true);
});

test("lock:false removes the lock, and external options never touch the Store",()=>{
    const store=fakeStore(), ctx=fakeCtx(store);
    a.equal(createLock(ctx,{lock:false},board,()=>{}),null);
    a.equal(ctx.calls(),0);
    let external=false, toggles=0, refreshes=0;
    const lock=createLock(ctx,{locked:()=>external,onToggleLock(){external=!external;toggles++;}},board,()=>{refreshes++;});
    a.equal(lock.available(),true);a.equal(ctx.calls(),0);
    a.equal(lock.value(),false);
    lock.toggle();a.equal(toggles,1);a.equal(lock.value(),true);
    store.Set("project:/a",true);
    a.equal(refreshes,0);
    const memory=createLock(ctx,{onToggleLock(){toggles++;}},board,()=>{});
    a.equal(memory.available(),true);a.equal(ctx.calls(),0);
    a.equal(memory.value(),false);
    memory.toggle();a.equal(toggles,2);a.equal(memory.value(),true);
    memory.toggle();a.equal(memory.value(),false);
});

test("dispose() disconnects the Store subscription",()=>{
    const store=fakeStore(), ctx=fakeCtx(store), b=board();
    let refreshes=0;
    const lock=createLock(ctx,undefined,()=>b,()=>{refreshes++;});
    lock.available();store.Set("project:/a",true);
    a.equal(refreshes,1);
    lock.dispose();
    store.Set("project:/a",false);
    a.equal(refreshes,1);
});
