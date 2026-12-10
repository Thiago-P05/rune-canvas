// UI contract of the Canvas tools added on top of the model: the in-place editor for Texto and
// Nota adhesiva, the resize handle, the Lazo, the Marcador and the brush selector. The window is
// rendered exactly as the host would (a ui stub that keeps the tree) with editors that model the
// host's Editor (Focus, Undo, Changed/Submitted/FocusChanged/KeyPressed), so every exit of an
// editor can be fired in any order. Real Rune is covered by test/canvas-editor-host.py.
const test=require("node:test"), a=require("node:assert/strict"), Module=require("node:module");
const timers=[];
// The host's task library: defer runs now, delay waits for the test to flush it.
global.task={defer:f=>{f();return {};},delay:(sec,f)=>{timers.push({sec,f});return {};}};
const flush=()=>{while(timers.length)timers.shift().f();};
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
const m=require("../plugin/model"), art=require("../plugin/art"), T=require("../plugin/text");
const S=require("../plugin/canvas-style");

function signal(){
    const fns=[];
    return {Connect(f){fns.push(f);return {Disconnect(){}};},fire(...args){for(const f of [...fns])f(...args);}};
}
// An Editor like the host's: the text, the caret flag, its own undo, and the four signals.
function editor(){
    const ed={v:"",focused:false,focusCalls:0,selectAll:0,undos:0,redos:0,
        Changed:signal(),Submitted:signal(),FocusChanged:signal(),KeyPressed:signal(),
        Text(){return this.v;},
        SetText(t){this.v=t;this.Changed.fire(t);},
        Focus(){this.focusCalls++;if(!this.focused){this.focused=true;this.FocusChanged.fire(true);}},
        Blur(){if(this.focused){this.focused=false;this.FocusChanged.fire(false);}},
        Focused(){return this.focused;},
        SelectAll(){this.selectAll++;},
        Undo(){this.undos++;},Redo(){this.redos++;},
        type(t){this.v=t;this.Changed.fire(t);},                 // typing: the text changed
        enter(){this.Submitted.fire(this.v);},                    // Enter / Ctrl+Enter
        escape(){this.KeyPressed.fire("Escape");},
        leave(){this.Blur();}};
    return ed;
}
function host(opts={}){
    const svgs=[], docs=new Map(), locks=new Map(), lockListeners=new Set(), editors=[];
    const server={key:opts.server||"local"};
    let version=0, lockVersion=0, panel=null, visible="visible";
    const store={Get:id=>docs.get(id)||[],Set:(id,v)=>{docs.set(id,v);version++;},Version:()=>version};
    const lockStore={
        Get:id=>locks.get(id)||false,
        Set:(id,v)=>{if(locks.get(id)===v)return;locks.set(id,v);lockVersion++;for(const f of [...lockListeners])f(id,v);},
        Version:()=>lockVersion,
        Changed:{Connect(f){lockListeners.add(f);return {Connected:true,Disconnect(){lockListeners.delete(f);}};}},
    };
    const services={
        Layout:{OpenPanel(){},PanelState:()=>visible},
        Images:{FromSvg:s=>{svgs.push(s);return s;},State:()=>({status:"loaded"}),Release(){}},
        Servers:{Current:()=>server.key},
        Store:{SessionValue:(name)=>name==="canvasLocks"?lockStore:store},
        Theme:{IsDark:()=>opts.dark!==false,Changed:{Connect(){return {};}}},
    };
    const ctx={GetService:n=>services[n],CreateSignal:()=>({Fire(){}}),
        CreateEditor:()=>{const ed=editor();editors.push(ed);return ed;},
        AddMcpTool:()=>({}),AddCommand(){},AddPanel:v=>{panel=v;},FocusChanged:{Connect(){return {};}}};
    const api=create(ctx,opts.production?undefined:{locked:()=>!!locks.get("ui"),onToggleLock(){locks.set("ui",!locks.get("ui"));}});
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
    return {api,render,svgs,server,locks,lockStore,textEd:editors[0],noteEd:editors[1],
        drawingsVersion:()=>version,
        setSize(v){size={...size,...v};},
        setVisible(v){visible=v;},
        board:()=>svgs.filter(s=>s.includes('id="dots"')).pop(),
        samples:()=>svgs.filter(s=>s.includes('width="54" height="22"')),
        st:()=>{if(!api.state())render();return api.state();},
        close(){panel.onClose();}};
}
// The host re-renders after every handler (the controller fires its signal): the helpers do the
// same, which is what mounts an editor's field and asks it for focus.
const press=(h,x,y,extra={})=>{h.render().paper.onPointerDown({x,y,button:"left",...extra});h.render();};
const release=(h,x,y)=>{h.render().paper.onPointerUp({x,y,button:"left"});h.render();};
const move=(h,x,y)=>{h.render().paper.onPointerMove({x,y});h.render();};
const key=(h,k,extra={})=>{h.render().paper.onKeyDown({key:k,...extra});h.render();};
const pick=(h,id)=>h.render()["tool-"+id].onPress();
const rect=(x,y,w,hh)=>({type:"rect",p:[[x,y],[x+w,y+hh]],ink:"#e6a5cc",fill:"none",width:3,opacity:1});
const seed=(h,items)=>{const s=h.st();h.render();m.commit(s,s.doc.concat(items));};
const count=(text,piece)=>text.split(piece).length-1;
function note(h,text,x=300,y=200){
    pick(h,"text");press(h,x,y);h.textEd.type(text);h.textEd.enter();
}

// ----------------------------------------------------------------------- Texto --
test("Texto: a press on the paper opens the native editor there, focused, and writes nothing",()=>{
    const h=host(),v0=h.drawingsVersion();
    pick(h,"text");press(h,300,200);
    const k=h.render();
    a.ok(k["text-editor"]&&k["edit-text"],"editor card and field");
    a.ok(!k["note-text"],"the old inspector field is gone");
    a.deepEqual(h.api.editing(),{kind:"text",mode:"new",index:-1});
    a.equal(k["text-editor"].pin.left,300-14);a.equal(k["text-editor"].pin.top,200-26);   // the baseline is at the press
    a.ok(h.textEd.focusCalls>=1&&h.textEd.focused,"focus without an extra click");
    a.deepEqual(k["edit-text"].keys,["Escape"],"Escape reaches the editor's KeyPressed");
    a.equal(k["edit-text"].multiline,undefined);
    a.equal(h.st().doc.length,0);a.equal(h.drawingsVersion(),v0);a.equal(h.st().past.length,0);
    a.ok(k["edit-accept"].disabled,"nothing to accept yet");
    a.match(k["edit-text"].label,/Texto/);
});
test("Texto: Enter commits one note at the exact press point; Submitted + blur never commit twice",()=>{
    const h=host();
    pick(h,"text");press(h,300,200);
    h.textEd.type("Hola mundo");
    a.equal(h.st().doc.length,0,"typing alone writes nothing");
    h.textEd.enter();
    h.textEd.enter();h.textEd.leave();h.textEd.escape();       // late duplicates of the same draft
    const s=h.st();
    a.equal(s.doc.length,1);a.equal(s.past.length,1);a.equal(h.drawingsVersion(),1);
    a.deepEqual(s.doc[0].p,[[300,200]]);a.equal(s.doc[0].text,"Hola mundo");a.equal(s.doc[0].type,"text");
    a.equal(h.api.editing(),null);a.ok(!h.render()["text-editor"]);
    a.equal(h.textEd.Text(),"","the editor is emptied for the next draft");
    h.api.undo();a.equal(h.st().doc.length,0);
});
test("Texto: the press point is exact through pan and zoom, and a later pan keeps the document point",()=>{
    const h=host(),s=h.st();h.render();
    s.x=40;s.y=-10;s.zoom=2;
    pick(h,"text");press(h,500,300);h.textEd.type("zoom");h.textEd.enter();
    a.deepEqual(s.doc[0].p,[[230,155]]);
    pick(h,"text");press(h,500,300);h.textEd.type("pan");
    s.x=140;s.y=40;                                  // the camera moved while typing
    h.textEd.enter();
    a.ok(Math.abs(s.doc[1].p[0][0]-230)<1e-9&&Math.abs(s.doc[1].p[0][1]-155)<1e-9,s.doc[1].p);
    const k=h.render();                               // while open the card follows the document point
    a.equal(k["text-editor"],undefined);
});
test("Texto: Escape cancels, empty and blank drafts never create an entry, nothing reaches the Store",()=>{
    const h=host();
    pick(h,"text");press(h,300,200);h.textEd.type("borrador");h.textEd.escape();
    a.equal(h.api.editing(),null);a.equal(h.st().doc.length,0);a.equal(h.drawingsVersion(),0);
    press(h,300,200);h.textEd.enter();                                   // empty
    a.equal(h.api.editing(),null);a.equal(h.st().doc.length,0);
    press(h,300,200);h.textEd.type("   \n ");h.textEd.enter();           // blank
    a.equal(h.st().doc.length,0);a.equal(h.st().past.length,0);a.equal(h.drawingsVersion(),0);
    press(h,300,200);h.textEd.type("sí");h.render()["edit-cancel"].onPress();   // the Cancelar button
    a.equal(h.st().doc.length,0);
});
test("Texto: leaving the field confirms a valid draft; the blur that settles the opening press does not",()=>{
    const h=host();
    // Focus is requested on mount; a host that still blurs the field once (the press landing on
    // the paper) before it ever had focus must not close the editor.
    const ed=h.textEd, real=ed.Focus;
    ed.Focus=function(){this.focusCalls++;};              // the first attempts do not land
    pick(h,"text");press(h,300,200);
    a.equal(h.api.editing().kind,"text");
    ed.type("x");ed.FocusChanged.fire(false);             // not armed: ignored
    a.ok(h.api.editing(),"an unarmed blur is the host settling the press");
    ed.Focus=real;ed.Focus();                             // now it has focus
    a.ok(ed.focused);
    ed.type("Salí del campo");
    ed.leave();
    a.ok(h.api.editing(),"a blur waits a moment: the host blinks focus while a field mounts");
    flush();
    a.equal(h.api.editing(),null);a.equal(h.st().doc.length,1);a.equal(h.st().doc[0].text,"Salí del campo");
    // blur with an empty draft just closes
    press(h,300,260);h.textEd.leave();flush();a.equal(h.api.editing(),null);a.equal(h.st().doc.length,1);
});
test("Texto: a focus blink (true, false, true) never closes the editor or loses the draft",()=>{
    const h=host(),ed=h.textEd;
    pick(h,"text");press(h,300,200);
    ed.type("sigo acá");
    ed.leave();ed.Focus();                    // the host blinked: focus is back before the wait is over
    flush();
    a.deepEqual(h.api.editing(),{kind:"text",mode:"new",index:-1});a.equal(ed.Text(),"sigo acá");
    a.equal(h.st().doc.length,0,"nothing was written by the blink");
    ed.enter();a.equal(h.st().doc[0].text,"sigo acá");
    // a blur that stays away confirms exactly once, even when the wait is scheduled twice
    press(h,300,300);ed.type("me fui");ed.leave();ed.Focus();ed.leave();flush();flush();
    a.equal(h.api.editing(),null);a.equal(h.st().doc.length,2);a.equal(h.st().past.length,2);
});
test("Texto: a blur while the pointer is over the editor's own card is a press on its buttons",()=>{
    const h=host();
    pick(h,"text");press(h,300,200);h.textEd.type("tengo que aceptar");
    const k=h.render();
    k["text-editor"].onHover({entered:true});
    h.textEd.leave();                                          // the press on Aceptar moves focus away
    a.ok(h.api.editing(),"still open: the person is using the card");
    h.render()["edit-accept"].onPress();
    a.equal(h.st().doc.length,1);a.equal(h.st().past.length,1);
    // Cancelar after the same blur discards and writes nothing
    press(h,300,300);h.textEd.type("no");h.render()["text-editor"].onHover({entered:true});h.textEd.leave();
    h.render()["edit-cancel"].onPress();
    a.equal(h.st().doc.length,1);a.equal(h.api.editing(),null);
});
test("Texto: a click on the paper confirms the draft and, with Texto, opens the next one there",()=>{
    const h=host();
    pick(h,"text");press(h,300,200);h.textEd.type("uno");
    press(h,400,320);
    a.equal(h.st().doc.length,1);a.equal(h.st().doc[0].text,"uno");
    const e=h.api.editing();a.deepEqual(e,{kind:"text",mode:"new",index:-1});
    a.equal(h.render()["text-editor"].pin.left,400-14);
    h.textEd.type("dos");h.textEd.enter();
    a.deepEqual(h.st().doc.map(o=>[o.text,o.p[0]]),[["uno",[300,200]],["dos",[400,320]]]);
    a.equal(h.st().past.length,2);
});
test("Texto: Ctrl+Z belongs to the editor and never undoes the board while it is open",()=>{
    const h=host();
    seed(h,[rect(10,10,40,40)]);
    pick(h,"text");press(h,300,200);h.textEd.type("abc");
    const past=h.st().past.length;
    key(h,"z",{mod:true});key(h,"z",{mod:true,shift:true});
    a.equal(h.st().doc.length,1);a.equal(h.st().past.length,past);
    a.equal(h.textEd.undos,1);a.equal(h.textEd.redos,1);
    h.api.undo();a.equal(h.st().doc.length,1,"the controller undo is blocked too");
    h.textEd.escape();
    h.api.undo();a.equal(h.st().doc.length,0,"after the editor closes, undo is the board's again");
});
test("Cursor: Enter and a double click re-edit a note; unchanged or empty text writes nothing",()=>{
    const h=host();
    note(h,"Hola");
    pick(h,"select");press(h,310,196);release(h,310,196);       // select the note
    a.equal(h.st().sel,0);a.equal(h.api.editing(),null);
    key(h,"Enter");
    a.deepEqual(h.api.editing(),{kind:"text",mode:"edit",index:0});
    a.equal(h.textEd.Text(),"Hola","the field starts with the note's text");
    a.ok(h.textEd.selectAll>=1,"all of it is selected so typing replaces");
    a.equal(h.st().sel,0,"the note stays selected");
    h.textEd.type("Hola otra vez");h.textEd.enter();
    a.equal(h.st().doc[0].text,"Hola otra vez");a.equal(h.st().past.length,2);
    // unchanged -> no undo entry
    key(h,"Enter");h.textEd.enter();a.equal(h.st().past.length,2);
    // empty -> never deletes the note
    key(h,"Enter");h.textEd.type("");h.textEd.enter();a.equal(h.st().doc.length,1);a.equal(h.st().doc[0].text,"Hola otra vez");
    // double click: two presses on the same note, close in place and time
    key(h,"Escape");
    pick(h,"select");
    press(h,310,196);release(h,310,196);
    a.equal(h.api.editing(),null,"one click only selects");
    press(h,311,197);
    a.deepEqual(h.api.editing(),{kind:"text",mode:"edit",index:0});
    h.textEd.escape();a.equal(h.st().doc[0].text,"Hola otra vez");
});
test("Cursor: a double click needs two presses on the same note, in time and in place",()=>{
    const h=host();
    note(h,"Hola");note(h,"Chau",300,320);
    pick(h,"select");
    press(h,310,196);release(h,310,196);press(h,310,316);release(h,310,316);   // two different notes
    a.equal(h.api.editing(),null);
    press(h,310,196);release(h,310,196);press(h,340,196);release(h,340,196);   // same note, far apart
    a.equal(h.api.editing(),null);
    press(h,310,196);release(h,310,196);
    timers.splice(0).forEach(t=>t.f());                                          // the armed press expires
    press(h,310,196);a.equal(h.api.editing(),null,"too late");
    release(h,310,196);
});
test("Texto: a lock that lands before the commit writes nothing, and the editor is gone on the next render",()=>{
    const h=host({production:true});
    pick(h,"text");press(h,300,200);h.textEd.type("tarde");
    h.lockStore.Set("project:/a",true);                     // lands without a render
    h.textEd.enter();
    a.equal(h.st().doc.length,0);a.equal(h.drawingsVersion(),0);a.equal(h.st().past.length,0);
    const k=h.render();a.ok(!k["text-editor"]&&!k["edit-text"]);a.equal(h.api.editing(),null);
    a.equal(h.st().tool,"hand");
    // locked: Texto cannot even open an editor
    k.paper.onPointerDown({x:100,y:100,button:"left"});
    a.equal(h.api.editing(),null);
});
test("Texto: changing board, server or panel drops the draft without writing to either side",()=>{
    for(const change of [
        h=>h.setSize({sessionId:"otra",directory:"/b"}),
        h=>{h.server.key="remote";},
        h=>h.setVisible("hidden"),
        h=>h.close(),
    ]){
        const h=host();
        pick(h,"text");press(h,300,200);h.textEd.type("a otro lado");
        const before=h.drawingsVersion();
        change(h);
        if(h.api.editing()&&!h.close){}
        if(h.api.panel().state==="visible"&&h.api.editing())h.render();     // board/server change is seen at render
        h.textEd.enter();h.textEd.leave();
        a.equal(h.drawingsVersion(),before,"no Store write");
        a.equal(h.api.state()===undefined?0:h.st().doc.length,0);
        a.equal(h.api.editing(),null);
    }
});

// ----------------------------------------------------------------- resize handle --
const frameOf=(o)=>m.text.frame(o);
test("Cursor: a selected note shows its handle at the top-right corner and nothing else does",()=>{
    const h=host();note(h,"Hola");
    pick(h,"select");press(h,310,196);release(h,310,196);
    const board=h.render()&&h.board(), [,t,r]=frameOf(h.st().doc[0]), ff=v=>Math.round(v*1000)/1000;
    a.ok(board.includes(`<rect x="${ff(r+4-5)}" y="${ff(t-4-5)}" width="10" height="10"`),"handle square centred on the padded corner");
    // not for a non-note selection, nor with another tool
    const g=host();seed(g,[rect(100,100,60,40)]);pick(g,"select");press(g,130,100);release(g,130,100);
    a.equal(g.st().sel,0);g.render();a.ok(!g.board().includes('width="10" height="10"'),"a shape has no resize handle");
    pick(h,"pen");h.render();a.ok(!h.board().includes('width="10" height="10"'),"hidden outside the Cursor");
});
test("resize: dragging the handle previews, keeps the bottom-left anchor and commits one undo",()=>{
    const h=host();note(h,"Hola");
    pick(h,"select");press(h,310,196);release(h,310,196);
    const s=h.st(), o0=s.doc[0], anchor=m.text.anchor(o0), [hx,hy]=art.handleAt(o0,1);
    const past=s.past.length, v0=h.drawingsVersion();
    press(h,hx,hy);
    a.equal(s.drag.tool,"resize");a.equal(s.doc[0],o0,"a press alone writes nothing");
    move(h,hx,hy-16);move(h,hx+2,hy-16);
    a.equal(s.drag.size,29);a.equal(T.size(s.drag.preview),29);
    a.equal(s.doc[0],o0,"the preview never touches the document");a.equal(h.drawingsVersion(),v0);
    const board=h.board();a.ok(board.includes("scale("+(29/2048*1)),"the preview is what the board paints"||board);
    release(h,hx+2,hy-16);
    a.equal(s.drag,null);a.equal(s.doc[0].fontSize,29);a.equal(s.past.length,past+1);a.equal(h.drawingsVersion(),v0+1);
    const next=m.text.anchor(s.doc[0]);
    a.ok(Math.abs(next[0]-anchor[0])<1e-9&&Math.abs(next[1]-anchor[1])<1e-9,"bottom-left stays: "+next);
    h.api.undo();a.equal(s.doc[0].fontSize,undefined);a.equal(s.doc[0].p[0][1],200);
    a.equal(s.past.length,past);
});
test("resize: shrinking, the minimum, Escape and a lock cancel without writing",()=>{
    const h=host();note(h,"Hola");
    pick(h,"select");press(h,310,196);release(h,310,196);
    const s=h.st(), o0=s.doc[0], [hx,hy]=art.handleAt(o0,1), past=s.past.length;
    press(h,hx,hy);move(h,hx,hy+10);release(h,hx,hy+10);
    a.ok(s.doc[0].fontSize<16&&s.doc[0].fontSize>=T.MIN);a.equal(s.past.length,past+1);
    const o1=s.doc[0], [kx,ky]=art.handleAt(o1,1);
    press(h,kx,ky);move(h,kx,ky+500);a.equal(s.drag.size,T.MIN);release(h,kx,ky+500);
    a.equal(s.doc[0].fontSize,T.MIN);
    // Escape during a drag leaves the note exactly as it was
    const o2=s.doc[0], [px,py]=art.handleAt(o2,1), p2=s.past.length;
    press(h,px,py);move(h,px,py-40);key(h,"Escape");
    a.equal(s.drag,null);release(h,px,py-40);a.equal(s.doc[0],o2);a.equal(s.past.length,p2);
    // a lock mid-drag
    const k=h.render();press(h,px,py);move(h,px,py-40);
    h.locks.set("ui",true);h.render();
    a.equal(s.drag,null);release(h,px,py-40);a.equal(s.doc[0],o2);a.equal(s.past.length,p2);
    a.ok(k);
});
test("resize: hovering the handle highlights it and sets the resize cursor; leaving restores it",()=>{
    const h=host();note(h,"Hola");
    pick(h,"select");press(h,310,196);release(h,310,196);
    const [hx,hy]=art.handleAt(h.st().doc[0],1);
    a.equal(h.render().paper.cursor,"move");
    move(h,hx+2,hy-2);
    a.equal(h.render().paper.cursor,"nesw-resize");
    a.ok(h.board().includes(`fill="#ffd4ef" stroke="#ffd4ef"`),"filled while hovered");
    move(h,hx+200,hy+200);
    a.equal(h.render().paper.cursor,"move");
    a.ok(!h.board().includes(`rx="2" fill="#ffd4ef"`));
});
test("resize without a pointer: +/- keys and the A−/A+ buttons are one undo step each and need the Cursor",()=>{
    const h=host();note(h,"Hola");
    pick(h,"select");press(h,310,196);release(h,310,196);
    const s=h.st(), past=s.past.length;
    let k=h.render();
    a.ok(k["text-smaller"]&&k["text-larger"]&&k["text-larger"].label.match(/Agrandar/)&&k["text-smaller"].label.match(/Reducir/));
    a.ok(k.__texts.includes("16 pt"));
    key(h,"+");a.equal(s.doc[0].fontSize,18);a.equal(s.past.length,past+1);
    h.render()["text-larger"].onPress();a.equal(s.doc[0].fontSize,21);
    h.render()["text-smaller"].onPress();a.equal(s.doc[0].fontSize,18);
    key(h,"-");a.equal(s.doc[0].fontSize,undefined,"back at 16 pt the optional field is gone");a.equal(T.size(s.doc[0]),16);a.equal(s.past.length,past+4);
    const a0=m.text.anchor(s.doc[0]);a.ok(Math.abs(a0[1]-204)<1e-9&&a0[0]===300);
    pick(h,"pen");key(h,"+");a.equal(T.size(s.doc[0]),16,"another tool never resizes");a.equal(s.past.length,past+4);
});

// ------------------------------------------------------------------------- Lazo --
function lasso(h,pts){
    pick(h,"lasso");
    press(h,...pts[0]);for(const p of pts.slice(1,-1))move(h,...p);release(h,...pts[pts.length-1]);
}
const around=[[80,80],[300,80],[300,170],[80,170],[80,80]];
test("Lazo: the loop is visible while it is drawn and nothing is written",()=>{
    const h=host();seed(h,[rect(100,100,60,40),rect(220,100,60,40),rect(500,400,60,40)]);
    const past=h.st().past.length, v0=h.drawingsVersion();
    pick(h,"lasso");press(h,80,80);move(h,300,80);move(h,300,170);
    const board=h.board();
    a.ok(board.includes('fill-opacity=".1"')&&board.includes('stroke-dasharray="5 4"'),"the path and its interior");
    a.equal(h.render().paper.cursor,"crosshair");
    key(h,"Escape");a.equal(h.st().drag,null);a.ok(!h.board().includes('fill-opacity=".1"'),"Escape drops the loop");
    release(h,300,170);
    a.equal(h.st().past.length,past);a.equal(h.drawingsVersion(),v0);a.equal(h.st().sel,-1);
});
test("Lazo: it encloses several pieces and every one gets a frame plus one counter",()=>{
    const h=host();seed(h,[rect(100,100,60,40),rect(220,100,60,40),rect(500,400,60,40)]);
    const v0=h.drawingsVersion();
    lasso(h,around);
    const s=h.st();
    a.deepEqual(m.selection(s),[0,1]);a.equal(h.drawingsVersion(),v0,"a selection is not a Store write");
    const board=h.render()&&h.board();
    a.equal(count(board,'stroke-dasharray="4 3"'),2,"one frame per selected piece");
    a.equal(count(board,'fill="#ffd4ef"'),1,"one counter pill");
    a.ok(board.includes("<g transform=")&&/rx="8"/.test(board),"pill with the count glyph");
    const k=h.render();
    a.ok(k.__texts.some(t=>/2 piezas seleccionadas/.test(t)));
    a.match(k.delete.label,/Eliminar 2 seleccionados/);
    a.ok(!k.delete.disabled);
    // the third piece is untouched by the selection
    a.ok(!m.selection(s).includes(2));
});
test("Lazo: Delete, the button and Backspace remove the whole selection as one undo; Escape clears",()=>{
    for(const how of ["key","button","backspace"]){
        const h=host();seed(h,[rect(100,100,60,40),rect(220,100,60,40),rect(500,400,60,40)]);
        lasso(h,around);const s=h.st(), past=s.past.length, v0=h.drawingsVersion();
        if(how==="key")key(h,"Delete");else if(how==="backspace")key(h,"Backspace");else h.render().delete.onPress();
        a.equal(s.doc.length,1,how);a.equal(s.past.length,past+1,how);a.equal(h.drawingsVersion(),v0+1,how);
        a.deepEqual(s.doc[0].p,[[500,400],[560,440]]);a.equal(m.selection(s).length,0);
        h.api.undo();a.equal(s.doc.length,3,"one undo brings all of them back");
    }
    const h=host();seed(h,[rect(100,100,60,40),rect(220,100,60,40)]);
    lasso(h,around);a.equal(m.selection(h.st()).length,2);
    key(h,"Escape");a.equal(h.st().sel,-1);a.equal(h.st().selSet,null);a.equal(m.selection(h.st()).length,0);
    a.equal(h.st().doc.length,2);
});
test("Lazo: the host never delivers Escape to a surface, so a visible button releases the selection",()=>{
    const h=host();seed(h,[rect(100,100,60,40),rect(220,100,60,40)]);
    let k=h.render();a.ok(!k.deselect,"nothing to release without a selection");
    lasso(h,around);
    const v0=h.drawingsVersion(), past=h.st().past.length;
    k=h.render();
    a.ok(k.deselect&&k.deselect.focusable===true&&k.deselect.role==="button");
    a.match(k.deselect.label,/Quitar la selección de 2 piezas/);
    k.deselect.onPress();
    a.equal(m.selection(h.st()).length,0);a.equal(h.st().selSet,null);a.equal(h.st().sel,-1);
    a.equal(h.st().doc.length,2);a.equal(h.st().past.length,past);a.equal(h.drawingsVersion(),v0,"releasing is not a write");
    a.ok(!h.render().deselect&&h.render().delete.disabled);
    // a single selection has it too, and a lock removes it
    pick(h,"select");press(h,130,100);release(h,130,100);
    k=h.render();a.match(k.deselect.label,/Quitar la selección$/);
    h.locks.set("ui",true);k=h.render();a.ok(!k.deselect);
});
test("Lazo: an empty or tiny loop and Delete with nothing selected destroy nothing",()=>{
    const h=host();seed(h,[rect(100,100,60,40)]);
    const s=h.st(), past=s.past.length, v0=h.drawingsVersion();
    lasso(h,[[400,400],[500,400],[500,480],[400,480],[400,400]]);          // encloses nothing
    a.equal(m.selection(s).length,0);key(h,"Delete");a.equal(s.doc.length,1);
    lasso(h,[[10,10],[13,10],[13,13],[10,13],[10,10]]);                      // too small
    key(h,"Delete");a.equal(s.doc.length,1);
    a.ok(h.render().delete.disabled);
    a.equal(s.past.length,past);a.equal(h.drawingsVersion(),v0);
});
test("Lazo: a multiple selection never reaches the Inspector, a single one still does",()=>{
    const h=host();seed(h,[rect(100,100,60,40),rect(220,100,60,40)]);
    lasso(h,around);
    let k=h.render();
    for(const key of ["pick-ink-0","pick-fill-0","pick-opacity-0","pick-width-0","pick-penMode-0"])a.ok(!k[key],key+" must not offer a style for several pieces");
    a.ok(k.__texts.includes("Selección múltiple"));
    const doc=JSON.stringify(h.st().doc), past=h.st().past.length;
    key(h,"Escape");pick(h,"select");
    const s=h.st();press(h,130,100);release(h,130,100);
    a.equal(m.selection(s).length,1);k=h.render();
    a.ok(k["pick-ink-3"]&&k.__texts.includes("Objeto seleccionado"));
    k["pick-ink-3"].onPress();a.equal(s.doc[0].ink,"#93baff");a.equal(s.doc[1].ink,"#e6a5cc");a.equal(s.past.length,past+1);
    a.notEqual(JSON.stringify(s.doc),doc);
});
test("Lazo: a lock drops the loop mid-gesture and refuses to select or delete",()=>{
    const h=host();seed(h,[rect(100,100,60,40),rect(220,100,60,40)]);
    pick(h,"lasso");press(h,80,80);move(h,300,80);
    h.locks.set("ui",true);h.render();
    a.equal(h.st().drag,null);release(h,300,170);a.equal(m.selection(h.st()).length,0);
    const k=h.render();a.ok(k["tool-lasso"].disabled);a.ok(k.delete.disabled);
    key(h,"Delete");a.equal(h.st().doc.length,2);
});

// --------------------------------------------------------------------- Marcador --
function stroke(h,pts){press(h,...pts[0]);for(const p of pts.slice(1,-1))move(h,...p);release(h,...pts[pts.length-1]);}
test("Marcador: its own defaults and controls, separate from the pencil's",()=>{
    const h=host();pick(h,"marker");
    let k=h.render();
    for(let i=0;i<4;i++)a.ok(k["pick-markerWidth-"+i]&&k["pick-markerOpacity-"+i],"marker row "+i);
    for(const gone of ["pick-width-0","pick-opacity-0","pick-fill-0","pick-penMode-0"])a.ok(!k[gone],gone+" belongs to the pencil");
    a.ok(k["pick-ink-0"]);
    a.match(k["pick-markerWidth-1"].label,/Grosor del marcador: 12 pt \(seleccionado\)/);
    a.match(k["pick-markerOpacity-1"].label,/Intensidad del marcador: 45% \(seleccionado\)/);
    a.ok(k.__texts.some(t=>/Marcador: arrastrá para resaltar/.test(t)));
    stroke(h,[[100,100],[160,120],[220,100],[280,130]]);
    const o=h.st().doc[0];
    a.equal(o.type,"marker");a.equal(o.width,12);a.equal(o.opacity,.45);a.equal(h.st().past.length,1);
    a.equal(h.st().style.width,3,"the pencil's width is untouched");
    // a different marker style for the next stroke
    h.render()["pick-markerWidth-2"].onPress();h.render()["pick-markerOpacity-3"].onPress();
    stroke(h,[[100,200],[160,220],[220,200],[280,230]]);
    const p=h.st().doc[1];a.equal(p.width,20);a.equal(p.opacity,.85);
    a.equal(h.st().style.width,3);a.equal(h.st().style.opacity,1);
    // the pencil keeps its own look
    pick(h,"pen");stroke(h,[[100,300],[160,320],[220,300],[280,330]]);
    a.equal(h.st().doc[2].type,"pen");a.equal(h.st().doc[2].width,3);a.equal(h.st().doc[2].opacity,1);
    // the painted marker is one wide translucent path
    const board=h.board();
    a.ok(board.includes('stroke-width="12" opacity="0.45"')&&board.includes('stroke-width="20" opacity="0.85"'));
});
test("Marcador: a selected marker restyles its own width and intensity as one undo each",()=>{
    const h=host();pick(h,"marker");stroke(h,[[100,100],[160,120],[220,100],[280,130]]);
    pick(h,"select");const s=h.st();press(h,160,120);release(h,160,120);a.equal(s.sel,0);
    let k=h.render();
    a.ok(k.__texts.includes("Objeto seleccionado")&&k["pick-markerWidth-1"].label.endsWith("(seleccionado)"));
    const past=s.past.length;
    k["pick-markerWidth-3"].onPress();a.equal(s.doc[0].width,32);a.equal(s.past.length,past+1);
    h.render()["pick-markerOpacity-0"].onPress();a.equal(s.doc[0].opacity,.25);a.equal(s.past.length,past+2);
    a.ok(!("markerWidth" in s.doc[0])&&!("markerOpacity" in s.doc[0]),"the object keeps the stored fields only");
    h.api.undo();a.equal(s.doc[0].opacity,.45);h.api.undo();a.equal(s.doc[0].width,12);
});

// ---------------------------------------------------------------- Nota adhesiva --
test("Nota adhesiva: a separate tool and editor, multiline with a clear limit, opened on the press",()=>{
    const h=host();
    a.ok(h.render()["tool-sticky"]&&h.render()["tool-text"],"separate tools");
    pick(h,"sticky");a.match(h.render()["tool-sticky"].label,/Nota adhesiva \(N\)/);
    press(h,200,150);
    const k=h.render();
    a.deepEqual(h.api.editing(),{kind:"sticky",mode:"new",index:-1});
    a.ok(k["note-editor"]&&k["edit-note"]&&!k["text-editor"]);
    a.equal(k["edit-note"].multiline,true);a.equal(k["note-editor"].pin.left,200);a.equal(k["note-editor"].pin.top,150);
    a.ok(h.noteEd.focused&&!h.textEd.focused,"the note's own field has the caret");
    a.ok(k.__texts.includes("0/280 · 0/8 líneas"));
    a.ok(k.__texts.includes("Enter nueva línea · Ctrl+Enter acepta · Esc cancela"));
    a.ok(k["edit-accept"].disabled);
    h.noteEd.type("Comprar leche\nLlamar a Ana");
    const k2=h.render();
    a.ok(k2.__texts.includes("26/280 · 2/8 líneas"));a.ok(!k2["edit-accept"].disabled);
    a.equal(h.st().doc.length,0);
    h.noteEd.enter();
    const o=h.st().doc[0];
    a.equal(o.type,"sticky");a.equal(o.text,"Comprar leche\nLlamar a Ana");a.deepEqual(o.p,[[200,150]]);
    a.equal(h.st().past.length,1);a.equal(h.drawingsVersion(),1);a.equal(h.api.editing(),null);
    h.noteEd.enter();h.noteEd.leave();a.equal(h.st().past.length,1,"no second commit");
    h.api.undo();a.equal(h.st().doc.length,0);
});
test("Nota adhesiva: over the character or line limit it stays open with the text and refuses to write",()=>{
    const h=host();pick(h,"sticky");press(h,200,150);
    h.noteEd.type("x".repeat(281));
    let k=h.render();
    a.ok(k["edit-accept"].disabled);a.ok(k.__texts.includes("Máximo 280 caracteres. Recortá el texto para aceptar."));
    a.ok(k.__texts.some(t=>/^281\/280/.test(t)));
    h.noteEd.enter();a.ok(h.api.editing(),"Enter does not close an over-limit note");a.equal(h.st().doc.length,0);
    press(h,400,300);a.ok(h.api.editing(),"a click does not discard it either");a.equal(h.noteEd.Text().length,281);
    pick(h,"pen");a.equal(h.st().tool,"sticky","the tool change waits too");
    h.noteEd.type("a\n".repeat(9)+"z");
    k=h.render();a.ok(k.__texts.includes("Máximo 8 líneas. Recortá el texto para aceptar."));
    h.noteEd.type("corto");h.noteEd.enter();a.equal(h.st().doc.length,1);a.equal(h.st().doc[0].text,"corto");
    // the Cancelar button always gets out
    pick(h,"sticky");press(h,200,150);h.noteEd.type("y".repeat(300));h.render()["edit-cancel"].onPress();
    a.equal(h.api.editing(),null);a.equal(h.st().doc.length,1);
});
test("Nota adhesiva: Escape and an empty note write nothing; the Cursor re-edits a card in place",()=>{
    const h=host();pick(h,"sticky");
    press(h,200,150);h.noteEd.type("borrador");h.noteEd.escape();a.equal(h.st().doc.length,0);
    press(h,200,150);h.noteEd.enter();a.equal(h.st().doc.length,0);
    press(h,200,150);h.noteEd.type("uno\ndos");h.render()["edit-accept"].onPress();a.equal(h.st().doc.length,1);
    pick(h,"select");press(h,220,160);release(h,220,160);a.equal(h.st().sel,0);
    key(h,"Enter");
    a.deepEqual(h.api.editing(),{kind:"sticky",mode:"edit",index:0});
    let k=h.render();a.equal(k["note-editor"].pin.left,200);a.equal(k["note-editor"].pin.top,150);
    a.equal(h.noteEd.Text(),"uno\ndos");
    a.ok(!h.board().includes('fill="#f6d977"'),"the card under its own editor is not painted twice");
    h.noteEd.type("uno\ndos\ntres");h.noteEd.enter();
    a.equal(h.st().doc[0].text,"uno\ndos\ntres");a.equal(h.st().past.length,2);
    a.ok(h.render()&&h.board().includes('fill="#f6d977"'),"painted again once the editor is closed");
    pick(h,"select");
    press(h,220,160);a.equal(h.api.editing(),null);release(h,220,160);
    press(h,221,160);a.deepEqual(h.api.editing(),{kind:"sticky",mode:"edit",index:0});
});
test("Nota adhesiva: a lock or another board drops the note without writing",()=>{
    const h=host();pick(h,"sticky");press(h,200,150);h.noteEd.type("pendiente");
    h.locks.set("ui",true);h.render();
    a.equal(h.api.editing(),null);h.noteEd.enter();a.equal(h.st().doc.length,0);
    const g=host();pick(g,"sticky");press(g,200,150);g.noteEd.type("pendiente");
    g.setSize({sessionId:"otra",directory:"/b"});g.render();
    a.equal(g.api.editing(),null);g.noteEd.enter();g.noteEd.leave();a.equal(g.st().doc.length,0);a.equal(g.drawingsVersion(),0);
});

// ----------------------------------------------------------------- brush selector --
test("Pincel: three named brushes whose samples are the real renderer's strokes",()=>{
    const h=host();
    let k=h.render();
    for(let i=0;i<3;i++)a.ok(k["pick-penMode-"+i],"brush "+i);
    a.match(k["pick-penMode-0"].label,/Pincel: Mono: grosor parejo \(seleccionado\)/);
    a.match(k["pick-penMode-1"].label,/Pincel: Pluma: engorda y termina en punta/);
    a.match(k["pick-penMode-2"].label,/Pincel: Plumín: el grosor cambia con la dirección/);
    for(let i=0;i<3;i++)a.equal(k["pick-penMode-"+i].focusable,true);
    const samples=h.samples();
    a.equal(samples.length,3,"one sample per brush");
    const [mono,pluma,plumin]=samples;
    a.ok(mono.includes('fill="none"')&&!mono.includes("<circle"),"mono is the legacy single stroked path");
    a.ok(pluma.includes("<circle")&&pluma.includes('fill="#e6a5cc"'),"pluma is the filled ribbon with round caps");
    a.ok(plumin.includes("<circle")&&plumin!==pluma,"plumín is its own silhouette");
    // the sample is the same stroke object the painter paints, not a drawing of one
    const sample=require("../plugin/canvas-samples");
    for(const mode of ["monoline","pen","fountain"]){
        const f=art.penFactors(sample.penObject(mode,"#e6a5cc",3));
        const widths=f.map(v=>v*3), lo=Math.min(...widths), hi=Math.max(...widths);
        if(mode==="monoline")a.equal(hi-lo,0);
        else a.ok(hi-lo>1,mode+" varies: "+lo+".."+hi);
    }
    // it reflects the width the next stroke will have, and the scheme
    h.render()["pick-width-5"].onPress();h.render();
    a.ok(h.samples().length>3,"a new width paints new samples");
    const light=host({dark:false});light.render();
    a.ok(light.samples()[1].includes('fill="#b4337f"'),"inks map to the light paper like the board does");
});
test("Pincel: selector -> drag leaves three visibly different strokes at the same width",()=>{
    const h=host();
    const route=[];for(let x=100;x<=300;x+=2)route.push([x,200+Math.round(30*Math.sin((x-100)/200*Math.PI*2))]);
    const modes=["monoline","pen","fountain"], got=[];
    modes.forEach((mode,i)=>{
        h.render()["pick-penMode-"+i].onPress();
        a.equal(h.st().style.penMode,mode);
        press(h,route[0][0],route[0][1]+i*90);
        for(const p of route.slice(1,-1))move(h,p[0],p[1]+i*90);
        release(h,route[route.length-1][0],route[route.length-1][1]+i*90);
        got.push(h.st().doc[i]);
    });
    a.deepEqual(got.map(o=>o.penMode),modes);
    a.ok(got.every(o=>o.width===3&&o.opacity===1),"same width for all three");
    const range=o=>{const f=art.penFactors(o).map(v=>v*o.width);return [Math.min(...f),Math.max(...f)];};
    const [m0,m1]=range(got[0]),[p0,p1]=range(got[1]),[f0,f1]=range(got[2]);
    a.equal(m0,3);a.equal(m1,3);
    a.ok(p1-p0>2&&p0<1.6&&p1>4,"pluma "+p0+".."+p1);
    a.ok(f1-f0>1.5&&f1>4,"plumín "+f0+".."+f1);          // base width going down, thicker up along the nib axis
    const board=h.board();
    a.equal(count(board,'stroke="#e6a5cc" stroke-width="3"'),1,"one legacy stroke (mono)");
    a.equal(count(board,"<circle")-1,4,"two ribbons, two round caps each (the other circle is the grid dot)");
    a.equal(h.st().past.length,3,"one undo per stroke");
});

// ------------------------------------------------------------- bars and a11y --
test("both bars keep every action reachable, labelled and focusable at 350 and 720 pt in both schemes",()=>{
    for(const dark of [true,false])for(const width of [350,720]){
        const h=host({width,dark}),k=h.render();
        const need=["undo","redo","delete","zoom-out","zoom-reset","zoom-in","tool-select","tool-hand","tool-lasso","tool-pen","tool-marker","tool-erase","tool-text","tool-sticky","lock","style-toggle"];
        for(const id of need){
            a.ok(k[id],width+" "+id);a.ok(typeof k[id].label==="string"&&k[id].label.length>3,id+" has a label");
            a.ok(k[id].role==="button"||k[id].text!==undefined,id+" is a button");
        }
        for(const id of need.filter(x=>x.startsWith("tool-")||["undo","redo","delete","lock"].includes(x)))a.equal(k[id].focusable,true,id+" is focusable");
        for(const id of ["rect","arrow","line","ellipse"]){
            if(width>=682)a.ok(k["tool-"+id],id);
            else{a.ok(!k["tool-"+id]);}
        }
        if(width<682){h.render().more.onPress();const m2=h.render();for(const id of ["rect","arrow","line","ellipse"])a.ok(m2["tool-"+id]&&m2["tool-"+id].label&&m2["tool-"+id].focusable,id);}
        const row=k.__tree.children.find(c=>c.p&&c.p.key==="bar");
        a.deepEqual(row.children.filter(c=>c.p&&c.p.key).map(c=>c.p.key),["bar-history","bar-tools"]);
        a.equal(k["bar-history"].align,"center");a.equal(k["bar-tools"].align,"center");
    }
});
// ---------------------------------------------------------------- bar layout --
// The bar measures itself: both bars share ONE row when they fit (always counting the
// Desselección slot, so a selection never makes the row jump) and stack otherwise. This fixture
// has no Workspace, so it has no Imagen button and one extra slot (the lock). Widths at 28 pt:
// history 234, tools 396 (all 12 + lock) / 306 (folded, 8 + more + lock); at 24 pt: 204 / 266.
// A host with a picker adds one more slot; test/canvas-image-ui.test.js pins those widths
// (row at 682/592/518, stacked at 517, 24 pt floor at 350).
const widthOf=(k,id)=>k[id].w, mode=k=>k.bar.align==="end"?"row":"stack";
const NEED=["undo","redo","delete","zoom-out","zoom-reset","zoom-in","tool-select","tool-hand","tool-lasso","tool-pen","tool-marker","tool-erase","tool-text","tool-sticky","lock"];
test("bar layout by width: all tools at 28 pt in a row, folded in a row, 24 pt in a row, then stacked",()=>{
    const table=[
        // width, mode, all 12 tools visible (the lock is always there), button size
        [900,"row",true,28],[720,"row",true,28],[682,"row",true,28],[652,"row",true,28],
        [651,"row",false,28],[600,"row",false,28],[592,"row",false,28],[562,"row",false,28],
        [561,"row",false,24],[530,"row",false,24],[518,"row",false,24],[492,"row",false,24],
        [491,"stack",false,28],[420,"stack",false,28],[350,"stack",false,28],[322,"stack",false,28],
        [321,"stack",false,24],[300,"stack",false,24],
    ];
    for(const dark of [true,false])for(const [width,want,all,size] of table){
        const k=host({width,dark}).render(), tag=width+(dark?" dark":" light");
        a.equal(mode(k),want,tag+" mode");
        a.equal(!!k["tool-rect"],all,tag+" every tool visible");
        a.equal(!k["tool-rect"],!!k.more,tag+" more menu exactly when folded");
        for(const id of NEED){
            a.ok(k[id],tag+" "+id);
            if(id==="zoom-reset"){a.ok(k[id].w>=40&&k[id].size==="small",tag+" % button");continue;}   // a text button, not an icon target
            a.ok(k[id].w>=24&&k[id].h>=24,tag+" "+id+" target >= 24 pt");a.equal(k[id].h,size,tag+" "+id+" size");
        }
        // Lazo, Marcador, Texto, Nota and Eliminar are never behind the menu
        for(const id of ["tool-lasso","tool-marker","tool-text","tool-sticky","delete"])a.ok(k[id],tag+" "+id+" stays visible");
        if(want==="row"){
            const row=k.__tree.children.find(c=>c.p&&c.p.key==="bar");
            a.deepEqual(row.children.filter(c=>c.p&&c.p.key).map(c=>c.p.key),["bar-history","bar-tools"],tag+" side by side");
            a.equal(k.bar.gap,6);
        }else a.equal(k.bar.align,"center",tag+" stacked and centered");
    }
});
test("bar layout: the row always leaves room for a spare button, even with a selection (Desselección)",()=>{
    const GAP=2,PAD=8;
    for(const width of [518,592,682,720]){
        const h=host({width});
        // select a note: the Desselección button joins the history bar
        seed(h,[rect(100,100,60,40)]);pick(h,"select");press(h,130,100);release(h,130,100);
        const k=h.render();
        a.ok(k.deselect,width+" deselect present");a.equal(mode(k),"row");
        const u=k.undo.w, hist=PAD+6*u+(u<28?40:46)+6*GAP;
        const bar=k.__tree.children.find(c=>c.p&&c.p.key==="bar");
        const tools=bar.children.find(c=>c.p&&c.p.key==="bar-tools").children.length;
        const free=(width-16)-hist-(PAD+tools*u+(tools-1)*GAP)-6;
        a.ok(free>=u+GAP,width+": free "+free+" < one spare button ("+(u+GAP)+")");
    }
});
test("the multiple selection and the hint use short text that fits at 350 and 720 pt",()=>{
    for(const width of [350,720]){
        const h=host({width});
        seed(h,[rect(100,100,60,40),rect(220,100,60,40)]);
        pick(h,"lasso");press(h,80,80);move(h,300,80);move(h,300,170);move(h,80,170);release(h,80,80);
        if(width<500)h.render()["style-toggle"].onPress();          // the inspector starts folded when narrow
        const k=h.render();
        a.equal(m.selection(h.st()).length,2);
        a.ok(k.__texts.includes("2 piezas · Supr para borrar"),width+" inspector line");
        a.ok(k.__texts.includes("Selección múltiple"));
        const hint=k.__texts.find(t=>/^2 piezas/.test(t)&&t!=="2 piezas · Supr para borrar");
        a.ok(hint,width+" hint");
        if(width<460)a.equal(hint,"2 piezas · Supr borra · × suelta");
        else a.equal(hint,"2 piezas seleccionadas · Supr las borra · × las suelta");
        a.ok(hint.length<=(width<460?36:60),width+" hint is short: "+hint.length);
        a.ok(!k.__texts.some(t=>/no se aplica/.test(t)),"the long wrapped paragraph is gone");
        a.equal(k.hint.maxW,Math.max(120,width-16),width+" hint box spans the panel");
    }
});
test("every tool has a short hint for narrow panels and the long one when there is room",()=>{
    for(const [id,long,short] of [["select",/Cursor: tocá para seleccionar/,/^Cursor: tocá, arrastrá/],["lasso",/Lazo: dibujá un círculo/,/^Lazo: rodeá piezas/],
        ["marker",/Marcador: arrastrá para resaltar con/,/^Marcador: arrastrá para resaltar$/],["text",/Texto: tocá donde escribir\. Enter acepta, Esc/,/^Texto: tocá donde escribir · Enter acepta$/],
        ["sticky",/Nota adhesiva: tocá donde ponerla/,/^Nota: tocá donde ponerla/]]){
        const wide=host({width:720}),narrow=host({width:350});
        wide.render();narrow.render();
        wide.render()["tool-"+id].onPress();narrow.render()["tool-"+id].onPress();
        a.ok(wide.render().__texts.some(t=>long.test(t)),id+" long at 720");
        const nt=narrow.render().__texts.find(t=>short.test(t));
        a.ok(nt&&nt.length<=52,id+" short at 350: "+nt);
    }
});
test("the tool shortcuts L, M, T and N work only on the canvas and never while an editor is open",()=>{
    const h=host(),s=()=>h.st();
    key(h,"l");a.equal(s().tool,"lasso");key(h,"m");a.equal(s().tool,"marker");key(h,"t");a.equal(s().tool,"text");key(h,"n");a.equal(s().tool,"sticky");
    key(h,"l",{mod:true});a.equal(s().tool,"sticky");
    press(h,200,150);h.noteEd.type("n");key(h,"l");a.equal(s().tool,"sticky","typing into an editor is not a shortcut");
    a.equal(h.api.editing().kind,"sticky");
});
