const test=require("node:test"), a=require("node:assert/strict");
const {frames}=require("../plugin/frames");

function host(immediate=false){
    let next=0;
    const created=[], released=[], status=new Map();
    const images={
        FromSvg(){const id=++next;created.push(id);status.set(id,immediate?"loaded":"decoding");return id;},
        State(id){return {status:status.get(id)||"missing"};},
        Release(id){released.push(id);status.delete(id);},
    };
    return {images,created,released,status,done(id,s="loaded"){status.set(id,s);}};
}
function maker(h){let n=0;return()=>{n++;return h.images.FromSvg();};}

test("keeps the ready frame while the next decodes, coalescing revisions",()=>{
    const h=host(), f=frames(h.images), make=maker(h);
    a.equal(f.pick("1",make),null);
    a.equal(f.pick("2",make),null);
    a.equal(h.created.length,1); // one pending, not one per move
    h.done(1);
    a.equal(f.pick("3",make),1); // promote 1, start 2 for the latest revision
    a.deepEqual(h.released,[]);  // never release the displayed frame early
    a.equal(h.created.length,2);
    h.done(2);
    a.equal(f.pick("4",make),2);
    a.deepEqual(h.released,[]);  // the live tree can still be painting frame 1
    h.done(3);a.equal(f.pick("4",make),3);
    a.deepEqual(h.released,[1]); // once another picture replaces frame 2
    a.equal(f.version,"4");
    a.equal(f.pending,null);
});

test("a coalesced burst keeps the ready frame and paints the final geometry",()=>{
    const h=host(); let state=0; const drawn=[];
    const f=frames(h.images);
    const make=()=>{drawn.push(state);return h.images.FromSvg();};
    a.equal(f.pick("1",make),null);
    state=5;                       // more pointer events while the first decodes
    a.equal(f.pick("5",make),null);
    a.equal(h.created.length,1);   // one decode in flight, not one per event
    h.done(1);
    a.equal(f.pick("5",make),1);   // the ready frame promotes, the latest state starts decoding
    a.deepEqual(drawn,[0,5]);
    a.deepEqual(h.released,[]);
    state=9;                       // the final state arrives before that decode finishes
    a.equal(f.pick("9",make),1);
    a.equal(h.created.length,2);
    h.done(2);
    a.equal(f.pick("9",make),2);
    a.deepEqual(drawn,[0,5,9]);    // the last make() saw the final state
    a.equal(f.pendingVersion,"9");
    h.done(3);
    a.equal(f.pick("9",make),3);   // and the final frame is the one left on screen
    a.equal(f.version,"9");
    a.equal(f.pending,null);
    a.deepEqual(h.released,[1]); // 2 was the previous displayed picture
    f.reset();
    a.deepEqual(h.released.sort(),[1,2,3]);
});

test("reset drops both frames and never serves the previous project",()=>{
    const h=host(), f=frames(h.images), make=maker(h);
    f.pick("a",make);h.done(1);f.pick("a",make);
    f.pick("b",make); // promote 1, start 2
    f.reset();
    a.deepEqual(h.released.sort(),[1,2]);
    a.equal(f.image,null);
    a.equal(f.pick("other",make),null); // a fresh, undecoded image only
    a.equal(f.image,null);
});

test("a failed decode is released and not retried for the same revision",()=>{
    const h=host(), f=frames(h.images), make=maker(h);
    f.pick("1",make);h.done(1,"failed");
    a.equal(f.pick("1",make),null);
    a.deepEqual(h.released,[1]);
    a.equal(h.created.length,1);
    a.equal(f.pick("2",make),null);
    a.equal(h.created.length,2);
});

test("a headless synchronous decode shows the new frame in the same render",()=>{
    const h=host(true), f=frames(h.images), make=maker(h);
    a.equal(f.pick("1",make),1);
    a.equal(f.pick("2",make),2);
    a.deepEqual(h.released,[]);
    a.deepEqual(h.created,[1,2]);
    a.equal(f.version,"2");
    a.equal(f.pending,null);
});

test("a refused SVG is remembered and retried only for a new revision",()=>{
    let calls=0;
    const f=frames({State:()=>({status:"missing"}),Release(){},FromSvg(){return null;}});
    const make=()=>{calls++;return null;};
    a.equal(f.pick("x",make),null);
    a.equal(f.pick("x",make),null);
    a.equal(calls,1);
    a.equal(f.pick("y",make),null);
    a.equal(calls,2);
});

test("a synchronous replacement in the same draw does not retire the displayed handle early",()=>{
    const h=host(), f=frames(h.images), make=maker(h);
    f.pick("1",make);h.done(1);
    a.equal(f.pick("1",make),1);
    a.equal(f.pick("2",make),1);h.done(2);
    a.equal(f.pick("3",()=>{const id=make();h.done(id);return id;}),3);
    a.deepEqual(h.released,[2],"only the intermediate, unpublished picture was released");
    f.reset();
    a.deepEqual(h.released.sort(),[1,2,3]);
});
