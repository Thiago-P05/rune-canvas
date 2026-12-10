// icons.js: a decode that the host reports as failed must not leave a blank button for good.
const test=require("node:test"), a=require("node:assert/strict");
const {createIcons,iconButton,svg}=require("../plugin/icons");

// A host whose State can be scripted per handle. Handles are numbers; `plan` decides what the
// n-th request of the same icon turns into.
function host(plan){
    const calls=[],released=[],status=new Map();let next=1;const asked=new Map();
    return {calls,released,
        FromSvg(s){const n=(asked.get(s)||0)+1;asked.set(s,n);const id=next++;calls.push(s);
            status.set(id,typeof plan==="function"?plan(n,s):plan);return id;},
        Release(id){released.push(id);},
        State(id){return {status:status.get(id)};}};
}

test("a loaded icon is requested once and never re-checked into a new request",()=>{
    const h=host("loaded"),icons=createIcons(h);
    const id=icons.image("undo","#112233",16);
    for(let i=0;i<5;i++)a.equal(icons.image("undo","#112233",16),id);
    a.equal(h.calls.length,1);a.deepEqual(h.released,[]);
});
test("a failed icon is released and requested again until it loads, within the retry bound",()=>{
    const h=host((n)=>n<3?"failed":"loaded"),icons=createIcons(h);
    const id=icons.image("minus","#112233",16);
    a.equal(h.calls.length,3,"asked three times: the third decode loads");
    a.equal(h.released.length,2,"each failed handle is released");
    a.notEqual(id,null);
    a.equal(icons.image("minus","#112233",16),id,"settled: no further requests");
    a.equal(h.calls.length,3);
});
test("an icon that never decodes ends as null (the caller draws its text glyph) and is not requested forever",()=>{
    const h=host("failed"),icons=createIcons(h);
    a.equal(icons.image("redo","#112233",16),null);
    const asked=h.calls.length;
    a.equal(asked,3,"one request plus two retries");
    for(let i=0;i<10;i++)a.equal(icons.image("redo","#112233",16),null);
    a.equal(h.calls.length,asked,"no more requests once the retries are spent");
    a.equal(h.released.length,3,"every handle is released");
});
test("a handle that loaded and FAILS LATER is caught on the next use (the Rune case)",()=>{
    const status=new Map();let next=1,calls=0;
    const h={FromSvg(){calls++;const id=next++;status.set(id,"loaded");return id;},Release(){},State:(id)=>({status:status.get(id)})};
    const icons=createIcons(h);
    const id=icons.image("undo","#112233",16);a.equal(calls,1);a.equal(icons.image("undo","#112233",16),id);
    status.set(id,"failed");                               // the host flips it after the first frame
    const again=icons.image("undo","#112233",16);
    a.equal(calls,2,"requested again");a.notEqual(again,id);a.equal(icons.image("undo","#112233",16),again);
});
test("fresh() reports new requests once, so the panel can re-render shortly after",()=>{
    const h=host("loaded"),icons=createIcons(h);
    a.equal(icons.fresh(),false);
    icons.image("undo","#112233",16);
    a.equal(icons.fresh(),true);a.equal(icons.fresh(),false);
    icons.image("undo","#112233",16);a.equal(icons.fresh(),false,"a cache hit is not a request");
    icons.image("redo","#112233",16);a.equal(icons.fresh(),true);
});
test("a handle still loading is left alone and checked again later",()=>{
    let state="loading";
    const h={calls:0,FromSvg(){h.calls++;return 7;},Release(){},State:()=>({status:state})};
    const icons=createIcons(h);
    a.equal(icons.image("trash","#112233",16),7);a.equal(icons.image("trash","#112233",16),7);a.equal(h.calls,1);
    state="failed";                                   // it then fails: the next render retries it
    icons.image("trash","#112233",16);a.ok(h.calls>=2);
});
test("hosts without State, or whose State throws, keep the old cache behavior",()=>{
    const noState={n:0,FromSvg(){return ++noState.n;},Release(){}},i1=createIcons(noState);
    a.equal(i1.image("plus","#112233",16),1);a.equal(i1.image("plus","#112233",16),1);a.equal(noState.n,1);
    const boom={n:0,FromSvg(){return ++boom.n;},Release(){},State(){throw new Error("no");}},i2=createIcons(boom);
    a.equal(i2.image("plus","#112233",16),1);a.equal(i2.image("plus","#112233",16),1);a.equal(boom.n,1);
    const nil={FromSvg(){return null;},Release(){},State(){return {status:"missing"};}},i3=createIcons(nil);
    a.equal(i3.image("plus","#112233",16),null);
});
test("release clears the cache and the retry budget",()=>{
    const h=host("failed"),icons=createIcons(h);
    icons.image("close","#112233",16);const first=h.calls.length;
    icons.release();a.equal(icons.size(),0);
    icons.image("close","#112233",16);a.equal(h.calls.length,first*2,"a new panel gets a fresh budget");
});
test("two sizes or colors of one icon are separate entries",()=>{
    const h=host("loaded"),icons=createIcons(h);
    icons.image("undo","#112233",14);icons.image("undo","#112233",16);icons.image("undo","#445566",16);
    a.equal(h.calls.length,3);a.equal(icons.size(),3);
});
test("iconButton shows its text mark when the icon is null, never an empty box",()=>{
    const ui=new Proxy({}, {get:(_,k)=>k==="hex"?(c=>c):((p,children)=>({p,children:Array.isArray(children)?children:[]}))});
    const icons={image:()=>null};
    const b=iconButton(ui,icons,{key:"undo",icon:"undo",label:"Deshacer",size:28,glyph:16,color:"#ffffff",text:"↩",fill:"#00000000",onFill:"#000",ring:"#000",hover:"#000"});
    a.equal(b.children.length,1);a.equal(b.children[0].p,"↩");        // the stub keeps ui.text's first argument as `p`
    const c=iconButton(ui,icons,{key:"x",icon:"undo",label:"x",size:28,glyph:16,color:"#ffffff",fill:"#00000000",onFill:"#000",ring:"#000",hover:"#000"});
    a.equal(c.children[0].p,"·","the old fallback when no mark is given");
    a.ok(/<svg[^>]*width="16"/.test(svg("undo","#112233",16)));
});
