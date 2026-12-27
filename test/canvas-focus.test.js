// Dedicated Canvas focus contract: every explicit action that leaves the person on the canvas
// puts the keyboard back on the paper (best effort); a render, a paper press, a blur, a lock,
// an image picker, a menu toggle or a panel change never does. Real Rune is covered by
// test/canvas-focus-host.py.
const test=require("node:test"), a=require("node:assert/strict"), Module=require("node:module");
const timers=[];
global.task={defer:f=>{f();return {};},delay:(sec,f)=>{timers.push({sec,f});return {};}};
const flush=()=>{while(timers.length)timers.shift().f();};
const ui=new Proxy({}, {get:(_,k)=>k==="hex"?(c=>c):((p,children)=>({p,children:Array.isArray(children)?children:[]}))});
const plugin={defineWindow:o=>o};
const load=Module._load;
Module._load=function(request){
    if(request==="@opencode/plugin")return plugin;
    if(request==="@opencode/ui")return ui;
    return load.apply(this,arguments);
};
const create=require("../plugin/window");
require("../plugin/ink"); Module._load=load;
const m=require("../plugin/model"), T=require("../plugin/text");

function signal(){
    const fns=[];
    return {Connect(f){fns.push(f);return {Disconnect(){const i=fns.indexOf(f);if(i>=0)fns.splice(i,1);}};},fire(...args){for(const f of [...fns])f(...args);}};
}
function editor(){
    const ed={v:"",focused:false,focusCalls:0,
        Changed:signal(),Submitted:signal(),FocusChanged:signal(),KeyPressed:signal(),
        Text(){return this.v;},SetText(t){this.v=t;this.Changed.fire(t);},
        Focus(){this.focusCalls++;if(!this.focused){this.focused=true;this.FocusChanged.fire(true);}},
        Blur(){if(this.focused){this.focused=false;this.FocusChanged.fire(false);}},
        Focused(){return this.focused;},SelectAll(){},
        type(t){this.v=t;this.Changed.fire(t);},
        enter(){this.Submitted.fire(this.v);},
        escape(){this.KeyPressed.fire("Escape");},
        leave(){this.Blur();}};
    return ed;
}
function host(opts={}){
    const docs=new Map(), locks=new Map(), editors=[], focusCalls=[];
    let version=0, lockVersion=0, panel=null, visible="visible", serverKey=opts.server||"local", currentSession=opts.sessionId||"s", currentDirectory=opts.directory||"/a";
    const baseDirectory=opts.directory||"/a";
    const store={Get:id=>docs.get(id)||[],Set:(id,v)=>{docs.set(id,v);version++;},Version:()=>version};
    const lockStore={
        Get:id=>locks.get(id)||false,
        Set:(id,v)=>{locks.set(id,v);lockVersion++;},
        Version:()=>lockVersion,
        Changed:{Connect(){return {Connected:true,Disconnect(){}};}},
    };
    const services={
        Layout:opts.noFocus?{OpenPanel(){},PanelState:(id,s)=>s===currentSession&&currentDirectory===baseDirectory?visible:"closed"}
            :{OpenPanel(){},PanelState:(id,s)=>s===currentSession&&currentDirectory===baseDirectory?visible:"closed",Focus(key){focusCalls.push(key);}},
        Images:{FromSvg:s=>s,State:()=>({status:"loaded"}),Release(){}},
        Servers:{Current:()=>serverKey},
        Store:{SessionValue:name=>name==="canvasLocks"?lockStore:store},
        Theme:{IsDark:()=>true,Changed:{Connect(){return {}}}},
    };
    if(opts.workspace)services.Workspace={PickFileAsync:async()=>null};
    const ctx={GetService:n=>services[n],CreateSignal:()=>({Fire(){}}),
        CreateEditor:()=>{const ed=editor();editors.push(ed);return ed;},
        AddMcpTool:()=>({}),AddMenuItem(){},AddCommand(){},AddPanel:v=>{panel=v;},FocusChanged:{Connect(){return {}}}};
    const api=create(ctx,opts.production?undefined:{locked:()=>!!locks.get("ui"),onToggleLock(){locks.set("ui",!locks.get("ui"));}});
    const view={Memo:(key,version,build)=>build(),Handler:f=>f};
    let size={width:opts.width||720,height:opts.height||700,sessionId:opts.sessionId||"s",directory:opts.directory||"/a"};
    function render(){
        const tree=panel.render(view,size),keys={};
        (function visit(t){if(!t||typeof t!=="object")return;
            if(t.p){if(t.p.key)keys[t.p.key]=t.p;}
            (t.children||[]).forEach(visit);})(tree);
        keys.__tree=tree;return keys;
    }
    render();
    return {api,render,size,focusCalls,store,locks,textEd:editors[0],noteEd:editors[1],
        drawingsVersion:()=>version,
        setSize(v){size={...size,...v};},
        setVisible(v){visible=v;},
        setServer(v){serverKey=v;},
        setRoute(v,dir=baseDirectory){currentSession=v;currentDirectory=dir;},
        close(){panel.onClose();},
        st:()=>{if(!api.state())render();return api.state();},
        draw(items){const s=this.st();m.commit(s,s.doc.concat(items));this.render();}};
}
const press=(h,x=300,y=200)=>{h.render().paper.onPointerDown({x,y,button:"left"});h.render();};
const release=(h,x=300,y=200)=>{h.render().paper.onPointerUp({x,y,button:"left"});h.render();};
const pick=(h,id)=>{h.render()["tool-"+id].onPress();};
const note=(h,text,x=300,y=200)=>{pick(h,"text");press(h,x,y);h.textEd.type(text);h.textEd.enter();};
const rect=(x,y,w,hh)=>({type:"rect",p:[[x,y],[x+w,y+hh]],ink:"#e6a5cc",fill:"none",width:3,opacity:1});

test("a tool press returns focus to paper; a render alone never does",()=>{
    const h=host();
    a.deepEqual(h.focusCalls,[],"the first render asks for no focus");
    h.render();
    h.render()["tool-pen"].onPress();
    a.deepEqual(h.focusCalls,["paper"]);
    h.render();
    a.deepEqual(h.focusCalls,["paper"],"a repaint alone does not move focus");
});
test("a paper press keeps its own focus and never asks the layout",()=>{
    const h=host();
    h.render().paper.onPointerDown({x:300,y:200,button:"left"});
    h.render();
    a.deepEqual(h.focusCalls,[]);
});
test("history, delete and deselect return focus",()=>{
    const h=host();
    h.draw([rect(100,100,40,30)]);
    h.focusCalls.length=0;
    h.render()["undo"].onPress();
    a.deepEqual(h.focusCalls,["paper"]);
    h.focusCalls.length=0;
    h.render()["redo"].onPress();
    a.deepEqual(h.focusCalls,["paper"]);
    m.selectOnly(h.api.state(),0);h.render();
    h.focusCalls.length=0;
    h.render()["delete"].onPress();
    a.deepEqual(h.focusCalls,["paper"]);
    h.draw([rect(100,100,40,30)]);
    m.selectOnly(h.api.state(),0);h.render();
    h.focusCalls.length=0;
    h.render()["deselect"].onPress();
    a.deepEqual(h.focusCalls,["paper"]);
});
test("a style confirmation and explicit zoom return focus; opening the inspector or more does not",()=>{
    const h=host();
    h.focusCalls.length=0;
    h.render()["style-toggle"].onPress();
    a.deepEqual(h.focusCalls,[],"closing the inspector is not an action on the board");
    h.render()["style-toggle"].onPress();
    a.deepEqual(h.focusCalls,[]);
    h.render()["pick-ink-1"].onPress();
    a.deepEqual(h.focusCalls,["paper"]);
    h.focusCalls.length=0;
    h.draw([rect(100,100,40,30)]);
    m.selectOnly(h.api.state(),0);h.render();
    h.render()["pick-ink-1"].onPress();
    a.deepEqual(h.focusCalls,["paper"],"a selected object's style still returns to the paper");
    h.focusCalls.length=0;
    h.render()["zoom-in"].onPress();
    h.render()["zoom-out"].onPress();
    h.render()["zoom-reset"].onPress();
    a.deepEqual(h.focusCalls,["paper","paper","paper"]);

    const n=host({width:350});
    n.focusCalls.length=0;
    n.render()["more"].onPress();
    a.deepEqual(n.focusCalls,[],"opening the overflow menu keeps its focus");
    n.render()["tool-rect"].onPress();
    a.deepEqual(n.focusCalls,["paper"],"a tool chosen from the menu returns to the paper");
});
test("Enter, Aceptar and Escape close the editor and return focus; a blur does not",()=>{
    const h=host();
    pick(h,"text");
    h.focusCalls.length=0;
    press(h);
    a.deepEqual(h.focusCalls,[],"opening the editor asks no layout focus");
    h.render();
    a.deepEqual(h.focusCalls,[],"a render with the editor open asks no focus");
    h.textEd.type("Hola");
    h.textEd.enter();
    a.deepEqual(h.focusCalls,["paper"],"Enter returns to the paper");

    pick(h,"text");h.focusCalls.length=0;press(h);h.textEd.type("Otra");
    h.render()["edit-accept"].onPress();
    a.deepEqual(h.focusCalls,["paper"],"Aceptar returns to the paper");

    pick(h,"text");h.focusCalls.length=0;press(h);h.textEd.type("Cancelar");
    h.textEd.escape();
    a.deepEqual(h.focusCalls,["paper"],"Escape returns to the paper");

    pick(h,"text");h.focusCalls.length=0;press(h);h.textEd.type("Se va");
    h.textEd.leave();flush();
    a.deepEqual(h.focusCalls,[],"a blur to the chat does not pull focus back");
    a.equal(h.api.editing(),null);
});
test("stale Aceptar/Cancelar from draft A never close or write draft B",()=>{
    const h=host();
    pick(h,"text");press(h,300,200);h.textEd.type("A");
    const acceptA=h.render()["edit-accept"], cancelA=h.render()["edit-cancel"], submitA=h.render()["edit-text"].onSubmit;
    h.textEd.enter();                                   // A closes and writes
    const v=h.drawingsVersion();
    a.equal(h.api.state().doc.length,1);
    pick(h,"text");press(h,400,300);h.textEd.type("B");
    a.equal(h.api.editing().kind,"text");
    a.equal(h.textEd.Text(),"B");
    h.focusCalls.length=0;

    acceptA.onPress();                                  // stale A, B stays open and untouched
    a.equal(h.textEd.Text(),"B","A's accept does not clear B");
    a.ok(h.api.editing(),"B is still open");
    a.equal(h.api.state().doc.length,1,"A's accept writes no B");
    a.equal(h.drawingsVersion(),v,"A's accept writes nothing");
    a.deepEqual(h.focusCalls,[],"A's accept asks no focus");

    cancelA.onPress();                                  // stale A, B stays open and untouched
    a.equal(h.textEd.Text(),"B","A's cancel does not clear B");
    a.ok(h.api.editing(),"B is still open after A's cancel");
    a.equal(h.api.state().doc.length,1);
    a.equal(h.drawingsVersion(),v);
    a.deepEqual(h.focusCalls,[]);

    submitA();                                           // stale field Enter, same owner rule
    a.equal(h.textEd.Text(),"B","A's field submit does not clear B");
    a.ok(h.api.editing(),"B is still open after A's field submit");
    a.equal(h.api.state().doc.length,1);
    a.equal(h.drawingsVersion(),v);
    a.deepEqual(h.focusCalls,[]);

    h.render()["edit-accept"].onPress();                // B's own button still works
    a.equal(h.api.state().doc.length,2);
    a.equal(h.api.editing(),null);
    a.deepEqual(h.focusCalls,["paper"]);
});
test("a lock or a panel change keeps focus; a missing Layout.Focus is harmless",()=>{
    const h=host();
    h.focusCalls.length=0;
    h.render()["lock"].onPress();
    a.deepEqual(h.focusCalls,[],"locking does not move focus");
    const e=host();
    pick(e,"text");press(e);e.textEd.type("borrador");
    e.focusCalls.length=0;
    e.render()["lock"].onPress();
    a.deepEqual(e.focusCalls,[],"a lock that drops an editor does not move focus");
    a.equal(e.api.editing(),null);
    h.setSize({sessionId:"s2"});
    h.render();
    a.deepEqual(h.focusCalls,[],"switching panels does not move focus");

    const n=host({noFocus:true});
    n.render()["tool-pen"].onPress();
    a.equal(n.api.state().tool,"pen","the tool still changes without Layout.Focus");
});
test("a late submit after lock, hidden/closed panel, server/session/directory change never focuses or writes",()=>{
    const late=h=>{pick(h,"text");press(h);h.textEd.type("Tarde");};
    let h=host();
    late(h);h.setVisible("selected");h.focusCalls.length=0;h.textEd.enter();
    a.deepEqual(h.focusCalls,[],"a submit into a hidden panel asks no focus");
    a.equal(h.api.state().doc.length,0);a.equal(h.drawingsVersion(),0);a.equal(h.api.editing(),null);

    h=host();
    late(h);h.close();h.focusCalls.length=0;h.textEd.enter();
    a.deepEqual(h.focusCalls,[],"a submit into a closed panel asks no focus");
    a.equal(h.api.state().doc.length,0);a.equal(h.drawingsVersion(),0);a.equal(h.api.editing(),null);

    h=host();
    late(h);h.locks.set("ui",true);h.focusCalls.length=0;h.textEd.enter();
    a.deepEqual(h.focusCalls,[],"a submit after lock asks no focus");
    a.equal(h.api.state().doc.length,0);a.equal(h.drawingsVersion(),0);a.equal(h.api.editing(),null);

    h=host();
    late(h);h.setServer("otro");h.focusCalls.length=0;h.textEd.enter();
    a.deepEqual(h.focusCalls,[],"a submit after a server change asks no focus");
    a.equal(h.api.state().doc.length,0);a.equal(h.drawingsVersion(),0);a.equal(h.api.editing(),null);

    h=host();
    late(h);h.setRoute("s2");h.focusCalls.length=0;h.textEd.enter();
    a.deepEqual(h.focusCalls,[],"a submit after a session/board change asks no focus");
    a.equal(h.api.state().doc.length,0);a.equal(h.drawingsVersion(),0);a.equal(h.api.editing(),null);

    h=host();
    late(h);h.setRoute("s","/b");h.focusCalls.length=0;h.textEd.enter();
    a.deepEqual(h.focusCalls,[],"a submit after a directory change asks no focus");
    a.equal(h.api.state().doc.length,0);a.equal(h.drawingsVersion(),0);a.equal(h.api.editing(),null);
});
test("text size buttons return focus; disabled or no-op controls do not",()=>{
    const h=host();
    note(h,"Hola");
    pick(h,"select");press(h,310,196);release(h,310,196);
    const s=h.api.state(), before=T.size(s.doc[0]);
    h.focusCalls.length=0;
    h.render()["text-larger"].onPress();
    a.ok(T.size(s.doc[0])>before);
    a.deepEqual(h.focusCalls,["paper"],"Agrandar returns to the paper");
    const up=T.size(s.doc[0]);
    h.focusCalls.length=0;
    h.render()["text-smaller"].onPress();
    a.ok(T.size(s.doc[0])<up);
    a.deepEqual(h.focusCalls,["paper"],"Reducir returns to the paper");

    m.text.resize(s,0,T.MAX);h.render();
    h.focusCalls.length=0;
    const max=h.render();
    a.equal(max["text-larger"].disabled,true);
    a.equal(max["text-larger"].onPress,undefined,"a disabled control has no action");
    a.deepEqual(h.focusCalls,[],"a no-op at the maximum steals no focus");

    m.text.resize(s,0,T.MIN);h.render();
    h.focusCalls.length=0;
    const min=h.render();
    a.equal(min["text-smaller"].disabled,true);
    a.equal(min["text-smaller"].onPress,undefined);
    a.deepEqual(h.focusCalls,[],"a no-op at the minimum steals no focus");
});
test("the image picker does not take focus back",async()=>{
    const h=host({workspace:true});
    h.focusCalls.length=0;
    h.render()["image"].onPress();
    await Promise.resolve();await Promise.resolve();await Promise.resolve();
    a.deepEqual(h.focusCalls,[]);
});
