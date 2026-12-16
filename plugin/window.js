const plugin=require("@opencode/plugin");
const ui=require("@opencode/ui");
const m=require("./model");
const draw=require("./draw");
const {svg,paperSvg,paperStep,handleAt,HANDLE}=require("./art");
const theme=require("./theme");
const T=require("./text");
const {createIcons,iconButton}=require("./icons");
const {createSamples}=require("./canvas-samples");
const {frames}=require("./frames");
const {createImageChannel}=require("./canvas-images");
const photos=require("./canvas-photos");
const canvasLock=require("./canvas-lock");
const canvasStyle=require("./canvas-style");
// Wheel: an unmodified wheel or trackpad pans. A Ctrl/Cmd/Meta wheel does nothing here; the
// installed host already turns it into a MagnifyEvent at the app root, and the panel only zooms
// through its own controls (- / + and the percentage).
// [id, icon, name, hint shown above the bar, shortcut]. Cursor and Mano come first and the
// one-letter shortcuts only work while the canvas has the keyboard (never inside an editor).
const tools=[
    ["select","cursor","Cursor: seleccionar y mover","Cursor: tocá para seleccionar y arrastrá para mover. Doble clic o Enter edita un texto","V","Cursor: tocá, arrastrá · doble clic o Enter edita"],
    ["hand","hand","Mano: mover la vista","Mano: arrastrá para mover la vista","H","Mano: arrastrá para mover la vista"],
    ["lasso","lasso","Lazo: seleccionar varias piezas","Lazo: dibujá un círculo alrededor de varias piezas. Supr las borra; × las suelta","L","Lazo: rodeá piezas · Supr borra · × suelta"],
    ["pen","pen","Lápiz","Lápiz: arrastrá para dibujar a mano alzada","P","Lápiz: arrastrá para dibujar"],
    ["marker","marker","Marcador: trazo ancho y translúcido","Marcador: arrastrá para resaltar con un trazo ancho y translúcido","M","Marcador: arrastrá para resaltar"],
    ["erase","eraser","Borrador: tocá un objeto o arrastrá para barrer varios","Borrador: tocá o arrastrá para barrer; Escape cancela","E","Borrador: tocá o barré · Esc cancela"],
    ["rect","rect","Rectángulo","Rectángulo: arrastrá una esquina a la opuesta","","Rectángulo: arrastrá de esquina a esquina"],
    ["arrow","arrow","Flecha","Flecha: arrastrá; la punta queda en el final","","Flecha: arrastrá, la punta queda al final"],
    ["line","line","Línea","Línea: arrastrá de un punto a otro","","Línea: arrastrá de un punto a otro"],
    ["ellipse","ellipse","Elipse","Elipse: arrastrá una esquina a la opuesta","","Elipse: arrastrá de esquina a esquina"],
    ["text","text","Texto","Texto: tocá donde escribir. Enter acepta, Esc cancela","T","Texto: tocá donde escribir · Enter acepta"],
    ["sticky","sticky","Nota adhesiva","Nota adhesiva: tocá donde ponerla y escribí. Ctrl+Enter acepta, Esc cancela","N","Nota: tocá donde ponerla · Ctrl+Enter acepta"]
];
const shortcut={v:"select",h:"hand",l:"lasso",p:"pen",m:"marker",e:"erase",t:"text",n:"sticky"};
const MORE=["rect","arrow","line","ellipse"];   // live in the overflow menu on narrow panels
// Stroke / fill / opacity / width choices. The first entries of each list are the values the
// agent tool and the documents already use, so existing drawings and `pick-*-<i>` keys keep
// their meaning; the rest only add choices (stored values are plain strings and numbers).
const INKS=[["#e6a5cc","Malva"],["#f7edde","Marfil"],["#97c9bc","Menta"],["#93baff","Cielo"],["#edc47d","Ámbar"],["#f08a8a","Coral"],["#a4d58f","Lima"],["#eeeeee","Neutro"]];
const FILLS=[["none","Ninguno"],["#69435e","Ciruela"],["#3b635d","Pino"],["#3b4f7a","Azul"],["#6e5a2a","Ocre"],["#6b3a3f","Granate"]];
const OPACITIES=[[.25,"25%"],[.5,"50%"],[.75,"75%"],[1,"100%"]];
const WIDTHS=[[1,"1 pt"],[2,"2 pt"],[3,"3 pt"],[5,"5 pt"],[8,"8 pt"],[12,"12 pt"]];
// The marker has its own width and intensity: it is a different tool, not a wide pencil.
const MARKER_WIDTHS=[[6,"6 pt"],[12,"12 pt"],[20,"20 pt"],[32,"32 pt"]];
const MARKER_OPACITIES=[[.25,"25%"],[.45,"45%"],[.65,"65%"],[.85,"85%"]];
// What each brush does, in the person's words; shown in the chip, its tooltip and its label.
const PEN_HELP={monoline:"Mono: grosor parejo",pen:"Pluma: engorda y termina en punta",fountain:"Plumín: el grosor cambia con la dirección"};
const DOUBLE_MS=450,DOUBLE_PX=8,GRAB=HANDLE+4,LEAVE_S=.12,RECHECK_S=.3;
// Image decode: a picture that is still "loading" has no size yet, so the placement waits for it
// with a bounded repaint (LOAD_TRIES looks, LOAD_S apart, ~5 s) scheduled through the host's
// task.delay and checked against the board's origin on every look; nothing spins or polls forever.
const LOAD_S=.1,LOAD_TRIES=50,NOTE_S=6;
const reasonFor=r=>!r?"":r.code==="outside-workspace"?"fuera del proyecto":r.code==="unreadable"?"no se pudo leer (¿se movió o se borró?)":
    r.code==="format"?"formato no compatible":r.code==="unsupported"?"este Rune no recarga archivos":r.code==="decode"?"no se pudo decodificar":"no disponible";
const joinPath=(dir,rel)=>{
    const d=String(dir||""), back=d.indexOf("\\")>=0&&d.indexOf("/")<0, sep=back?"\\":"/";
    return d.replace(/[\\/]+$/,"")+sep+String(rel).split("/").join(sep);
};
const isPasteChord=e=>!!e&&typeof e.key==="string"&&e.key.toLowerCase()==="v"&&!!(e.ctrl||e.mod)&&!e.shift&&!e.alt&&(!e.meta||!!e.mod);
// What a button shows if the host cannot decode its icon even after the retries in icons.js: a
// readable text mark (never an empty button). Tools use their shortcut letter.
const GLYPH_TEXT={undo:"↩",redo:"↪",trash:"⌫",minus:"−",plus:"+",close:"×",lock:"L",unlock:"U",more:"…",image:"▣",
    cursor:"V",hand:"H",lasso:"L",pen:"P",marker:"M",eraser:"E",text:"T",sticky:"N",rect:"□",arrow:"→",line:"/",ellipse:"○"};
const DESCRIPTION=[
    "Append typed vector shapes to this session's Canvas panel in OpenCode (Rune): the side panel",
    "next to the chat, not the transcript. It appends to the existing drawing and the whole batch is",
    "one undo step. Coordinates are fractions (0..1) of the visible canvas; the current pan and zoom",
    "and a 14 pt margin are applied, so shapes stay in view. Supported: ellipse, rect, pen, line,",
    "arrow and text, with a fixed palette, finite sizes and bounded counts. If the panel is not open",
    "and visible for the calling session, it fails without changing anything; open it with /canvas."
].join(" ");
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
// Host scheduling is optional for the plugin contract: a stub host (the unit tests) simply runs
// the step now. `later(f, 0)` is "after the current handler", a positive delay waits frames.
function later(f,seconds){
    try{
        if(typeof task!=="undefined"&&task){
            if(seconds>0&&task.delay)return task.delay(seconds,f);
            if(task.defer)return task.defer(f);
        }
    }catch(_){/* fall through to a direct call */}
    f();
}
const clock=()=>typeof Date!=="undefined"&&Date&&typeof Date.now==="function"?Date.now():null;
// options (all optional):
//   locked():boolean        external read-only state for a fixture; the Store is not touched.
//   onToggleLock():void     external toggle; the lock button appears only when a toggle exists.
//   lock:false              disable the lock entirely (fixtures only).
// Production (no options) persists the flag per board in Store.SessionValue("canvasLocks", false);
// the Store handle is acquired on the first Canvas render, never during plugin setup.
module.exports=function create(ctx,options={}){
    const layout=ctx.GetService("Layout"), images=ctx.GetService("Images");
    const servers=ctx.GetService("Servers"), store=ctx.GetService("Store").SessionValue("drawings",[]);
    // Two host-owned fields: a single-line one for Texto and a multiline one for Nota adhesiva.
    // Typing, IME, caret, selection and the field's own undo stay in the host.
    const signal=ctx.CreateSignal(), textEd=ctx.CreateEditor(""), noteEd=ctx.CreateEditor("");
    const scheme=theme.watch(ctx,()=>signal.Fire()), glyphs=createIcons(images), samples=createSamples(images);
    const refresh=()=>signal.Fire();
    let active=null, s, expanded=null, rev=0, stamp, dark=true, wasLocked=false, savedTool="pen", moreOpen=false;
    // Last decoded bitmap and the camera it was drawn at. Pans shift this bitmap without decoding
    // SVG; drawing/moving pieces and zoom bursts use bounded fast frames and restore full detail
    // once idle.
    let baked=null, pendingBake=null;
    const CAM_HOLD=.12;
    // Bounded logical pixel budget for a transient drag frame; at rest the full panel is drawn.
    const FAST_AREA=80000, FAST_MIN=.25, FAST_MAX=.65;
    const fastScaleFor=(w,h)=>Math.max(FAST_MIN,Math.min(FAST_MAX,Math.sqrt(FAST_AREA/Math.max(1,w*h))));
    let camTimer=false, camSeq=0, camGen=0, zoomBurst=false, frozenZoom=null, paperShown=null;
    // A held middle button is a temporary Mano: it pans the view without touching the active
    // tool, the document, the selection or the undo history. It lives outside the model's
    // `drag` so a left-button transaction is never cancelled or committed by it.
    let pan=null, middleDown=false;
    // The in-place editor (Texto / Nota adhesiva) and the two small bits of pointer state the
    // Cursor needs: the armed first click of a double click and whether the handle is hovered.
    let edit=null, token=0, dbl=null, handleHot=false;
    const panel={open:false,state:"closed",sessionId:"",directory:"",key:null,w:1,h:1,server:""};
    const frame=frames(images), framePaper=frames(images);
    // One paper raster per board/size/zoom/theme. The dot pattern is periodic, so a pan is a crop
    // of that raster shifted by its phase; zoom, theme, size or board change the key and rasterize
    // again. While the current key has no ready image the panel box keeps its solid paper fill and
    // no ui.image is built (the host rejects an image node without a handle).
    function paperRaster(w,h,zoom){const step=paperStep(zoom);return {step,W:Math.ceil(w+step),H:Math.ceil(h+step)};}
    function paperFor(layered,w,h,identity,dark){
        if(!layered)return null;
        // During a zoom burst keep the last settled dot raster: its size stays fixed, so the host
        // never fades the paper layer out while the ink surface paints the new zoom. After the
        // burst the previous raster stays as a backing layer until the new zoom's paper decodes.
        const wanted=zoomBurst&&frozenZoom!==null?frozenZoom:s.zoom;
        const keyFor=z=>[identity,w,h,z,dark?"d":"l"].join("|");
        let pz=wanted,g=paperRaster(w,h,pz),key=keyFor(pz);
        const image=framePaper.pick(key,()=>images.FromSvg(paperSvg(g.W,g.H,{zoom:pz,dark})));
        if(image===null||image===undefined)return null;
        if(framePaper.version===key){
            paperShown={key,zoom:pz,identity,w,h,dark};
        }else if(paperShown&&paperShown.key===framePaper.version&&paperShown.identity===identity&&
                 paperShown.w===w&&paperShown.h===h&&paperShown.dark===dark){
            pz=paperShown.zoom;g=paperRaster(w,h,pz);
        }else return null;
        const px=((s.x%g.step)+g.step)%g.step, py=((s.y%g.step)+g.step)%g.step;
        return {image,w:g.W,h:g.H,left:px-g.step,top:py-g.step};
    }
    // Some hosts do not render again when a pending SVG lands (only Images.State is exposed);
    // while a frame is pending, re-render on a bounded schedule until it promotes. Each new
    // revision restarts the budget, and reset/close invalidates outstanding waiters.
    const SETTLE_WAITS=[.03,.03,.05,.08,.12,.2,.2,.3,.3,.5,.5,1,1,1,1,2];
    let settleStep=0,settleGen=0,settling=false,settleRev="";
    const framePending=()=>frame.pending!==null&&frame.pending!==undefined;
    function settleLater(){
        if(settling||settleStep>=SETTLE_WAITS.length)return;
        const wait=SETTLE_WAITS[settleStep++],gen=settleGen;
        const t=typeof task!=="undefined"?task:null;
        if(t&&typeof t.spawn==="function"&&typeof t.wait==="function"){
            settling=true;
            t.spawn(async()=>{
                try{await t.wait(wait);}catch(_){}
                if(gen!==settleGen)return;
                settling=false;refresh();
            });
        }
    }
    function settleRearm(){
        if(settling&&settleStep>=4){settleGen++;settling=false;}
        settleStep=0;
        if(framePending())settleLater();
    }
    function settleStop(){settleGen++;settling=false;settleStep=0;settleRev="";}
    // ------------------------------------------------------------------ images --
    // Host services are optional: a missing one only disables its flow (see canvas-images.js).
    let Wk=null, Sys=null;
    try{Wk=ctx.GetService("Workspace")||null;}catch(_){Wk=null;}
    try{Sys=ctx.GetService("System")||null;}catch(_){Sys=null;}
    const has=(o,n)=>!!o&&typeof o[n]==="function";
    const imageSupported=has(Wk,"PickFileAsync");
    const clipboardSupported=has(Sys,"ClipboardImageAsync");
    // One primitive for "this board, this session, this server": it is read live (the server may
    // change between renders), so every await in an import can tell the board moved.
    // The epoch is what makes close→reopen of the SAME board a different origin: without it an
    // import or paste already waiting on the host would land in the panel that replaced it (ABA).
    // It also covers leaving a board and coming back before the host answered.
    let panelEpoch=0, panelWasOpen=false;
    const originNow=()=>JSON.stringify([servers.Current()||"",panel.key,panel.sessionId,panelEpoch]);
    let lockedNow;   // assigned below, once the lock exists
    const channel=createImageChannel({
        origin:originNow,
        locked:()=>lockedNow?lockedNow():false,
        pickFile:has(Wk,"PickFileAsync")?o=>Wk.PickFileAsync(o):null,
        relativePath:has(Wk,"Relative")?p=>Wk.Relative(p,panel.directory):null,
        // No host call turns a stored relative path back into a host path: the project directory
        // plus the path is built here and the adapter proves it by round trip through Relative.
        absolutePath:rel=>panel.directory?joinPath(panel.directory,rel):null,
        stat:has(Wk,"StatAsync")?p=>Wk.StatAsync(p):null,
        readBytes:has(Wk,"ReadBytesAsync")?p=>Wk.ReadBytesAsync(p):null,
        fromEncoded:has(images,"FromEncoded")?b=>images.FromEncoded(b):null,
        imageState:has(images,"State")?id=>images.State(id):null,
        releaseImage:has(images,"Release")?id=>images.Release(id):null,
        clipboardImage:has(Sys,"ClipboardImageAsync")?()=>Sys.ClipboardImageAsync():null,
        onChange:()=>refresh()});
    let note=null, noteSeq=0, placing=null, rehydrating=false, rehydrateAgain=false, rehydrateIdle=false, surfaceKey=null;
    const missing=new Map(), loadingIds=new Set(), polling=new Set();
    // The board callback is read at render, on Store.Changed, and right before a toggle/write.
    const lock=canvasLock(ctx,options,()=>({open:panel.open,key:panel.key,sessionId:panel.sessionId,
        directory:panel.directory,server:servers.Current()||"",renderedServer:panel.server}),refresh);
    lockedNow=()=>!!(lock&&lock.value());
    const editorOf=e=>e&&e.kind==="sticky"?noteEd:textEd;
    // Losing the window's focus drops a sweep in progress: it must never confirm afterwards.
    if(ctx.FocusChanged&&ctx.FocusChanged.Connect)ctx.FocusChanged.Connect(focused=>{
        if(!focused){
          const wasPan=!!pan||middleDown;
          pan=null;middleDown=false;
          const g=s&&s.drag;
          if(g&&g.tool==="erase"){m.cancel(s);dirty();}
          else if(g&&g.tool==="hand"){m.cancel(s);endCamera();}
          else if(wasPan||zoomBurst)endCamera();
        }
    });
    function dirty(){rev++;refresh();}
    const canTime=()=>{const t=typeof task!=="undefined"?task:null;return !!(t&&typeof t.delay==="function");};
    const camDirty=()=>!!baked&&(baked.x!==s.x||baked.y!==s.y||baked.z!==s.zoom);
    // Wheel/trackpad bursts have no release: one timer is re-armed after the last input and then
    // asks for the full frame. Pointer pans finish explicitly on release.
    function armCamera(){
      if(camTimer)return;
      if(!canTime()){if(camDirty())dirty();return;}
      const gen=camGen, token=camSeq;
      camTimer=true;
      task.delay(CAM_HOLD,()=>{
        if(gen!==camGen)return;
        if(token!==camSeq){camTimer=false;armCamera();return;}
        camTimer=false;
        if(pan||(s&&s.drag&&s.drag.tool==="hand")){
          // A pointer gesture caught the burst before it settled: drop the burst now so its
          // release cannot leave a low-resolution frame on screen.
          if(zoomBurst){zoomBurst=false;frozenZoom=null;dirty();}
          return;
        }
        if(zoomBurst){zoomBurst=false;frozenZoom=null;dirty();return;}
        if(camDirty())dirty();else refresh();
      });
    }
    function cameraMoved(){
      camSeq++;
      if(!canTime()){if(camDirty())dirty();else refresh();return;}
      refresh();armCamera();
    }
    function endCamera(){
      camGen++;camTimer=false;zoomBurst=false;frozenZoom=null;
      if(camDirty()||frame.pending!=null)dirty();else refresh();
    }
    // Zoom buttons: a bounded fast frame keeps the percentage responsive while clicks arrive;
    // one timer after the last click asks for the full raster and resets the burst.
    function zoomMoved(){
      camSeq++;
      if(!canTime()){zoomBurst=false;frozenZoom=null;dirty();return;}
      if(!zoomBurst)frozenZoom=paperShown&&paperShown.key===framePaper.version?paperShown.zoom:(baked&&baked.z!==undefined?baked.z:s.zoom);
      zoomBurst=true;dirty();armCamera();
    }
    // Best-effort: after an explicit canvas action, put the keyboard back on the paper so the
    // next Ctrl/Cmd+V stays in the Canvas. A host without Layout.Focus, a hidden/closed panel or
    // a locked board is ignored. Never call this from a render, a paper press, a picker/clipboard
    // completion, a lock, a menu toggle, or a blur: those keep the focus they already have.
    function focusCanvas(){
        try{
            if(!panel.open||panelState()!=="visible"||lockedNow())return;
            if(layout&&typeof layout.Focus==="function")layout.Focus("paper");
        }catch(_){/* optional host */}
    }
    // Our own write must not look like an external update on the next render: it would reload
    // the document and clear undo. An external write still moves the version past this stamp.
    // The Store only ever receives what a reload can rebuild: vectors plus image pieces that point at
    // a validated project file. A pasted capture, a handle or a token never reaches it (forStore).
    function persist(){ if(panel.key){ store.Set(panel.key,m.image.forStore(s.doc)); stamp=store.Version(); } }
    // Tokens no copy of the document (doc + undo + redo) can reach any more are given back to the host.
    function pruneTokens(){ if(!s)return; for(const t of m.image.prune(s))channel.release(t); }
    function update(saved){
        // The last line of defense: a lock from another window that has not re-rendered yet
        // still refuses the write. Pan/zoom never call update().
        if(lockedNow()){
            if(s&&s.drag&&s.drag.tool!=="hand")m.cancel(s);
            dirty(); return false;
        }
        if(saved) persist(); pruneTokens(); dirty(); return true;
    }
    // Adopts another window's board: its vectors and file references win, this session's own pasted
    // captures stay (same board only; the server was checked by the caller). Returns whether anything
    // changed; a capture-only difference is not a change and costs no history.
    function adoptExternal(){
        const latest=m.clean(store.Get(panel.key));
        const r=m.image.reconcile(s,latest,{sameBoard:servers.Current()===panel.server});
        if(!r.changed) return false;
        s.doc=r.doc; s.sel=-1; s.selSet=null; s.drag=null; s.past=[]; s.future=[]; rev++;
        pruneTokens(); queueRehydrate();
        return true;
    }
    // Before a gesture commits, a write from another window must win: reload its board and drop
    // the local gesture instead of persisting over it.
    function reconcile(){
        if(!panel.key) return true;
        const current=store.Version();
        if(current===stamp) return true;
        stamp=current;
        return !adoptExternal();
    }
    function panelState(){
        if(!panel.open||!panel.sessionId) return "closed";
        try{ return layout.PanelState("main",panel.sessionId)||"closed"; }
        catch(_){ return "closed"; }
    }
    function currentPanel(){
        return {open:panel.open,state:panelState(),sessionId:panel.sessionId,
            directory:panel.directory,key:panel.key};
    }
    // -------------------------------------------------------------- in-place editor --
    // Texto and Nota adhesiva open a native field exactly where the paper was pressed. The
    // single `edit` record is the only owner of the draft: every exit (Enter, leaving the field,
    // Escape, a click on the paper, a tool change, another board/server/panel, the lock) goes
    // through closeEdit, which clears `edit` BEFORE anything else, so a second event for the same
    // draft (Submitted + blur, say) finds nothing to do and can never commit twice.
    const draftOf=(e,value)=>{
        const text=String(value==null?"":value);
        if(e.kind==="text"){
            const n=text.trim().length;
            return {empty:!m.text.normalize(text),over:false,chars:n,max:160};
        }
        const o=e.original;
        const opts={width:o?m.sticky.width(o):m.sticky.width({w:s.style.stickyWidth}),
            fontSize:o?m.sticky.size(o):m.sticky.size({fontSize:s.style.stickyFont})};
        const empty=!text.trim(), ok=!empty&&m.sticky.normalize(text,opts)!==null;
        const lines=empty?0:T.wrapText(T.stickyText(text),opts.width-2*T.STICKY.padding,opts.fontSize).length;
        const message=!empty&&!ok?(text.length>m.sticky.MAX_CHARS?"Máximo "+m.sticky.MAX_CHARS+" caracteres":"Máximo "+m.sticky.MAX_LINES+" líneas"):"";
        return {empty,over:!empty&&!ok,chars:text.length,max:m.sticky.MAX_CHARS,lines,maxLines:m.sticky.MAX_LINES,message,opts};
    };
    function sameDestination(e){
        const server=servers.Current()||"";
        return panel.open&&e.key===panel.key&&e.server===panel.server&&e.server===server&&
            e.session===panel.sessionId&&e.directory===panel.directory;
    }
    function clearEditors(){
        for(const ed of [textEd,noteEd]){ try{ed.SetText("");}catch(_){/* a fresh editor starts empty */} }
    }
    function unwireEdit(e){
        if(e&&typeof e.unwire==="function"){ try{e.unwire();}catch(_){/* optional host */} }
    }
    function dropEdit(){
        if(!edit)return false;
        const e=edit;
        edit=null; unwireEdit(e); clearEditors(); return true;
    }
    function openEdit(kind,mode,x,y,index){
        if(lockedNow()||!s||!panel.key)return false;
        if(!closeEdit("commit"))return false;
        const o=mode==="edit"?s.doc[index]:null;
        if(mode==="edit"&&(!o||o.type!==kind))return false;
        const p=o?o.p[0]:m.world(s,x,y);
        edit={token:++token,kind,mode,index:mode==="edit"?index:-1,original:o,p,sx:x,sy:y,
            cam:{x:s.x,y:s.y,zoom:s.zoom},key:panel.key,server:panel.server,session:panel.sessionId,
            directory:panel.directory,
            armed:false,pumping:false,tries:0,inside:false,selected:false};
        wireDraft(edit);
        if(mode==="edit"){ m.selectOnly(s,index); }
        else m.clearSelection(s);
        editorOf(edit).SetText(o?o.text:"");
        dirty();
        return true;
    }
    // Closes the editor and reports what happened. `rejected` is true only when a commit reached
    // writeDraft and its destination/lock/reconcile guards refused it; an empty commit is not a
    // rejection. closeEdit keeps its old boolean contract: false only when a draft must stay open
    // (a sticky over its limit), so the text is never thrown away to make room for a click.
    function closeEditResult(owner,mode){
        if(!owner)return {closed:true,rejected:false};
        // A callback rendered for draft A must never read, clear or write draft B.
        if(edit!==owner)return {closed:false,rejected:false,stale:true};
        const e=owner;
        if(mode==="commit"){
            const value=editorOf(e).Text(), d=draftOf(e,value);
            if(d.over){ refresh(); return {closed:false,rejected:false}; }
            edit=null; unwireEdit(e); clearEditors();
            if(d.empty){ dirty(); return {closed:true,rejected:false}; }
            return {closed:true,rejected:!writeDraft(e,value)};
        }
        edit=null; unwireEdit(e); clearEditors(); dirty();
        return {closed:true,rejected:false};
    }
    function closeEdit(mode){ return closeEditResult(edit,mode).closed; }
    // A deliberate editor exit (Enter, Aceptar, Esc) returns the keyboard to the paper only when
    // the owner is still the current draft, the same ticket, board, session, directory, server,
    // visible panel and unlocked board still hold, and the commit was not refused. A stale
    // callback for A is a no-op before it can read or close B. A blur, a press elsewhere, a tool
    // change or a lock never uses this helper.
    function closeEditAndFocus(owner,mode){
        if(!owner||edit!==owner)return;
        const e=owner;
        const same=panel.open&&e.key===panel.key&&e.server===panel.server&&
            e.server===(servers.Current()||"")&&e.session===panel.sessionId&&e.directory===panel.directory;
        const r=closeEditResult(owner,mode);
        if(!r.closed||edit||(mode==="commit"&&r.rejected))return;
        if(!same||panelState()!=="visible"||lockedNow())return;
        focusCanvas();
    }
    function writeDraft(e,value){
        // A lock, another board, another server or a hidden panel since the editor opened:
        // the draft is dropped, nothing is written there or here.
        if(lockedNow()||!sameDestination(e)||panelState()!=="visible"){ dirty(); return false; }
        const fresh=reconcile();
        if(e.mode==="edit"&&(!fresh||s.doc[e.index]!==e.original)){ dirty(); return false; }
        // The press point is exact while the camera is where it was; after a pan/zoom the same
        // document point is projected through the new camera.
        const same=s.x===e.cam.x&&s.y===e.cam.y&&s.zoom===e.cam.zoom;
        const sx=same?e.sx:e.p[0]*s.zoom+s.x, sy=same?e.sy:e.p[1]*s.zoom+s.y;
        let ok;
        if(e.kind==="text") ok=e.mode==="new"?m.text.create(s,sx,sy,value,{})>=0:m.text.edit(s,e.index,value);
        else ok=e.mode==="new"?m.sticky.create(s,sx,sy,value,{})>=0:m.sticky.edit(s,e.index,value);
        if(e.mode==="new")m.clearSelection(s);
        const saved=update(ok);
        return !!ok&&!!saved;
    }
    // The field is mounted by the render after the press, and the host moves focus to the paper
    // as the press lands: ask for focus on the frames that follow until it sticks (bounded).
    function pumpFocus(e){
        if(e.pumping)return;
        e.pumping=true;
        const step=()=>{
            if(edit!==e)return;
            const ed=editorOf(e);
            // Once the field has had focus the editor never pulls it back: a later blur is the
            // person leaving (or the host's own blink), and a stale retry must not undo it.
            if(!e.armed){ try{ if(ed.Focus)ed.Focus(); }catch(_){/* the field may not be mounted yet */} }
            let focused=false;
            try{ focused=ed.Focused?!!ed.Focused():false; }catch(_){focused=false;}
            if(focused){
                e.armed=true;
                if(e.mode==="edit"&&!e.selected){ e.selected=true; try{ if(ed.SelectAll)ed.SelectAll(); }catch(_){/* optional */} }
                return;
            }
            if(e.armed)return;
            if(++e.tries<14)later(step,.04);
        };
        later(step,0);
    }
    // Editor signals are per draft, not per shared Editor: a late Submitted/KeyPressed/FocusChanged
    // from draft A must never reach draft B. The owner check is repeated in every callback so a
    // host that cannot disconnect is still safe.
    function wireDraft(e){
        const ed=editorOf(e), off=[];
        const on=(sig,f)=>{ if(sig&&typeof sig.Connect==="function"){ const c=sig.Connect(f); if(c&&typeof c.Disconnect==="function")off.push(c); } };
        const current=()=>edit===e;
        on(ed.Changed,()=>{ if(current())refresh(); });
        on(ed.Submitted,()=>{ if(current())closeEditAndFocus(e,"commit"); });
        on(ed.KeyPressed,key=>{ if(current()&&key==="Escape")closeEditAndFocus(e,"cancel"); });
        on(ed.FocusChanged,focused=>{
            if(!current())return;
            if(focused){ e.armed=true; return; }
            // A blur before the field ever had focus is the host settling the press that opened
            // it, and a blur while the pointer is over the editor's own card is a press on its
            // buttons: neither leaves the editor. The host also blinks focus (true, false, true)
            // as a field mounts, so a blur only counts once focus has stayed away for a moment.
            // Anything else is leaving the editor, which confirms.
            if(!e.armed||e.inside)return;
            later(()=>{
                if(edit!==e||e.inside)return;
                let back=false;
                try{ back=ed.Focused?!!ed.Focused():false; }catch(_){back=false;}
                if(!back)closeEdit("commit");
            },LEAVE_S);
        });
        e.unwire=()=>{ for(const c of off){ try{c.Disconnect();}catch(_){/* optional host */} } off.length=0; };
    }
    // ----------------------------------------------------------- note resize handle --
    // The handle is painted by art.js on the selected free note; the surface owns the pointer, so
    // the press is recognised here against the same point (a 14 pt grab radius, screen space).
    function selectedNote(){
        if(s.tool!=="select"||lockedNow()||edit)return null;
        const sel=m.selection(s);
        if(sel.length!==1)return null;
        const o=s.doc[sel[0]];
        return o&&o.type==="text"?{o,index:sel[0]}:null;
    }
    function onHandle(e,note){
        const h=handleAt(note.o,s.zoom);
        return Math.hypot(e.x-(h[0]*s.zoom+s.x),e.y-(h[1]*s.zoom+s.y))<=GRAB;
    }
    function startResize(e){
        const note=selectedNote();
        if(!note||!onHandle(e,note))return false;
        const o=note.o;
        s.drag={tool:"resize",index:note.index,orig:o,preview:o,size:T.size(o),start:T.size(o),
            anchor:m.text.anchor(o),handle:m.text.handle(o),grab:m.world(s,e.x,e.y)};
        handleHot=true; dirty();
        return true;
    }
    function moveResize(e){
        const g=s.drag, p=m.world(s,e.x,e.y);
        const pt=[g.handle[0]+p[0]-g.grab[0],g.handle[1]+p[1]-g.grab[1]];
        // Half-point steps keep stored sizes tidy; the model clamps to its own bounds.
        const next=m.text.normalizeSize(Math.round(m.text.sizeFromDrag(g.start,g.anchor,g.handle,pt)*2)/2);
        g.size=next;
        g.preview=next===g.start?g.orig:m.text.resized(g.orig,next);
    }
    function finishResize(){
        const g=s.drag; s.drag=null;
        if(!g||g.size===g.start){ dirty(); return; }
        // Another window's write wins: reload and drop the resize rather than persist over it.
        if(!reconcile()||s.doc[g.index]!==g.orig||!panel.key){ dirty(); return; }
        update(m.text.resize(s,g.index,g.size));
    }
    function nudgeSize(dir){
        const note=selectedNote();
        if(!note||lockedNow())return false;
        const cur=T.size(note.o);
        const next=dir>0?Math.max(cur+1,Math.round(cur*1.15)):Math.min(cur-1,Math.round(cur/1.15));
        if(next===cur)return false;
        const changed=m.text.resize(s,note.index,next);
        const saved=update(changed);
        return !!changed&&!!saved;
    }
    // ---------------------------------------------------------------- Cursor + double click --
    // After a Cursor press, a second press on the same note/card (close in time and place)
    // opens its editor. The host gives no click count, so the first press is armed here.
    function afterCursorPress(e){
        const o=s.sel>=0&&!s.selSet?s.doc[s.sel]:null;
        if(!o||(o.type!=="text"&&o.type!=="sticky")){dbl=null;return false;}
        const now=clock();
        if(dbl&&dbl.o===o&&Math.hypot(e.x-dbl.x,e.y-dbl.y)<=DOUBLE_PX&&(now===null||dbl.at===null||now-dbl.at<=DOUBLE_MS)){
            dbl=null; m.cancel(s);
            if(openEdit(o.type,"edit",e.x,e.y,s.sel))return true;
            dirty(); return true;
        }
        const armed={o,x:e.x,y:e.y,at:now};
        dbl=armed;
        later(()=>{ if(dbl===armed)dbl=null; },DOUBLE_MS/1000);
        return false;
    }
    // -------------------------------------------------------------- images: flows --
    const sleep=sec=>new Promise(res=>later(res,sec));
    function setNote(text,error){
        if(!text){ if(note){note=null;refresh();} return; }
        const id=++noteSeq; note={id,text,error:!!error}; refresh();
        later(()=>{ if(note&&note.id===id){note=null;refresh();} },NOTE_S);
    }
    // One look at a decode that was still loading when it was bound: bounded, and it ends on its own
    // when the entry is ready, dropped (another board, closed) or LOAD_TRIES looks have passed.
    function watchDecode(token){
        if(polling.has(token)) return;
        polling.add(token);
        const step=k=>{
            const r=channel.poll(token);
            if(r.ok&&r.status==="loading"&&k<LOAD_TRIES&&polling.has(token)){ later(()=>step(k+1),LOAD_S); return; }
            polling.delete(token); dirty();
        };
        later(()=>step(0),LOAD_S);
    }
    // A project file that is on the board but has no picture yet (a reload, another window's board,
    // an unlock) is read again by its validated relative path, one at a time. Whatever cannot be read
    // stays a visible card with the reason; nothing is copied, written or read outside the project.
    // A request that arrives while a rehydration is already running is remembered, not dropped:
    // the running pass may have picked its piece before the board adopted another path.
    function queueRehydrate(){ later(runRehydrate,0); }
    function runRehydrate(){ if(rehydrating){ rehydrateAgain=true; return; } rehydrateAll(); }
    // Called by the import/paste flow once the host answer arrived (its own finally already gave
    // the channel back): a read that found the channel busy runs now, once, and only if the panel
    // is open — a closed panel re-reads its board when it reopens.
    function releaseRehydrateWait(){
        if(!rehydrateIdle) return;
        rehydrateIdle=false;
        if(panel.open&&s) queueRehydrate();
    }
    async function rehydrateAll(){
        if(rehydrating||!s) return;
        rehydrating=true;
        try{
            for(let guard=0;guard<64&&s;guard++){
                const piece=s.doc.find(o=>o&&o.type==="image"&&o.source==="file"&&o.path&&!m.image.token(s,o.id)&&!missing.has(m.image.entryKey(o)));
                if(!piece) break;
                const origin=originNow(), board=active, key=m.image.entryKey(piece);
                loadingIds.add(key); refresh();
                // Rehydration is a plain read of a file the board already references, so it is the
                // one path allowed on a locked (read-only) board: it never writes, imports or pastes.
                let r; try{ r=await channel.rehydrate(origin,piece.path,{readOnly:true}); }catch(_){ r={ok:false,code:"host"}; }
                loadingIds.delete(key);
                if(originNow()!==origin||active!==board||!s){ if(r.ok)channel.release(r.entry.token); break; }
                // The same id may have been reused for another path (or a capture) while the host
                // was reading. Neither outcome belongs to the piece that replaced it.
                const now=s.doc.find(o=>o&&o.type==="image"&&o.id===piece.id);
                const sameIdentity=!!now&&m.image.sameIdentity(now,piece);
                if(r.ok){
                    if(sameIdentity&&m.image.bind(s,piece.id,r.entry.token)) { if(r.entry.status!=="ready")watchDecode(r.entry.token); }
                    else channel.release(r.entry.token);
                } else if(r.code==="busy"){
                    // Another host flow owns the channel: this read is not an error. Wait for that
                    // flow to release it and run ONE more pass from there (no timers, no loop).
                    rehydrateIdle=true; break;
                } else if(r.code==="origin"||r.code==="closed"){ break; }
                else if(sameIdentity) missing.set(key,reasonFor(r));
                // else: the id now names another piece; this failure is not about it, and the loop
                //       picks the new piece on its next turn (same bounded 64-step pass).
                dirty();
            }
        } finally { rehydrating=false; if(rehydrateAgain){rehydrateAgain=false;queueRehydrate();} refresh(); }
    }
    // Import (picker) or paste (clipboard) one picture. Every await is followed by the same checks: the
    // board/session/server must be the one the action started on, the panel visible, the board not
    // locked and the Store version current. If any fails the handle is released and NOTHING is
    // written or added to the history.
    async function importImage(kind){
        if(!s||!panel.key) return;
        // The result note is painted above the bars: an open overflow menu must not hide it.
        moreOpen=false;
        if(lockedNow()){ setNote(photos.messageFor({ok:false,code:"locked"}).text,true); return; }
        if(placing){ setNote("Ya hay una imagen en curso.",false); return; }
        if(!closeEdit("commit")) return;
        const origin=originNow(), board=active;
        placing={kind,origin}; refresh();
        let r;
        try{ r=kind==="file"?await channel.importFile(origin):await channel.importClipboard(origin); }
        catch(_){ r={ok:false,code:"host"}; }
        // Only clear OUR in-flight marker: after a close/reopen a newer import may already own it.
        finally{ if(placing&&placing.origin===origin) placing=null; releaseRehydrateWait(); }
        if(!r.ok){ const msg=photos.messageFor(r); setNote(msg.text,msg.error); refresh(); return; }
        await placeImported(r.entry,origin,board);
        queueRehydrate();
        releaseRehydrateWait();
    }
    async function placeImported(entry,origin,board){
        const drop=text=>{ channel.release(entry.token); setNote(text,true); dirty(); };
        let e=entry;
        for(let i=0;e.status!=="ready";i++){
            if(originNow()!==origin||active!==board){ channel.release(entry.token); return; }
            if(lockedNow()) return drop(photos.messageFor({ok:false,code:"locked"}).text);
            if(i>=LOAD_TRIES) return drop("La imagen tardó demasiado en decodificarse.");
            const r=channel.poll(entry.token);
            if(!r.ok){ const msg=photos.messageFor(r); setNote(msg.text||"No se pudo decodificar la imagen.",true); dirty(); return; }
            if(r.status==="ready"){ e=r.entry; break; }
            await sleep(LOAD_S);
        }
        if(!s||originNow()!==origin||active!==board||panelState()!=="visible") { channel.release(entry.token); return; }
        if(lockedNow()) return drop(photos.messageFor({ok:false,code:"locked"}).text);
        if(!reconcile()) return drop("El tablero cambió en otra ventana: no se agregó la imagen.");
        const idx=m.image.create(s,panel.w/2,panel.h/2,{token:e.token,source:e.source,path:e.path,width:e.width,height:e.height});
        if(idx<0) return drop("No se pudo agregar la imagen.");
        // The new picture is selected with the Cursor, so it can be moved right away.
        m.selectOnly(s,idx); s.tool="select"; savedTool="select";
        update(true);
        setNote(e.source==="clipboard"?photos.TEMP_NOTE:"",false);
    }
    // The MCP tool call: validation happens before any mutation; one commit is one undo step.
    function call(args,context){
        if(!s) throw new Error("canvas_draw: panel: Canvas has not rendered yet. Open it with /canvas, then call again. Nothing was drawn");
        // The Store is per server. Never persist the rendered document into another server's bucket.
        const server=servers.Current()||"";
        if(server!==panel.server){
            refresh();
            throw new Error("canvas_draw: store: the window's server changed since the Canvas panel rendered. Nothing was drawn; retry after the panel refreshes");
        }
        draw.destination(currentPanel(),context);
        // Read the lock at call time, not only at render: another window may have locked the
        // board after this one painted it. Nothing is mutated or persisted in this branch.
        if(lockedNow()) throw new Error("canvas_draw: locked: this board is read-only. Unlock it in the Canvas panel, then call again. Nothing was drawn");
        // Another window may have written since this panel rendered. A stale document must never
        // overwrite that ink: compare the same board's latest value, ignoring key order only.
        if(panel.key){
            const current=store.Version();
            if(current!==stamp){
                const latest=m.clean(store.Get(panel.key));
                // The Store holds the projection a reload can rebuild: compare against that, not
                // against memory (a pasted capture is memory-only), and never by key order.
                if(!m.image.sameStored(latest,s.doc)){
                    refresh();
                    throw new Error("canvas_draw: store: the Canvas changed in another window and is not reflected here yet. Nothing was drawn; retry after the panel refreshes");
                }
                stamp=current;
            }
        }
        const result=draw.apply(s,{w:panel.w,h:panel.h,x:s.x,y:s.y,zoom:s.zoom},args);
        update(true);
        return {ok:true,added:result.added,total:result.total,rev,undo:s.past.length,
            redo:s.future.length,viewport:result.viewport,bounds:result.bounds};
    }
    const spec={name:"canvas_draw",description:DESCRIPTION,inputSchema:draw.schema(),call};
    const registered=ctx.AddMcpTool(spec);
    if(!registered) throw new Error("canvas_draw: the host did not register the MCP tool");
    ctx.AddCommand({id:"open",title:"Abrir Canvas",slash:{name:"canvas"},run:()=>layout.OpenPanel("main")});
    ctx.AddPanel({id:"main",title:"Canvas",icon:"canvas",launcher:true,width:440,
        onClose:()=>{panel.open=false;panel.state="closed";panelEpoch++;panelWasOpen=false;settleStop();camGen++;camTimer=false;zoomBurst=false;frozenZoom=null;paperShown=null;baked=null;pendingBake=null;frame.reset();framePaper.reset();glyphs.release();samples.release();moreOpen=false;active=null;pan=null;middleDown=false;dbl=null;handleHot=false;dropEdit();if(s)m.cancel(s);
            // Closing releases every handle and drops what was in flight; a pasted capture dies here,
            // a project file comes back by path when the panel reopens.
            channel.releaseAll();placing=null;note=null;missing.clear();loadingIds.clear();polling.clear();if(s)s.assets.clear();},
        render:(view,props)=>{
            const id=m.key(props.directory,props.sessionId), server=servers.Current()||"";
            const identity=JSON.stringify([server,id]);
            const current=store.Version();
            const w=Math.max(1,Math.floor(props.width)), h=Math.max(1,Math.floor(props.height));
            panel.open=true; panel.sessionId=props.sessionId||""; panel.directory=props.directory||"";
            panel.key=id; panel.w=w; panel.h=h; panel.server=server;
            if(active!==identity){
                // Another board or server: its draft, double-click and handle state die with the
                // old one and nothing is written to either board.
                dropEdit(); dbl=null; handleHot=false;
                settleStop();camGen++;camTimer=false;camSeq++;zoomBurst=false;frozenZoom=null;paperShown=null;baked=null;pendingBake=null;
                frame.reset(); framePaper.reset(); s=m.state(id?store.Get(id):[]); active=identity; clearEditors(); pan=null; middleDown=false;
                // A different board starts from its own state: do not carry the previous board's
                // lock transition or tool into it. Its pictures go with it: every handle of
                // another board/server is released and nothing in flight can land here.
                wasLocked=false; savedTool=s.tool; rev++;
                placing=null; note=null; missing.clear(); loadingIds.clear(); polling.clear();
                // Leaving a board also invalidates whatever was in flight for it, even if the
                // person comes back to the same board before the host answers.
                panelEpoch++;
                channel.retain(originNow());
                queueRehydrate();
            } else if(!panelWasOpen){
                // The panel was closed (it released every handle) and is back on the same board:
                // its saved file references are read again, locked or not.
                queueRehydrate();
            } else if(id && current!==stamp){
                if(adoptExternal()&&edit&&edit.mode==="edit"&&s.doc[edit.index]!==edit.original)dropEdit();
            }
            panelWasOpen=true;
            stamp=current;
            // The scheme is part of the picture's identity: a flip repaints on the other paper.
            const nowDark=scheme.dark(view);
            if(nowDark!==dark){dark=nowDark;rev++;}
            const C=theme.pick(theme.chrome,dark), paper=ui.hex(C.paper);
            // Read-only: a transition to locked drops any gesture and parks the tool on Mano, so
            // the only thing a pointer can do is pan; unlocking restores the previous tool.
            const locked=lockedNow();
            if(locked&&!wasLocked){m.cancel(s);if(s.tool!=="hand")savedTool=s.tool;s.tool="hand";m.clearSelection(s);moreOpen=false;dropEdit();rev++;}
            else if(!locked&&wasLocked){if(s.tool==="hand")s.tool=savedTool;rev++;queueRehydrate();}
            if(locked&&edit)dropEdit();
            wasLocked=locked;
            // The note under an open editor is not painted twice; the handle only exists for the
            // Cursor on one selected free note and shows its hover/drag state.
            const skip=edit&&edit.mode==="edit"?edit.index:-1;
            const handleState=!locked&&!edit&&s.tool==="select"?(s.drag&&s.drag.tool==="resize"?"active":handleHot?"hover":"rest"):false;
            // With photos on the board the picture is three layers (paper, photos, transparent ink);
            // with none it is the single unchanged layer, byte for byte what it always was.
            const layered=m.image.placements(s).length>0;
            // Drawing/moving a piece uses a small transient raster (the same picture scaled via
            // the viewBox) and returns to full detail when the gesture ends. Camera gestures keep
            // the previous full frame transformed (see previewing below).
            const fastGesture=(!!s.drag&&s.drag.tool!=="hand")||zoomBurst;
            const fastScale=fastGesture?fastScaleFor(w,h):1;
            const drawOpts=fastGesture?{scale:fastScale}:{};
            const version=[identity,w,h,rev,dark?"d":"l",skip,handleState||"-",layered?"L":"F",fastGesture?"G":"D"].join("|");
            // Reading State inside pick() subscribes this render to the pending decode.
            const image=frame.pick(version,()=>{
                // pick() promotes the previous pending frame before calling make() for the next
                // one: keep that promoted frame's camera before pendingBake is overwritten.
                if(pendingBake&&frame.version===pendingBake.version&&frame.image!=null)baked=pendingBake;
                pendingBake={version,x:s.x,y:s.y,z:s.zoom,w,h,layered};
                return images.FromSvg(svg(s,w,h,layered?{dark,skip,handle:handleState,layer:"ink",...drawOpts}:{dark,skip,handle:handleState,...drawOpts}));
            });
            if(pendingBake&&frame.version===pendingBake.version&&frame.image!=null)baked=pendingBake;
            if(settleRev!==version){settleRev=version;settleRearm();}
            if(framePending())settleLater();else settleStep=0;
            const pl=paperFor(layered,w,h,identity,dark);
            if(edit&&!edit.armed)pumpFocus(edit);
            const fn=f=>view.Handler(e=>{if(active===identity) f(e);});
            const selected=m.selection(s), multi=selected.length>1;
            // The sweep dims the photos it is about to remove, as it does for every other piece.
            const dimIds=new Set();
            if(layered&&s.drag&&s.drag.tool==="erase"&&s.drag.hit)for(const i of s.drag.hit){const o=s.doc[i];if(o&&o.type==="image")dimIds.add(o.id);}
            const photoLayer=layered?photos.layers({ui,m,s,w,h,channel,missing,loading:loadingIds,dim:dimIds,C}):null;
            const onKey=e=>{
                const k=e.key.toLowerCase(), plain=!e.mod&&!e.ctrl&&!e.alt&&!e.meta;
                const isLocked=lockedNow();
                // While an editor is open the board's history, delete and shortcuts are not
                // reachable from here: Ctrl+Z belongs to the field, never to the drawing.
                if(edit){
                    if(k==="escape")closeEditAndFocus(edit,"cancel");
                    else if(e.mod&&k==="z"){const ed=editorOf(edit);try{if(e.shift){if(ed.Redo)ed.Redo();}else if(ed.Undo)ed.Undo();}catch(_){/* optional */}}
                    return;
                }
                // Ctrl+V with the canvas focused and no editor open: read an IMAGE from the clipboard.
                // Only this handler listens (the surface must have focus); no global key binding, no
                // text is ever read or pasted, and nothing touches the chat composer.
                if(isPasteChord(e)){importImage("clipboard");return;}
                if(k==="escape"){m.cancel(s);if(!isLocked)m.clearSelection(s);moreOpen=false;handleHot=false;dirty();}
                else if(isLocked)return;
                else if(e.mod&&k==="z")update(m.history(s,!e.shift));
                else if(k==="delete"||k==="backspace")update(m.remove(s));
                else if(k==="enter"&&plain){
                    // Cursor + one selected note or card: Enter edits it, as a double click does.
                    const sel=m.selection(s), o=sel.length===1?s.doc[sel[0]]:null;
                    if(s.tool==="select"&&o&&(o.type==="text"||o.type==="sticky"))openEdit(o.type,"edit",0,0,sel[0]);
                }
                else if(plain&&(k==="+"||k==="="))nudgeSize(1);
                else if(plain&&(k==="-"||k==="_"))nudgeSize(-1);
                else if(plain&&shortcut[k]){pickTool(shortcut[k]);}
            };
            surfaceKey=e=>{if(active===identity)onKey(e);};
            // Rune may show the placeholder for a newly loaded texture on its first paint.
            // Only opaque, single-layer boards can safely cover a previous picture.
            const fallback=!layered && frame.previous!=null;
            // During camera motion show the last decoded frame transformed to the live camera.
            // Layered boards keep their cached paper/photos and transform only the ink layer;
            // their paper raster is tied to zoom, so a layered zoom waits for the settled frame.
            // Pure translation (pan) keeps the bitmap's width and height so the host draws it
            // instantly with a shifted pin. Zoom bursts use bounded fast frames instead: changing
            // an image's size makes the host crossfade it and momentarily dim the board.
            const previewing=!!baked&&baked.version===frame.version&&image!=null&&baked.w===w&&baked.h===h&&
                baked.z===s.zoom&&(baked.x!==s.x||baked.y!==s.y)&&(!layered||baked.layered);
            let previewNode=null;
            if(previewing){
                previewNode=ui.image({key:layered?"ink-preview":"canvas-preview",image,w,h,fit:"fill",pin:{left:s.x-baked.x,top:s.y-baked.y}});
            }
            const surface=ui.surface({key:"paper",w,h,...(previewing?{}:{image}),fit:"fill",focusable:true,
                label:"Lienzo. Arrastrá para dibujar; el borrador barre al arrastrar; Suprimir borra la selección. V cursor, H mano, L lazo, P lápiz, M marcador, E borrador, T texto, N nota.",placeholder:previewing||layered||fallback?ui.hex("#00000000"):paper,
                cursor:pan?"grabbing":s.drag&&s.drag.tool==="resize"||handleHot?"nesw-resize":s.tool==="hand"?"grab":s.tool==="select"?"move":s.tool==="text"?"text":"crosshair",
                onPointerDown:fn(e=>{
                    // A held middle button is a temporary Mano. It never starts a model gesture,
                    // so it works with the pen, over an object and on a locked board; while a
                    // left-button transaction is open it does nothing and leaves that gesture alone.
                    if(e.button==="middle"){
                        middleDown=true;
                        if(!s.drag)pan={x:e.x,y:e.y,px:s.x,py:s.y};
                        return;
                    }
                    if(e.button==="left"){
                        if(pan||middleDown)return;
                        // A lock can arrive between renders: refuse the write before the model
                        // creates a preview, and leave only the Mano path alive.
                        if(lockedNow()&&s.tool!=="hand"){
                            m.cancel(s);savedTool=s.tool;s.tool="hand";m.clearSelection(s);moreOpen=false;dropEdit();dirty();
                        }
                        // A click on the paper settles an open editor first. A draft over its
                        // limit stays open and the click does nothing.
                        if(edit&&!closeEdit("commit"))return;
                        if(s.tool==="text"||s.tool==="sticky"){ openEdit(s.tool,"new",e.x,e.y); return; }
                        if(s.tool==="select"&&startResize(e))return;
                        const started=m.start(s,e.x,e.y);
                        if(s.tool==="select"&&afterCursorPress(e))return;
                        // Freeze the sweep's destination; it must never commit elsewhere.
                        if(s.drag&&s.drag.tool==="erase"){
                            s.drag.board=panel.key;s.drag.server=panel.server;s.drag.session=panel.sessionId;
                        }
                        update(started);
                    }
                }),
                onPointerMove:fn(e=>{
                    if(pan){s.x=pan.px+(e.x-pan.x);s.y=pan.py+(e.y-pan.y);cameraMoved();return;}
                    if(middleDown)return;   // a middle press never feeds a left-button gesture
                    if(lockedNow()&&s.drag&&s.drag.tool!=="hand"){m.cancel(s);dirty();return;}
                    if(s.drag){
                        if(s.drag.tool==="resize")moveResize(e); else m.move(s,e.x,e.y);
                        if(s.drag.tool==="hand")cameraMoved(); else dirty();
                        return;
                    }
                    // Hover over the note's handle: a brighter handle and a resize cursor, painted
                    // only when the state changes.
                    const note=selectedNote(), hot=!!note&&onHandle(e,note);
                    if(hot!==handleHot){handleHot=hot;dirty();}
                }),
                onPointerUp:fn(e=>{
                    if(e.button==="middle"||(middleDown&&(!e.button||e.button==="none"))){
                        const moved=!!pan; middleDown=false; pan=null;
                        if(moved)endCamera();
                        return;
                    }
                    if(pan||middleDown)return;
                    const g=s.drag; if(!g)return;
                    if(lockedNow()&&g.tool!=="hand"){m.cancel(s);dirty();return;}
                    if(g.tool==="resize"){ finishResize(); return; }
                    if(g.tool==="erase"){
                        // A right/middle release never confirms the left sweep; the left release
                        // still can. The sweep may only commit to the destination it began on,
                        // even when the directory string is the same.
                        if(e.button==="right"||e.button==="middle"||e.button==="back"||
                           e.button==="forward"||e.button==="other")return;
                        const server=servers.Current()||"";
                        if(g.board!==panel.key||g.server!==panel.server||g.server!==server||
                           g.session!==panel.sessionId){m.cancel(s);dirty();return;}
                        if(!reconcile()){dirty();return;}
                    }
                    if(g.tool==="hand"){zoomBurst=false;frozenZoom=null;}
                    update(m.finish(s,e.x,e.y));
                }),
                onScroll:fn(e=>{
                    // Ctrl/Cmd/Meta+wheel is inert in the panel: the host turns it into a magnify
                    // at the app root, so a modified scroll must not pan or zoom the board.
                    if(e.mod||e.ctrl||e.meta)return;
                    // A screen-space guide must not bridge two camera frames: drop the sweep
                    // before the pan lands.
                    if(s.drag&&s.drag.tool==="erase")m.cancel(s);
                    s.x-=e.dx;s.y-=e.dy;cameraMoved();
                }),
                onKeyDown:fn(onKey)
            });
            function btn(text,label,run,pressed=false,disabled=false,width,key){
                const props={text,label,help:label,w:width,size:"small",pressed,disabled,
                    variant:pressed?"primary":"neutral",onPress:fn(run)};
                if(key)props.key=key;
                return ui.button(props);
            }
            const ink=ui.hex(C.ink), muted=ui.hex(C.muted);
            const panelStyle={gap:2,pad:4,radius:10,border:ui.hex(C.rim),fill:ui.hex(C.card),align:"center"};
            const stopSweep=()=>{if(s.drag&&s.drag.tool==="erase")m.cancel(s);};
            const zoom=f=>{stopSweep();m.scale(s,f,w/2,h/2);zoomMoved();focusCanvas();};
            // A lock can land between this render and a click. Gate before the model call itself:
            // m.history()/m.remove() mutate s.doc and s.past before update() could refuse them.
            const lockedAction=action=>()=>{ if(lockedNow())return; action(); };
            const undo=()=>{ if(update(m.history(s,true)))focusCanvas(); };
            const redo=()=>{ if(update(m.history(s,false)))focusCanvas(); };
            const deleteSel=()=>{ if(update(m.remove(s)))focusCanvas(); };
            function pickTool(tool){
                if(lockedNow()&&tool!=="hand")return;
                // A draft over its limit keeps the editor (and the tool) until it is fixed.
                if(!closeEdit("commit"))return;
                // Remember the last tool the person chose, so unlocking restores even Mano when
                // Mano was the tool before the lock; a lock transition alone must not lose it.
                savedTool=tool;
                m.cancel(s);s.tool=tool;if(tool!=="select"&&tool!=="lasso")m.clearSelection(s);moreOpen=false;handleHot=false;dbl=null;dirty();focusCanvas();
            }
            // ------------------------------------------------------------------- bars --
            // As in 0.5.0, history/zoom sit on the left and the tools on the right of ONE row
            // whenever both really fit (measured below, not guessed from a breakpoint). The
            // measure always counts the Desselección slot (so the row never jumps when a selection
            // appears), the Imagen button and the Pegar button, which take their reserved slots. Order
            // of preference: every tool at 28 pt; the four rarer shapes folded into "más" at 28; the
            // same folded at 24; otherwise two stacked bars, 28 pt when the tool row fits the panel
            // and 24 pt (the floor) when it does not. Texto, Nota, Imagen, Pegar and Eliminar are never folded.
            const hasLock=!!(lock&&lock.available());
            const GAP=2, ROW_PAD=8, ROW_GAP=6, EDGE=16;
            const histW=u=>ROW_PAD+6*u+(u<28?40:46)+6*GAP;            // undo redo delete deselect − % +
            const toolsW=(n,u)=>ROW_PAD+n*u+(n-1)*GAP;
            const extra=(imageSupported?1:0)+(clipboardSupported?1:0)+(hasLock?1:0);   // Imagen, Pegar, candado
            const nFull=tools.length+extra, nFold=tools.length-MORE.length+1+extra;
            const fits=(n,u)=>histW(u)+toolsW(n,u)+ROW_GAP+EDGE<=w;
            let unit=28, full=false, single=true;
            if(fits(nFull,28)) full=true;
            else if(fits(nFold,28)) {/* folded, 28 */}
            else if(fits(nFold,24)) unit=24;
            else { single=false; unit=toolsW(nFold,28)<=w-EDGE?28:24; }
            const glyph=unit<28?14:16;
            const ib=(key,icon,label,run,o={})=>iconButton(ui,glyphs,{key,icon,label,help:o.help||label,size:unit,glyph,text:GLYPH_TEXT[icon],
                on:o.on,disabled:o.disabled,exact:o.exact,color:C.ink,fill:"#00000000",onFill:C.chipOn,ring:C.chipOnRim,hover:C.chipHover,
                onPress:fn(run)});
            const toolButton=([id,icon,name,,key])=>ib("tool-"+id,icon,name+(key?" ("+key+")":""),()=>pickTool(id),
                {on:s.tool===id,disabled:locked&&id!=="hand"});
            // Imagen: the native picker for a file inside the project (raster only). It is a button, not
            // a tool: it does not change the current tool, and it never shows a path field.
            const imageBtn=imageSupported?ib("image","image",locked?"Imagen: el tablero está bloqueado":placing?"Imagen: ya hay una en curso":"Imagen: elegir un archivo del proyecto (PNG, JPEG, GIF o WebP)",
                lockedAction(()=>importImage("file")),{disabled:locked||!!placing,exact:true}):null;
            // Pegar: the same clipboard read as Ctrl+V, reachable without the canvas holding the
            // keyboard. Only an image is ever read (System.ClipboardImageAsync), never text and
            // never a path: a file copied in the file manager is not an image to the host.
            const pasteBtn=clipboardSupported?ib("paste","image","Pegar imagen del portapapeles",
                lockedAction(()=>importImage("clipboard")),{disabled:locked,exact:true}):null;
            const lockBtn=lock&&lock.available()?ib("lock",locked?"lock":"unlock",locked?"Edición bloqueada: solo lectura. Tocá para desbloquear":"Bloquear edición (solo lectura)",
                ()=>{m.cancel(s);dropEdit();lock.toggle(!locked);dirty();},{on:locked,exact:true}):null;
            const pct=ui.button({key:"zoom-reset",text:Math.round(s.zoom*100)+"%",label:"Restablecer vista al 100 %",help:"Restablecer vista al 100 %",
                size:"small",w:unit<28?40:46,variant:"ghost",onPress:fn(()=>{stopSweep();s.zoom=1;s.x=0;s.y=0;zoomMoved();focusCanvas();})});
            const history=[ib("undo","undo","Deshacer (Ctrl+Z)",lockedAction(undo),{disabled:locked||!s.past.length}),
                ib("redo","redo","Rehacer (Ctrl+Mayús+Z)",lockedAction(redo),{disabled:locked||!s.future.length})];
            const eraseSel=ib("delete","trash",selected.length>1?"Eliminar "+selected.length+" seleccionados (Supr)":"Eliminar selección (Supr)",
                lockedAction(deleteSel),{disabled:locked||!selected.length});
            // The host never delivers Escape to a surface (probed in test/demo/surface-probe.js),
            // so a selection is released with this button as well as with Esc where it arrives.
            const release=selected.length&&!locked?[ib("deselect","close",selected.length>1?"Quitar la selección de "+selected.length+" piezas":"Quitar la selección",
                ()=>{m.clearSelection(s);handleHot=false;dirty();focusCanvas();})]:[];
            const left=ui.row({...panelStyle,key:"bar-history"},[...history,eraseSel,...release,
                ib("zoom-out","minus","Alejar",()=>zoom(.8),{disabled:s.zoom<=.25}),pct,ib("zoom-in","plus","Acercar",()=>zoom(1.25),{disabled:s.zoom>=4})]);
            const shown=full?tools:tools.filter(t=>!MORE.includes(t[0]));
            const inMore=!full&&MORE.includes(s.tool);
            const right=ui.row({...panelStyle,key:"bar-tools"},[...shown.map(toolButton),
                ...(full?[]:[ib("more","more","Más herramientas: rectángulo, flecha, línea, elipse",()=>{moreOpen=!moreOpen;refresh();},{on:moreOpen||inMore})]),
                ...(imageBtn?[imageBtn]:[]),
                ...(pasteBtn?[pasteBtn]:[]),
                ...(lockBtn?[lockBtn]:[])]);
            const barsH=single?unit+8:2*(unit+8)+6, above=8+barsH+6;
            const bar=single
                ?ui.row({key:"bar",pin:{left:8,right:8,bottom:8},align:"end",gap:ROW_GAP},
                    full?[left,ui.spacer({grow:1}),right,ui.spacer({grow:1})]:[left,ui.spacer({grow:1}),right])
                :ui.col({key:"bar",pin:{left:8,right:8,bottom:8},align:"center",gap:ROW_GAP},[left,right]);
            const overlay=[];
            // Overflow menu: the folded shapes as labeled rows above the bars.
            if(!full&&moreOpen){
                const row=(key,icon,text,run,o={})=>ui.box({key,role:"button",focusable:true,label:text,help:text,px:8,py:6,radius:8,
                    fill:ui.hex(o.on?C.chipOn:"#00000000"),hover:ui.hex(C.chipHover),disabled:!!o.disabled,opacity:o.disabled?.38:1,
                    ...(o.disabled?{}:{onPress:fn(run)})},
                    [ui.row({gap:8,align:"center"},[ui.image({image:glyphs.image(icon,C.ink,16),w:16,h:16,fit:"fill"}),ui.text(text,{size:12,color:ink})])]);
                overlay.push(ui.col({key:"more-menu",pin:{right:8,bottom:above},gap:1,pad:4,radius:10,border:ui.hex(C.rim),fill:ui.hex(C.card),shadow:"floating"},
                    MORE.map(id=>{const t=tools.find(x=>x[0]===id);return row("tool-"+id,t[1],t[2],()=>pickTool(id),{on:s.tool===id,disabled:locked});})));
            }
            // A quiet hint above the bars says what Cursor / Mano / the current tool will do, or
            // what a multiple selection can do now.
            // Narrow panels (< 460 pt) get the short sentence so the whole hint stays readable.
            const tight=w<460, picked=tools.find(t=>t[0]===s.tool)||[];
            const hintText=locked?(tight?"Solo lectura: podés mover y hacer zoom":"Solo lectura: podés mover la vista y hacer zoom."):
                multi?(tight?selected.length+" piezas · Supr borra · × suelta":selected.length+" piezas seleccionadas · Supr las borra · × las suelta"):
                (tight?picked[5]:picked[3]);
            if(hintText&&!moreOpen&&!edit)overlay.push(ui.box({key:"hint",pin:{left:8,bottom:above},px:8,py:4,radius:8,fill:ui.hex(C.card),border:ui.hex(C.rim),maxW:Math.max(120,w-16)},
                [ui.text(hintText,{size:11,color:muted,truncate:true})]));
            // A short line above the hint for what just happened with an image (why a file was not
            // added, what was) and, quietly, for as long as a pasted capture is on the board: it is
            // not saved and goes away on reload.
            const hasCapture=s.doc.some(o=>o&&o.type==="image"&&o.source==="clipboard");
            const imgNote=note||(hasCapture?{text:photos.TEMP_NOTE,error:false}:null);
            if(imgNote&&!moreOpen&&!edit)overlay.push(ui.box({key:"image-note",role:"status",pin:{left:8,bottom:above+((hintText&&!moreOpen&&!edit)?30:0)},px:8,py:3,radius:8,
                fill:ui.hex(C.card),border:ui.hex(imgNote.error?C.error:C.rim),maxW:Math.max(120,w-16),label:imgNote.text},
                [ui.text(imgNote.text,{size:10,color:imgNote.error?ui.hex(C.error):muted,truncate:true})]));
            // Photos are composed under the transparent ink surface: paper, then each photo.
            const base=layered?[...(pl?[ui.image({key:"paper-layer",image:pl.image,w:pl.w,h:pl.h,pin:{left:pl.left,top:pl.top},fit:"fill",placeholder:paper})]:[]),...photoLayer.nodes]:[];
            // ------------------------------------------------------------ in-place editor --
            // The card sits where the paper was pressed: a free note's field starts at its
            // baseline point, a sticky card's editor has its top-left corner on the card's own.
            if(edit&&!locked){
                const e=edit, ed=editorOf(e), value=ed.Text(), d=draftOf(e,value);
                const ex=e.p[0]*s.zoom+s.x, ey=e.p[1]*s.zoom+s.y;
                const finish=()=>closeEditAndFocus(e,"commit");
                const abort=()=>closeEditAndFocus(e,"cancel");
                const hoverCard=ev=>{if(edit===e)e.inside=!!ev.entered;};
                const field=(props)=>ui.field({editor:ed,keys:["Escape"],onSubmit:fn(finish),...props});
                if(e.kind==="text"){
                    const px=e.original?T.size(e.original):T.DEFAULT;
                    const cw=Math.min(w-8,Math.max(256,Math.round(T.advance(value,clamp(px*s.zoom,12,48)))+72));
                    const left=clamp(ex-14,4,Math.max(4,w-cw-4)), top=clamp(ey-26,4,Math.max(4,h-above-70));
                    const over=d.chars>d.max;
                    overlay.push(ui.col({key:"text-editor",pin:{left,top},w:cw,gap:4,pad:6,radius:10,fill:ui.hex(C.card),border:ui.hex(C.chipOnRim),borderWidth:1.5,
                        shadow:"floating",onHover:fn(hoverCard),onPress:fn(()=>{})},[
                        field({key:"edit-text",w:cw-12,size:"small",label:"Texto de la pizarra",placeholder:"Escribí el texto"}),
                        ui.row({gap:4,align:"center"},[
                            ui.text("Enter acepta · Esc cancela",{size:10,color:muted,truncate:true}),
                            ui.spacer({grow:1}),
                            ui.text(d.chars+"/"+d.max,{size:10,color:over?ui.hex(C.error):muted}),
                            ib("edit-cancel","close","Cancelar texto (Esc)",abort,{exact:true}),
                            ib("edit-accept","check",d.empty?"Escribí algo para aceptar":"Aceptar texto (Enter)",finish,{exact:true,disabled:d.empty})])]));
                } else {
                    const cw=Math.min(w-8,264);
                    const left=clamp(ex,4,Math.max(4,w-cw-4)), top=clamp(ey,4,Math.max(4,h-above-210));
                    overlay.push(ui.col({key:"note-editor",pin:{left,top},w:cw,gap:6,pad:8,radius:10,fill:ui.hex(C.card),border:ui.hex(C.chipOnRim),borderWidth:1.5,
                        shadow:"floating",onHover:fn(hoverCard),onPress:fn(()=>{})},[
                        ui.row({gap:6,align:"center"},[
                            ui.box({w:12,h:12,radius:3,fill:ui.hex(T.STICKY.fill),border:ui.hex(T.STICKY.border)},[]),
                            ui.text("Nota adhesiva",{size:11,color:ink,weight:"semibold"}),
                            ui.spacer({grow:1}),
                            ui.text(d.chars+"/"+d.max+" · "+d.lines+"/"+d.maxLines+" líneas",{size:10,color:d.over?ui.hex(C.error):muted})]),
                        field({key:"edit-note",w:cw-16,label:"Contenido de la nota adhesiva",placeholder:"Escribí la nota",multiline:true,minH:72,maxH:132}),
                        ui.text(d.over?d.message+". Recortá el texto para aceptar.":"Enter nueva línea · Ctrl+Enter acepta · Esc cancela",
                            d.over?{size:10,color:ui.hex(C.error),role:"alert"}:{size:10,color:muted}),
                        ui.row({gap:6,align:"center"},[ui.spacer({grow:1}),
                            btn("Cancelar","Descartar la nota (Esc)",abort,false,false,undefined,"edit-cancel"),
                            ui.button({key:"edit-accept",text:"Aceptar",label:d.empty?"Escribí algo para aceptar":d.over?"La nota supera el límite":"Aceptar la nota (Ctrl+Enter)",
                                help:"Aceptar la nota (Ctrl+Enter)",size:"small",variant:"primary",disabled:d.empty||d.over,onPress:fn(finish)})])]));
                }
            }
            // ---------------------------------------------------------------- style --
            // Circles keep their own color; the ring marks the active one. "Ninguno" is a
            // hollow circle with a slash, so no fill reads as a choice and not as a missing swatch.
            const open=expanded===null?w>=500:expanded;
            const target=!multi&&selected.length?s.doc[selected[0]]:null;
            // The palette reads the selected object when there is one and the next-stroke style
            // otherwise. A selection only receives keys its type can paint; unsupported swatches
            // are visibly disabled instead of silently committing an invisible attribute. A
            // multiple selection is not styled from here: the inspector says so and stays out.
            const currentStyle=target||s.style;
            const canApply=k=>!multi&&(!target||canvasStyle.supports(target.type,k));
            const readStyle=k=>{
                if(k==="markerWidth")return target&&target.type==="marker"?target.width:canvasStyle.markerWidth(s.style);
                if(k==="markerOpacity")return target&&target.type==="marker"?target.opacity:canvasStyle.markerOpacity(s.style);
                return canvasStyle.value(currentStyle,k);
            };
            const choose=(k,val)=>{
                if(lockedNow()||multi)return;
                const prop=k==="markerWidth"?"width":k==="markerOpacity"?"opacity":k;
                const before=readStyle(k);
                s.style={...s.style,[k]:val};
                if(target&&canvasStyle.supports(target.type,k)&&val!==before){
                    if(update(m.commit(s,s.doc.map((o,j)=>j===s.sel?{...o,[prop]:val}:o))))focusCanvas();
                } else { refresh(); focusCanvas(); }
            };
            const inspector=[ui.row({gap:6,align:"center"},[
                btn(open?"Estilo  −":"Estilo  +","Alternar inspector de estilo",()=>{expanded=!open;refresh();},false,false,undefined,"style-toggle"),
                ...(open?[ui.text(multi?"Selección múltiple":target?"Objeto seleccionado":"Próximo trazo",{size:10,color:muted})]:[])])];
            function palette(k,title,values,look){
                const enabled=canApply(k);
                return ui.col({gap:3},[ui.text(title,{size:10,color:muted}),ui.row({gap:4,align:"center",wrap:true},
                    values.map(([val,name],i)=>{
                        const on=readStyle(k)===val;
                        const label=title+": "+name+(on?" (seleccionado)":"")+(enabled?"":" (no aplica)");
                        const d=look(val,on), off=locked||!enabled;
                        return ui.box({key:"pick-"+k+"-"+i,w:d.size+6,h:d.size+6,radius:(d.size+6)/2,center:true,
                            border:ui.hex(on?C.chipOnRim:"#00000000"),borderWidth:2,hover:ui.hex(C.chipHover),disabled:off,
                            opacity:off?.4:1,label,help:label,role:"button",focusable:true,
                            ...(off?{}:{onPress:fn(()=>choose(k,val))})},[d.mark]);
                    }))]);
            }
            // A contextual row: only the option group the current tool (or the selected object)
            // can use, so the inspector stays one short card instead of an endless list.
            function choiceRow(k,title,values,mark){
                const enabled=canApply(k);
                return ui.col({gap:3},[ui.text(title,{size:10,color:muted}),ui.row({gap:4,align:"center",wrap:true},
                    values.map(([val,name],i)=>{
                        const on=readStyle(k)===val;
                        const d=mark(val,on,name), off=locked||!enabled;
                        const label=title+": "+(d.help||name)+(on?" (seleccionado)":"")+(enabled?"":" (no aplica)");
                        return ui.box({key:"pick-"+k+"-"+i,w:d.w,h:d.h||24,radius:8,center:true,
                            border:ui.hex(on?C.chipOnRim:"#00000000"),borderWidth:2,
                            fill:ui.hex(on?C.chipOn:"#00000000"),hover:ui.hex(C.chipHover),
                            disabled:off,opacity:off?.4:1,label,help:d.help||label,role:"button",focusable:true,
                            ...(off?{}:{onPress:fn(()=>choose(k,val))})},[d.mark]);
                    }))]);
            }
            const dot=(val,size)=>ui.box({w:size,h:size,radius:size/2,fill:ui.hex(theme.ink(val,dark)),border:ui.hex(C.rim)},[]);
            const swatch=(val,on,size=18)=>({size,mark:val==="none"
                ?ui.box({w:18,h:18,radius:9,border:ui.hex(C.faint),borderWidth:1.5,center:true},[ui.text("∅",{size:12,color:ink})])
                :dot(val,size)});
            // Marks for the contextual row use boxes only: no new icon set, no fake icon.
            const strip=(width,height,color)=>ui.box({w:width,h:height,radius:height/2,fill:ui.hex(color)},[]);
            const strokeInk=()=>theme.ink(currentStyle.ink,dark);
            const fillInk=()=>theme.ink(currentStyle.fill==="none"?currentStyle.ink:currentStyle.fill,dark);
            // The brush chips are the real brush: the same stroke object, painted by the same
            // painter, at the width the next stroke will have (art.sample via canvas-samples).
            const penMark=(val,on,name)=>{
                const img=samples.image(val,currentStyle.ink,currentStyle.width,dark);
                const sample=img===null||img===undefined
                    ?ui.row({gap:2,align:"center"},(val==="monoline"?[3,3,3,3]:val==="pen"?[4,3,2.5,3,4]:[5,2,4,2,5]).map(hh=>strip(5,hh,strokeInk())))
                    :ui.image({image:img,w:54,h:22,fit:"fill"});
                return {w:62,h:42,help:PEN_HELP[val]||name,mark:ui.col({gap:1,align:"center"},[sample,ui.text(name,{size:9,color:on?ink:muted,weight:on?"semibold":"regular"})])};
            };
            const lineMark=(val)=>{
                const parts=val==="solid"?[strip(26,2,strokeInk())]
                    :val==="dashed"?[strip(8,2,strokeInk()),strip(8,2,strokeInk()),strip(5,2,strokeInk())]
                    :[strip(3,3,strokeInk()),strip(3,3,strokeInk()),strip(3,3,strokeInk()),strip(3,3,strokeInk())];
                return {w:42,mark:ui.row({gap:3,align:"center"},parts)};
            };
            const fillMark=(val)=>{
                if(val==="hatch") return {w:42,mark:ui.row({gap:2,align:"center"},
                    [2,2,2,2].map(()=>ui.box({w:2,h:16,radius:1,fill:ui.hex(fillInk()),opacity:.75},[])))};
                return {w:42,mark:ui.box({w:18,h:18,radius:9,fill:ui.hex(fillInk()),opacity:val==="soft"?.5:1,border:ui.hex(C.rim)},[])};
            };
            // The marker's own marks: a translucent bar as thick as the width it picks, and the
            // intensity as the percentage it paints with.
            const markerWidthMark=(val)=>({w:42,mark:ui.box({w:30,h:Math.max(3,Math.min(18,val*.6+2)),radius:8,fill:ui.hex(strokeInk()),opacity:canvasStyle.markerOpacity(target&&target.type==="marker"?{markerOpacity:target.opacity}:s.style)},[])});
            const markerOpacityMark=(val,on)=>({w:42,mark:ui.text(Math.round(val*100)+"%",{size:10,color:ink,weight:on?"semibold":"regular"})});
            if(open){
                const type=target?target.type:s.tool;
                if(multi){
                    // One short line that always fits the card (no wrapping, no truncation).
                    inspector.push(ui.text(selected.length+" piezas · Supr para borrar",{size:10,color:ink}));
                } else if(type==="marker"){
                    inspector.push(palette("ink","Trazo",INKS,(val,on)=>swatch(val,on,15)),
                        choiceRow("markerWidth","Grosor del marcador",MARKER_WIDTHS,markerWidthMark),
                        choiceRow("markerOpacity","Intensidad del marcador",MARKER_OPACITIES,markerOpacityMark));
                } else if(type==="image"){
                    // A photo is moved, deleted and undone like any piece; it has no stroke, fill or
                    // brush, so no style control is offered for it.
                    inspector.push(ui.text(target?"Imagen · Supr para borrar":"Imagen",{size:10,color:ink}));
                } else if(type==="sticky"){
                    inspector.push(ui.text("Papel y tinta propios · Enter edita",{size:10,color:muted}));
                } else if(type==="text"){
                    inspector.push(palette("ink","Trazo",INKS,(val,on)=>swatch(val,on,15)),
                        palette("opacity","Opacidad",OPACITIES,(val,on)=>({size:26,mark:ui.text(String(Math.round(val*100)),{size:10,color:ink,weight:on?"semibold":"regular"})})));
                    if(target){
                        const size=T.size(target);
                        inspector.push(ui.col({gap:3},[ui.text("Tamaño del texto",{size:10,color:muted}),
                            ui.row({gap:4,align:"center"},[
                                ib("text-smaller","minus","Reducir el texto (−)",lockedAction(()=>{ if(nudgeSize(-1))focusCanvas(); }),{disabled:locked||size<=T.MIN}),
                                ui.text(Math.round(size*10)/10+" pt",{size:11,color:ink}),
                                ib("text-larger","plus","Agrandar el texto (+)",lockedAction(()=>{ if(nudgeSize(1))focusCanvas(); }),{disabled:locked||size>=T.MAX})])]));
                    }
                } else {
                    inspector.push(palette("ink","Trazo",INKS,(val,on)=>swatch(val,on,15)),palette("fill","Relleno",FILLS,swatch),
                        palette("opacity","Opacidad",OPACITIES,(val,on)=>({size:26,mark:ui.text(String(Math.round(val*100)),{size:10,color:ink,weight:on?"semibold":"regular"})})),
                        palette("width","Grosor",WIDTHS,(val)=>({size:20,mark:ui.box({w:Math.max(3,Math.min(16,val*1.2+3)),h:Math.max(3,Math.min(16,val*1.2+3)),
                            radius:8,fill:ink},[])})));
                    if(type==="pen") inspector.push(choiceRow("penMode","Pincel",canvasStyle.PEN_MODES,penMark));
                    if(type==="line"||type==="arrow") inspector.push(choiceRow("lineStyle","Línea",canvasStyle.LINE_STYLES,lineMark));
                    if((type==="rect"||type==="ellipse")&&canvasStyle.value(currentStyle,"fill")!=="none")
                        inspector.push(choiceRow("fillStyle","Acabado",canvasStyle.FILL_STYLES,fillMark));
                }
            }
            // Icon handles requested in this render can still fail after their first frame: look again
            // once, shortly after (icons.js re-checks every use and re-requests a failed one).
            if(glyphs.fresh())later(refresh,RECHECK_S);
            return ui.box({w,h,fill:paper,clip:true},[...base,
                ...(previewing?[previewNode]:fallback?[ui.image({key:"paper-frame",image:frame.previous,w,h,fit:"fill",pin:{left:0,top:0}})]:[]),surface,
                ui.col({...panelStyle,key:"style",gap:6,pad:8,align:"stretch",pin:{top:8,right:8},maxW:Math.min(218,w-16)},inspector),
                ...overlay,bar]);
        }});
    // The setup hands its controller to the entry; init.js ignores it. Tests use it to drive
    // the same call/undo path after the harness opens the panel.
    return {spec,call,
        context:()=>({sessionId:panel.sessionId,directory:panel.directory}),
        ready:()=>panel.open && !!s && panelState()==="visible",
        undo:()=>{ if(s&&!lockedNow()&&!edit) update(m.history(s,true)); },
        redo:()=>{ if(s&&!lockedNow()&&!edit) update(m.history(s,false)); },
        locked:()=>lockedNow(),
        editing:()=>edit?{kind:edit.kind,mode:edit.mode,index:edit.index}:null,
        // Test hooks (no product caller): the images the channel holds (no ImageId), the current note,
        // and the exact surface key handler, so a fixture can replay a key where the harness cannot
        // deliver modifiers.
        images:()=>channel.snapshot(),imageNote:()=>note?note.text:null,missingImages:()=>Array.from(missing.entries()),
        keyDown:e=>{if(surfaceKey)surfaceKey(e);},
        state:()=>s, panel:()=>currentPanel()};
};
