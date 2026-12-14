const test=require("node:test"),a=require("node:assert/strict"),crypto=require("node:crypto"),fs=require("node:fs"),path=require("node:path");
const m=require("../plugin/model"),{svg}=require("../plugin/art"),{createImageChannel}=require("../plugin/canvas-images");
const ink=(type,p,extra={})=>({type,p,ink:"#e6a5cc",fill:"none",width:3,opacity:1,...extra});
const state=(doc,extra={})=>({...m.state(doc),...extra});
const FILE={token:"asset-1",source:"file",path:"img/foto.png",width:640,height:480};
const MINI={token:"asset-s",source:"file",path:"img/mini.png",width:100,height:80};
const PNG=new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,0]);
const imageOf=(s)=>s.doc.filter((o)=>o&&o.type==="image");
// The topmost piece under a point, through the exact press path the cursor uses.
function probe(s,x,y){
    const tool=s.tool; s.tool="select"; s.drag=null;
    m.start(s,x,y);
    const index=s.sel; s.drag=null; s.tool=tool;
    return index;
}

// ------------------------------------------------------------------ placement --
test("the placed size keeps the aspect ratio, shrinks to the fit box and never upscales",()=>{
    a.deepEqual(m.image.fit(640,480),{w:480,h:360});
    a.deepEqual(m.image.fit(4000,3000),{w:480,h:360});
    a.deepEqual(m.image.fit(32,32),{w:32,h:32});
    a.deepEqual(m.image.fit(100,80),{w:100,h:80});
    for(const bad of [null,undefined,[],0,-1,NaN,Infinity,"10"]) a.equal(m.image.fit(bad,10),null,String(bad));
    a.equal(m.image.fit(10,0),null);
});

test("placing an image is one undo step and the document keeps only a relative reference",()=>{
    const s=m.state();
    const i=m.image.create(s,300,200,FILE);
    a.equal(i,0);
    a.equal(s.doc.length,1);
    a.equal(s.past.length,1,"one image is one undo step");
    const o=s.doc[i];
    a.deepEqual(Object.keys(o).sort(),["h","id","p","path","source","type","w"]);
    a.equal(o.id,"image-1");
    a.equal(o.type,"image");
    a.equal(o.source,"file");
    a.equal(o.path,"img/foto.png");
    a.deepEqual(o.p,[[60,20]],"the screen point is the center of the placed box");
    a.deepEqual([o.w,o.h],[480,360]);
    a.equal(m.image.token(s,o.id),"asset-1","the session binding stays outside the document");
    // Nothing ephemeral may reach the document, the undo history or the redo history.
    const text=JSON.stringify([s.doc,...s.past,...s.future]);
    for(const bad of ["asset-1","host-","Uint8Array","C:\\","capture","ImageId"]) a.equal(text.includes(bad),false,bad);
    // A reload through the Store keeps the piece and loses the session binding on purpose.
    const reloaded=m.state(JSON.parse(JSON.stringify(s.doc)));
    a.deepEqual(reloaded.doc,s.doc);
    a.equal(m.image.token(reloaded,"image-1"),null);
});

test("a capture is placed with no path, and an invalid asset never writes",()=>{
    const s=m.state();
    const clip={token:"asset-2",source:"clipboard",path:null,width:300,height:200};
    a.equal(m.image.create(s,10,10,clip),0);
    a.equal(s.doc[0].source,"clipboard");
    a.equal(s.doc[0].path,null);
    // The capture is memory-only for the Store, but the document and its undo keep it.
    a.equal(m.history(s,true),true);
    a.equal(imageOf(s).length,0);
    a.deepEqual(m.image.prune(s),[],"Undo can still bring the capture back");
    a.equal(m.history(s,false),true);
    a.equal(imageOf(s)[0].source,"clipboard");
    a.equal(m.image.token(s,"image-1"),"asset-2");
    // A capture that somehow carries a path still stores none.
    const sloppy=m.state();
    m.image.create(sloppy,10,10,{...clip,path:"img/x.png"});
    a.equal(sloppy.doc[0].path,null);

    const bad=m.state();
    const cases=[
        null, {}, {...FILE,token:""}, {...FILE,token:9},
        {...FILE,width:0}, {...FILE,width:NaN}, {...FILE,height:-1},
        {...FILE,source:"url"}, {...FILE,path:null}, {...FILE,path:"C:\\tmp\\a.png"},
        {...FILE,path:"../a.png"}, {...FILE,path:"a/../../b.png"},
    ];
    for(const asset of cases) a.equal(m.image.create(bad,10,10,asset),-1,JSON.stringify(asset));
    a.equal(m.image.create(bad,NaN,10,FILE),-1);
    a.equal(bad.doc.length,0);
    a.equal(bad.past.length,0,"a rejected asset does not consume undo");
    a.equal(bad.assets.size,0);
});

test("ids are stable per document and a full id range refuses the piece",()=>{
    const s=m.state([{type:"image",id:"image-2",p:[[0,0]],w:10,h:10,source:"file",path:"a.png"}]);
    m.image.create(s,10,10,{...FILE,token:"asset-3"});
    a.deepEqual(imageOf(s).map((o)=>o.id),["image-2","image-3"]);
    const full=m.state([{type:"image",id:"image-9999",p:[[0,0]],w:10,h:10,source:"file",path:"a.png"}]);
    a.equal(m.image.create(full,10,10,FILE),-1);
});

test("a deleted image never releases its number or its token to the next one",()=>{
    const s=m.state();
    m.image.create(s,100,100,{...FILE,token:"asset-A"});
    m.selectOnly(s,0);a.equal(m.remove(s),true);
    const b=m.image.create(s,300,200,{...FILE,token:"asset-B"});
    a.equal(s.doc[b].id,"image-2","a number still held by past is not reused");
    a.deepEqual([m.image.token(s,"image-1"),m.image.token(s,"image-2")],["asset-A","asset-B"]);
    a.equal(m.history(s,true),true);
    a.equal(s.doc.length,0,"the first Undo removes the second photo");
    a.equal(m.history(s,true),true);
    a.deepEqual(imageOf(s).map((o)=>[o.id,o.path]),[["image-1","img/foto.png"]],
        "the second Undo restores the first photo, not the second one");
    a.equal(m.image.token(s,"image-1"),"asset-A","and with its own token");
    a.equal(m.image.token(s,"image-2"),"asset-B");
});

test("two undos and two redos keep every id and token attached to its own picture",()=>{
    const s=m.state();
    m.image.create(s,100,100,{...FILE,token:"t1"});
    m.image.create(s,300,200,{...FILE,path:"img/b.png",token:"t2"});
    a.deepEqual(imageOf(s).map((o)=>o.id),["image-1","image-2"]);
    a.equal(m.history(s,true),true);
    a.equal(m.history(s,true),true);
    a.equal(s.doc.length,0);
    a.deepEqual(m.image.prune(s),[],"both are still reachable by redo");
    a.equal(m.history(s,false),true);
    a.equal(m.history(s,false),true);
    a.deepEqual(imageOf(s).map((o)=>[o.id,o.path]),[["image-1","img/foto.png"],["image-2","img/b.png"]]);
    a.deepEqual([m.image.token(s,"image-1"),m.image.token(s,"image-2")],["t1","t2"]);
});

test("branching drops the discarded redo branch and frees only its token",()=>{
    const s=m.state();
    m.image.create(s,100,100,{...FILE,token:"A"});
    m.image.create(s,300,200,{...FILE,path:"img/b.png",token:"B"});
    m.history(s,true);
    const c=m.image.create(s,400,300,{...FILE,path:"img/c.png",token:"C"});
    a.equal(s.doc[c].id,"image-3","the number of the discarded branch is not reused");
    a.deepEqual(m.image.prune(s),["B"],"only the discarded capture's token is released");
    a.deepEqual([m.image.token(s,"image-1"),m.image.token(s,"image-3")],["A","C"]);
});

test("a duplicate id in a stored document resolves to the first piece only",()=>{
    const doc=[
        {type:"image",id:"image-1",p:[[0,0]],w:10,h:10,source:"file",path:"img/a.png"},
        {type:"image",id:"image-1",p:[[50,50]],w:10,h:10,source:"file",path:"img/b.png"},
        {type:"image",id:"image-2",p:[[90,90]],w:10,h:10,source:"file",path:"img/c.png"},
    ];
    const s=m.state(doc);
    a.deepEqual(imageOf(s).map((o)=>[o.id,o.path]),[["image-1","img/a.png"],["image-2","img/c.png"]]);
    a.equal(m.image.bind(s,"image-1","token-a"),true);
    a.equal(m.image.token(s,"image-1"),"token-a","only the surviving piece can take a token");
    a.deepEqual(m.state(doc).doc,s.doc,"same record, same document: deterministic");
    m.commit(s,s.doc.concat([doc[1]]));
    a.deepEqual(imageOf(s).map((o)=>o.id),["image-1","image-2"],"a commit cannot reintroduce a duplicate");
});

test("a stored record from an older build cannot restore a clipboard placeholder",()=>{
    const s=m.state([
        {type:"image",id:"image-1",p:[[0,0]],w:10,h:10,source:"clipboard",path:null,token:"asset-1"},
        {type:"image",id:"image-2",p:[[0,0]],w:10,h:10,source:"file",path:"img/a.png"},
    ]);
    a.deepEqual(imageOf(s).map((o)=>o.id),["image-2"]);
    a.equal(JSON.stringify(s.doc).includes("asset-1"),false);
});

// ------------------------------------------------------------- hit and selection --
test("ink above an image wins the click; the image is hit where the ink is not",()=>{
    const s=m.state();
    m.image.create(s,300,200,FILE);                 // box 60,20 -> 540,380
    s.tool="pen";m.start(s,100,100);m.finish(s,400,300);
    a.equal(probe(s,250,200),1,"the stroke covers the photo");
    a.equal(probe(s,82,40),0,"inside the photo, away from the stroke");
    a.equal(probe(s,600,600),-1);
    a.equal(probe(s,60,20),0,"the border belongs to the box");
});

test("between images the last placed is on top, and vector still wins over both",()=>{
    const s=m.state();
    m.image.create(s,300,200,{...FILE,token:"a"});
    m.image.create(s,300,200,{...FILE,token:"b"});
    a.equal(probe(s,300,200),1,"the last placed image is on top");
    s.tool="pen";m.start(s,100,100);m.finish(s,120,120);
    a.equal(probe(s,110,110),2);
    a.equal(probe(s,400,300),1,"outside the small stroke, the upper image answers");
});

test("a lasso encloses an image like a rect and the eraser sweeps it like a solid card",()=>{
    const s=m.state();
    m.image.create(s,100,100,MINI);                 // box 50,60 -> 150,140
    s.tool="lasso";m.start(s,40,50);m.move(s,160,50);m.move(s,160,150);m.finish(s,40,150);
    a.deepEqual(m.selection(s),[0]);
    s.tool="select";m.selectOnly(s,0);
    m.start(s,100,100);
    a.equal(m.finish(s,130,120),true,"a drag over the photo commits a move");
    a.deepEqual(s.doc[0].p,[[80,80]]);
    m.history(s,true);
    a.deepEqual(s.doc[0].p,[[50,60]]);
    m.history(s,false);
    a.deepEqual(s.doc[0].p,[[80,80]]);
    s.tool="erase";m.start(s,100,100);
    a.equal(m.finish(s,100,100),true,"a tap erases the photo");
    a.equal(s.doc.length,0);
    m.history(s,true);
    a.equal(s.doc.length,1,"undo brings the photo back");
    m.selectOnly(s,0);m.remove(s);
    a.equal(s.doc.length,0);
    a.equal(m.history(s,true),true);
    a.deepEqual(imageOf(s).map((o)=>o.id),["image-1"]);
});

// ------------------------------------------------------------ lifecycle filtering --
test("a token is released only when neither the document nor the history can restore it",()=>{
    const s=m.state();
    m.image.create(s,100,100,FILE);
    a.deepEqual(m.image.prune(s),[],"still placed");
    m.selectOnly(s,0);
    a.equal(m.remove(s),true);
    a.equal(s.doc.length,0);
    a.deepEqual(m.image.prune(s),[],"Undo can still restore it");
    m.history(s,true);
    a.deepEqual(m.image.prune(s),[],"back in the document");
    a.equal(m.image.token(s,"image-1"),"asset-1");
    m.history(s,false);
    a.deepEqual(m.image.prune(s),[],"Redo can still restore it");
    // A new commit clears the redo stack, but the past still holds the piece.
    m.commit(s,s.doc.concat([ink("pen",[[0,0],[10,10]])]));
    a.deepEqual(m.image.prune(s),[],"the past still holds it");
    // Forty later commits trim the entry that holds the image out of the bounded history.
    for(let i=0;i<40;i++) m.commit(s,s.doc.slice());
    a.deepEqual(m.image.prune(s),["asset-1"]);
    a.equal(m.image.token(s,"image-1"),null);
    a.deepEqual(m.image.prune(s),[],"pruning twice releases nothing new");
});

test("two pieces sharing a token release it once, and clear() reports every token",()=>{
    const s=m.state();
    m.image.create(s,100,100,{...FILE,token:"shared"});
    m.image.create(s,200,200,{...FILE,id:"image-1",token:"shared"});
    a.equal(m.image.prune(s).length,0);
    a.deepEqual(m.image.clear(s),["shared"]);
    a.equal(s.assets.size,0);
    a.deepEqual(m.image.clear(s),[]);
});

test("bind() attaches a rehydrated handle only to a piece that exists",()=>{
    const s=m.state([{type:"image",id:"image-1",p:[[0,0]],w:10,h:10,source:"file",path:"a.png"}]);
    a.equal(m.image.bind(s,"image-1","asset-9"),true);
    a.equal(m.image.token(s,"image-1"),"asset-9");
    a.equal(m.image.bind(s,"image-2","asset-9"),false);
    a.equal(m.image.bind(s,"image-1",""),false);
    a.equal(m.image.token(s,"image-9"),null);
});

test("a hostile record is rebuilt from the whitelist: no token, ImageId, bytes or absolute path",()=>{
    const hostile={type:"image",id:"image-1",p:[[10,10]],w:100,h:50,source:"file",path:"C:\\tmp\\a.png",
        token:"asset-9",image:"host-3",bytes:new Uint8Array([1,2]),capture:"clip",absolute:"C:\\x"};
    const doc=m.clean([hostile]);
    a.equal(doc.length,1);
    a.deepEqual(doc[0],{type:"image",id:"image-1",p:[[10,10]],w:100,h:50,source:"file",path:null});
    a.equal(m.clean([{...hostile,path:"../a.png"}])[0].path,null);
    a.equal(m.clean([{...hostile,path:"a/../b.png"}])[0].path,null);
    a.equal(m.clean([{...hostile,path:"C:/a.png"}])[0].path,null);
    a.equal(m.clean([{...hostile,source:"clipboard",path:"a.png"}])[0].path,null);
    for(const broken of [{...hostile,id:"img-1"},{...hostile,id:"image-0"},{...hostile,id:7},
        {...hostile,w:0},{...hostile,h:NaN},{...hostile,p:[]},{...hostile,p:[[1,2],[3,4]]},
        {...hostile,source:"url"},{...hostile,p:[["1",2]]}]){
        a.equal(m.clean([broken]).length,0,JSON.stringify(broken));
    }
    a.deepEqual(m.clean([ink("pen",[[0,0],[1,1]])]).length,1,"vector objects are untouched");
    // clean() is idempotent, so a reload cannot drift the stored bytes.
    a.deepEqual(m.clean(m.clean([hostile])),m.clean([hostile]));
});

test("every commit drops what the loader would strip, so a stored record cannot drift",()=>{
    const s=m.state();
    m.image.create(s,100,100,FILE);
    const piece=s.doc[0];
    m.commit(s,s.doc.slice());
    a.equal(s.doc[0],piece,"a clean piece is never cloned, so the paint cache survives a commit");
    // The generic style inspector patches any selected object; on an image that must not stick.
    m.commit(s,s.doc.map((o)=>({...o,ink:"#ffffff",fill:"#69435e",token:"asset-9",image:"host-1"})));
    a.deepEqual(Object.keys(s.doc[0]).sort(),["h","id","p","path","source","type","w"]);
    a.equal(s.doc[0].ink,undefined);
    const text=JSON.stringify([s.doc,...s.past,...s.future]);
    for(const bad of ["asset-9","host-1","#ffffff"]) a.equal(text.includes(bad),false,bad);
    // A record that cannot be rebuilt never enters the document or a history copy.
    m.commit(s,s.doc.concat([{type:"image",id:"bad",p:[[0,0]],w:1,h:1,source:"file",path:"a.png"}]));
    a.equal(s.doc.length,1);
    a.equal(m.history(s,true),true);
    a.equal(s.doc.length,1);
});

test("placements report geometry in document order without the token",()=>{
    const s=m.state();
    m.image.create(s,100,100,MINI);
    m.image.create(s,300,200,{...FILE,token:"asset-2"});
    const list=m.image.placements(s);
    a.equal(list.length,2);
    a.deepEqual(list[0],{id:"image-1",x:50,y:60,w:100,h:80,source:"file",path:"img/mini.png"});
    a.deepEqual(list[1],{id:"image-2",x:60,y:20,w:480,h:360,source:"file",path:"img/foto.png"});
    a.equal(JSON.stringify(list).includes("asset-"),false);
    a.deepEqual(m.image.placements(null),[]);
});

test("a shared token is released only after its last live piece is gone",()=>{
    const s=m.state();
    m.image.create(s,100,100,{...FILE,token:"shared"});
    m.image.create(s,300,200,{...FILE,path:"img/b.png",token:"shared"});
    m.selectOnly(s,0);a.equal(m.remove(s),true);
    for(let i=0;i<40;i++) m.commit(s,s.doc.slice());
    a.deepEqual(m.image.prune(s),[],"the live piece still draws the shared handle");
    a.equal(m.image.token(s,"image-2"),"shared");
    a.equal(m.image.token(s,"image-1"),null);
    m.selectOnly(s,0);a.equal(m.remove(s),true);
    for(let i=0;i<40;i++) m.commit(s,s.doc.slice());
    a.deepEqual(m.image.prune(s),["shared"]);
});

test("forStore writes vectors and file references only, never a capture or an orphan card",()=>{
    const s=m.state();
    m.image.create(s,100,100,FILE);
    m.image.create(s,300,200,{...FILE,source:"clipboard",path:null,token:"cap",width:40,height:30});
    const pen=ink("pen",[[0,0],[10,10]]);
    s.doc=s.doc.concat([pen]);
    const stored=m.image.forStore(s.doc);
    a.deepEqual(stored.map((o)=>o.type),["image","pen"]);
    a.equal(stored[0].path,"img/foto.png");
    a.equal(stored[1],pen,"vectors pass through by reference");
    a.equal(JSON.stringify(stored).includes("clipboard"),false);
    a.equal(imageOf(s).length,2,"memory keeps the capture");
    a.equal(s.past.length,2,"and its undo step");
    a.deepEqual(m.image.forStore([{type:"image",id:"image-1",p:[[0,0]],w:1,h:1,source:"file",path:null}]),[],
        "a file with no validated path could never be restored");
    a.equal(m.image.sameStored(stored,s.doc),true,"the capture is not a Store difference");
    const reordered=[{path:"img/foto.png",source:"file",w:480,h:360,p:[[-140,-80]],id:"image-1",type:"image"},pen];
    a.equal(m.image.sameStored(reordered,stored),true,"key order never counts as a change");
    a.equal(m.image.sameStored(stored,[stored[0]]),false);
});

test("reconcile keeps captures in memory, drops them across boards and never adopts a foreign id",()=>{
    const s=m.state();
    m.image.create(s,100,100,FILE);
    m.image.create(s,300,200,{...FILE,source:"clipboard",path:null,token:"clip",width:40,height:30});
    const quiet=m.image.reconcile(s,m.image.forStore(s.doc),{sameBoard:true});
    a.equal(quiet.changed,false,"a capture-only difference is not a change");
    a.equal(quiet.doc,s.doc,"and the document is not reloaded");

    const stored=[ink("pen",[[0,0],[5,5]])];
    const other=m.image.reconcile(s,stored,{sameBoard:false});
    a.equal(other.changed,true);
    a.deepEqual(other.doc,stored,"another board or server never carries this capture");
    a.equal(m.image.token(s,"image-2"),"clip","the dropped capture's token is not released here");

    const same=m.image.reconcile(s,stored,{sameBoard:true});
    a.equal(same.changed,true);
    a.deepEqual(same.doc.filter((o)=>o.type==="image").map((o)=>o.source),["clipboard"]);
    a.equal(m.image.token(s,same.doc[1].id),"clip","the capture survives the reload with its token");

    const s2=m.state();
    m.image.create(s2,100,100,{...FILE,source:"clipboard",path:null,token:"mine",width:40,height:30});
    const colliding=[{type:"image",id:"image-1",p:[[0,0]],w:10,h:10,source:"file",path:"img/ajena.png"}];
    const moved=m.image.reconcile(s2,colliding,{sameBoard:true});
    a.deepEqual(moved.doc.filter((o)=>o.type==="image").map((o)=>o.id),["image-1","image-2"]);
    a.equal(moved.doc[0].path,"img/ajena.png");
    a.equal(m.image.token(s2,"image-1"),null,"the other window's file is never bound to this capture");
    a.equal(m.image.token(s2,"image-2"),"mine");
    a.equal(m.image.forStore(moved.doc).length,1,"only the stored file is writable");
});

test("placements follow the drag preview without writing the document",()=>{
    const s=m.state();
    m.image.create(s,100,100,MINI);
    a.deepEqual(m.image.placements(s),[{id:"image-1",x:50,y:60,w:100,h:80,source:"file",path:"img/mini.png"}]);
    s.tool="select";m.start(s,100,100);
    m.move(s,130,120);
    a.deepEqual(m.image.placements(s),[{id:"image-1",x:80,y:80,w:100,h:80,source:"file",path:"img/mini.png"}]);
    a.deepEqual(s.doc[0].p,[[50,60]],"the document has not moved yet");
    a.equal(s.past.length,1,"a drag adds no history entry");
    a.equal(m.finish(s,130,120),true);
    a.deepEqual(m.image.placements(s)[0],{id:"image-1",x:80,y:80,w:100,h:80,source:"file",path:"img/mini.png"});
});

// ---------------------------------------------------------------- layers / art --
test("without images the split layers keep the same ink and the full layer is the old call",()=>{
    const s=state([ink("pen",[[10,10],[40,20],[80,60]]),ink("rect",[[30,40],[110,40],[110,90],[30,90]],{fill:"#69435e"})],{sel:1});
    const full=svg(s,800,699),explicit=svg(s,800,699,{layer:"full"});
    a.equal(full,explicit);
    const inkLayer=svg(s,800,699,{layer:"ink"}),paper=svg(s,800,699,{layer:"paper"});
    a.ok(inkLayer.startsWith("<svg")&&inkLayer.endsWith("</svg>"));
    a.equal(inkLayer.includes('fill="#000000"'),false,"the ink layer is transparent");
    a.equal(inkLayer.includes("url(#dots)"),false,"no grid under the ink");
    a.ok(inkLayer.includes("M10 10 L40 20 L80 60"),"the strokes are still there");
    a.ok(inkLayer.includes('stroke-dasharray="4 3"'),"the selection frame travels with the ink");
    a.ok(paper.includes('fill="#000000"')&&paper.includes("url(#dots)"));
    a.equal(paper.includes("<path"),false,"the paper layer carries no ink");
    a.equal(paper.includes("<g transform="),false);
});

test("an image paints as a labeled vector card under the ink, and the ink layer drops the card",()=>{
    const s=state([ink("pen",[[10,10],[60,60]])]);
    m.image.create(s,300,200,FILE);                 // appends after the stroke
    const full=svg(s,800,699);
    const card=full.indexOf('stroke-dasharray="6 4"');
    a.ok(card>0,"the card is painted");
    a.ok(card<full.indexOf("M10 10 L60 60"),"the photo band is under every stroke");
    a.ok(full.includes('rx="2"'));
    a.equal(full.includes("<text"),false,"the label is vector, not native text");
    a.equal(full.includes("href"),false,"no external or data reference");
    for(const bad of ["asset-1","image-1","foto.png","Uint8Array"]) a.equal(full.includes(bad),false,bad);

    const inkLayer=svg(s,800,699,{layer:"ink"});
    a.equal(inkLayer.includes('stroke-dasharray="6 4"'),false,"no card over the real photo");
    a.ok(inkLayer.includes("M10 10 L60 60"));
    const paper=svg(s,800,699,{layer:"paper"});
    a.equal(paper.includes('rx="2"'),false,"the paper layer never paints the image");
});

test("a selected image keeps its frame in the transparent layer and dims with the eraser",()=>{
    const s=m.state();
    m.image.create(s,300,200,FILE);
    s.sel=0;
    a.ok(svg(s,800,699,{layer:"ink"}).includes('stroke-dasharray="4 3"'));
    a.ok(svg(s,800,699).includes('fill="none" stroke="#eeeeee"'));
    s.drag={tool:"erase",trail:[[0,0],[10,10]],hit:new Set([0])};
    a.ok(svg(s,800,699).includes('opacity="0.35"'),"the sweep dims the whole card");
});

test("the unlayered SVG at rest is pinned to the neutral palette (golden hash)",()=>{
    const doc=[
        ink("pen",[[10,10],[40,20],[80,60]]),
        ink("rect",[[30,40],[110,40],[110,90],[30,90]],{ink:"#f7edde",fill:"#69435e",width:6,opacity:.65}),
        ink("ellipse",[[150,40],[210,40],[210,80],[150,80]],{ink:"#97c9bc",width:1}),
        ink("arrow",[[10,120],[90,160]]),
        ink("text",[[20,220]],{text:"Canción ¿qué? ñandú",ink:"#f7edde"}),
    ];
    const hash=crypto.createHash("sha256").update(svg(state(doc,{sel:1}),800,699)).digest("hex").slice(0,16);
    a.equal(hash,"24133ec7a1003d13");
});

// ------------------------------------------------------------------ rehydration --
function channel(overrides){
    const calls={pick:0,relative:[],absolute:[],stat:[],read:[],encoded:[],release:[]};
    let origin="board-a",locked=false,seq=0;
    const channel=createImageChannel(Object.assign({
        origin:()=>origin,
        locked:()=>locked,
        pickFile:async()=>{calls.pick+=1;return["C:\\ws\\img.png"];},
        relativePath:(p)=>{calls.relative.push(p);return p==="C:\\ws\\img/foto.png"?"img/foto.png":null;},
        absolutePath:(rel)=>{calls.absolute.push(rel);return rel==="img/foto.png"?"C:\\ws\\img/foto.png":null;},
        stat:async(p)=>{calls.stat.push(p);return{exists:true,isDir:false,size:12,modified:0};},
        readBytes:async(p)=>{calls.read.push(p);return PNG;},
        fromEncoded:(bytes)=>{calls.encoded.push(bytes);seq+=1;return "host-"+seq;},
        imageState:()=>({status:"loaded",width:640,height:480}),
        releaseImage:(image)=>calls.release.push(image),
        clipboardImage:async()=>null,
    },overrides||{}));
    return {channel,calls,setOrigin:(v)=>{origin=v},setLocked:(v)=>{locked=v}};
}

test("rehydration reads a stored relative path without opening the picker",async()=>{
    const h=channel();
    const result=await h.channel.rehydrate("board-a","img/foto.png");
    a.equal(result.ok,true);
    a.equal(result.entry.source,"file");
    a.equal(result.entry.path,"img/foto.png");
    a.equal(result.entry.width,640);
    a.equal(h.calls.pick,0,"no native dialog");
    a.deepEqual(h.calls.absolute,["img/foto.png"]);
    a.deepEqual(h.calls.read,["C:\\ws\\img/foto.png"]);
    a.deepEqual(h.calls.relative,["C:\\ws\\img/foto.png"],"the round trip proves containment");
    const text=JSON.stringify(h.channel.snapshot());
    a.equal(text.includes("C:\\"),false);
    a.equal(text.includes("host-"),false);
});

test("rehydration without a resolver reports the feature and touches nothing",async()=>{
    const h=channel({absolutePath:undefined});
    const result=await h.channel.rehydrate("board-a","img/foto.png");
    a.equal(result.ok,false);
    a.equal(result.code,"unsupported");
    a.equal(result.feature,"rehydrate");
    a.deepEqual(h.calls.read,[]);
    a.equal(h.calls.pick,0);

    const noRead=channel({readBytes:null});
    const readResult=await noRead.channel.rehydrate("board-a","img/foto.png");
    a.equal(readResult.code,"unsupported");
    a.equal(readResult.feature,"read-bytes");
});

test("rehydration refuses a resolver that escapes the workspace or a hostile relative path",async()=>{
    const escape=channel({absolutePath:()=>"C:\\otra\\foto.png"});
    const escaped=await escape.channel.rehydrate("board-a","img/foto.png");
    a.equal(escaped.code,"outside-workspace");
    a.deepEqual(escape.calls.read,[],"nothing is read outside the workspace");
    a.deepEqual(escape.calls.stat,[]);

    for(const relative of ["../a.png","/a.png","C:\\a.png","a/../../b.png","",null,7]){
        const h=channel();
        const result=await h.channel.rehydrate("board-a",relative);
        a.equal(result.ok,false,String(relative));
        a.equal(result.code,"outside-workspace",String(relative));
        a.deepEqual(h.calls.absolute,[],"the resolver is never asked for a rejected path");
        a.deepEqual(h.calls.read,[]);
    }

    const wrongExt=channel();
    a.equal((await wrongExt.channel.rehydrate("board-a","img/foto.txt")).code,"format");
    a.deepEqual(wrongExt.calls.read,[]);
});

test("rehydration re-checks origin and lock between host calls and releases what it made",async()=>{
    // The board changed between the decode and the adoption: the new handle is freed and no
    // entry survives.
    const origin=channel({fromEncoded:()=>{origin.setOrigin("board-b");return "host-x";}});
    const run=await origin.channel.rehydrate("board-a","img/foto.png");
    a.equal(run.code,"origin");
    a.deepEqual(origin.calls.release,["host-x"]);
    a.deepEqual(origin.channel.snapshot(),[]);
    a.equal(origin.channel.forRender("asset-1"),null);

    // A lock that arrives during the stat stops the flow before the bytes are read.
    let lock=null;
    const locked=channel({stat:async(p)=>{lock();return{exists:true,isDir:false,size:12,modified:0};}});
    lock=()=>locked.setLocked(true);
    const lockedRun=await locked.channel.rehydrate("board-a","img/foto.png");
    a.equal(lockedRun.code,"locked");
    a.deepEqual(locked.calls.read,[]);
    a.deepEqual(locked.calls.encoded,[]);

    const start=channel();
    start.setLocked(true);
    a.equal((await start.channel.rehydrate("board-a","img/foto.png")).code,"locked");
    a.deepEqual(start.calls.absolute,[]);

    const closed=channel();
    closed.channel.close();
    a.equal((await closed.channel.rehydrate("board-a","img/foto.png")).code,"closed");
});

test("one import at a time also covers rehydration",async()=>{
    const h=channel();
    const first=h.channel.rehydrate("board-a","img/foto.png");
    const second=await h.channel.rehydrate("board-a","img/foto.png");
    a.equal(second.code,"busy");
    a.equal(h.calls.absolute.length,1,"the second call never reaches the resolver");
    a.equal((await first).ok,true);
});

test("the placement core and the painter never touch the filesystem, the network or a process",()=>{
    for(const file of ["model.js","art.js"]){
        const source=fs.readFileSync(path.join(__dirname,"..","plugin",file),"utf8");
        a.equal(/\brequire\(["'](?:node:)?(?:fs|child_process|http|https)["']\)/.test(source),false,file);
        a.equal(/\bfetch\s*\(/.test(source),false,file);
        a.equal(/\bprocess\s*\./.test(source),false,file);
        a.equal(/XMLHttpRequest|WebSocket/.test(source),false,file);
    }
});


// ---------------------------------------------------------- identity invalidation --
// Another writer can reuse "image-1" for a different file without ever deleting the id: the id
// stays live, so only the piece's identity {source,path} can tell that the handle is stale.
test("another writer reusing image-1 for another path drops the old handle",()=>{
    const s=m.state();
    m.image.create(s,100,100,{...FILE,token:"asset-A"});
    a.equal(s.doc[0].path,"img/foto.png");
    const stored=[{type:"image",id:"image-1",p:[[100,100]],w:160,h:120,source:"file",path:"img/otra.png"}];
    const r=m.image.reconcile(s,stored,{sameBoard:true});
    a.equal(r.changed,true);
    s.doc=r.doc;
    a.equal(s.doc[0].path,"img/otra.png");
    a.equal(m.image.token(s,"image-1"),null,"the previous file's handle is not painted under the new path");
    a.deepEqual(m.image.prune(s),["asset-A"],"and it is given back exactly once");
    a.equal(m.image.token(s,"image-1"),null,"the new path stays unbound until it is read again");
    a.deepEqual(m.image.prune(s),[],"pruning twice releases nothing more");
});

test("a capture whose id is reused as a file also loses its handle",()=>{
    const s=m.state();
    m.image.create(s,10,10,{token:"asset-C",source:"clipboard",path:null,width:300,height:200});
    const r=m.image.reconcile(s,[{type:"image",id:"image-1",p:[[10,10]],w:300,h:200,source:"file",path:"img/foto.png"}],{sameBoard:false});
    s.doc=r.doc;
    a.equal(m.image.token(s,"image-1"),null);
    a.deepEqual(m.image.prune(s),["asset-C"]);
});

test("a handle shared by two pieces survives when only one of them changes path",()=>{
    const s=m.state();
    m.image.create(s,100,100,{...FILE,token:"shared"});
    m.image.create(s,300,200,{...FILE,path:"img/b.png",token:"shared"});
    a.equal(m.image.token(s,"image-1"),"shared");
    const stored=[{type:"image",id:"image-2",p:[[300,200]],w:160,h:120,source:"file",path:"img/b.png"},
                  {type:"image",id:"image-1",p:[[100,100]],w:160,h:120,source:"file",path:"img/otra.png"}];
    s.doc=m.image.reconcile(s,stored,{sameBoard:true}).doc;
    a.equal(m.image.token(s,"image-1"),null,"the reused id lost its binding");
    a.equal(m.image.token(s,"image-2"),"shared","the other piece still owns the same handle");
    a.deepEqual(m.image.prune(s),[],"nothing is released while one piece still uses it");
});

test("a deleted piece that only survives in the history keeps its handle for Undo",()=>{
    const s=m.state();
    m.image.create(s,100,100,{...FILE,token:"asset-A"});
    m.selectOnly(s,0);m.remove(s);
    a.equal(m.image.token(s,"image-1"),"asset-A","history-only ids keep the binding, as before");
    a.deepEqual(m.image.prune(s),[]);
});
