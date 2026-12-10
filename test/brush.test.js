const test=require("node:test"), a=require("node:assert/strict");
const m=require("../plugin/model"), {svg,penFactors}=require("../plugin/art");
const S=require("../plugin/canvas-style");

const view=(doc,extra={})=>({doc,x:0,y:0,zoom:1,sel:-1,drag:null,...extra});
const bodyOf=(out)=>{
    const at=out.indexOf('<g transform="');
    const from=out.indexOf(">",at)+1, to=out.indexOf("</g>",from);
    return out.slice(from,to);
};
const capsOf=(out)=>[...bodyOf(out).matchAll(/<circle cx="[^"]+" cy="[^"]+" r="([^"]+)"/g)].map((v)=>Number(v[1]));

function gesture(mode, points, zoom=1) {
    const s=m.state();
    s.style={...s.style,penMode:mode};
    s.tool="pen"; s.zoom=zoom;
    m.start(s,points[0][0],points[0][1]);
    for(let i=1;i<points.length-1;i++)m.move(s,points[i][0],points[i][1]);
    m.finish(s,points[points.length-1][0],points[points.length-1][1]);
    return s;
}
function line(step,x0=50,x1=300,y=300) {
    const out=[];
    for(let x=x0;x<x1;x+=step)out.push([x,y]);
    out.push([x1,y]);
    return out;
}
// An L-shaped route: the tangent turns 90 degrees, so a direction-dependent nib has something
// to show. It is sampled by the model exactly like a pointer gesture.
function turn(step=2) {
    const out=[];
    for(let x=50;x<250;x+=step)out.push([x,300]);
    for(let y=300;y<=500;y+=step)out.push([250,y]);
    return out;
}

test("root cause: normal gestures arrive at a constant spacing, so the old speed term was flat",()=>{
    const s=gesture("pen",line(2));
    const d=[];
    for(let i=1;i<s.doc[0].p.length;i++)d.push(Math.hypot(s.doc[0].p[i][0]-s.doc[0].p[i-1][0],s.doc[0].p[i][1]-s.doc[0].p[i-1][1]));
    a.ok(Math.max(...d)-Math.min(...d)<1e-9);
    a.ok(Math.abs(d[0]-2)<1e-9);
    // The old implementation returned ~1.13-1.16 for every one of these samples. The new
    // silhouette spans the full profile, so it can never collapse to a constant again.
    const f=penFactors(s.doc[0]);
    a.ok(Math.max(...f)-Math.min(...f)>1,Math.max(...f)-Math.min(...f));
    const mono=gesture("monoline",line(2));
    a.ok(penFactors(mono.doc[0]).every((v)=>v===1));
});

test("the same sampled route paints three visibly different brushes at the default width",()=>{
    const route=turn(2);
    const mono=gesture("monoline",route), pluma=gesture("pen",route), nib=gesture("fountain",route);
    const fm=penFactors(mono.doc[0]), fp=penFactors(pluma.doc[0]), fn=penFactors(nib.doc[0]);
    // Mono is exactly the legacy 3 pt stroke; the other two are outlines with real width ranges.
    a.ok(fm.every((v)=>v===1));
    a.ok(Math.max(...fp)>=1.4&&Math.min(...fp)<=.4);
    a.ok(Math.max(...fn)>=1.4&&Math.min(...fn)<=.6);
    a.ok(Math.abs(Math.max(...fp)-Math.max(...fn))<.08);   // same body ceiling, different shape
    const outM=svg(view([mono.doc[0]]),800,600);
    const outP=svg(view([pluma.doc[0]]),800,600);
    const outN=svg(view([nib.doc[0]]),800,600);
    a.ok(outM.includes('stroke="#e6a5cc"')&&!outM.includes('fill="#e6a5cc"'));
    a.ok(!outP.includes('stroke="#e6a5cc"')&&outP.includes('fill="#e6a5cc"'));
    a.ok(!outN.includes('stroke="#e6a5cc"')&&outN.includes('fill="#e6a5cc"'));
    a.notEqual(bodyOf(outM),bodyOf(outP));
    a.notEqual(bodyOf(outP),bodyOf(outN));
    // The caps are the measured profile, not a seeded attribute: Pluma ends thin, its body wide.
    const cp=capsOf(outP);
    a.equal(cp.length,2);
    a.ok(cp[0]/cp[1]>2.5,cp.join(","));
});

test("Pluma's taper is geometric: same route, different event spacing, same silhouette",()=>{
    const fine=gesture("pen",line(2)), coarse=gesture("pen",line(10));
    a.ok(fine.doc[0].p.length>coarse.doc[0].p.length*3);
    const ff=penFactors(fine.doc[0]), cf=penFactors(coarse.doc[0]);
    a.equal(Math.max(...ff),Math.max(...cf));
    a.equal(Math.min(...ff),Math.min(...cf));
    a.equal(ff[0],cf[0]);
    a.equal(ff[ff.length-1],cf[cf.length-1]);
    // The body reaches the same factor on both, so nothing here reads inter-event distance.
    a.equal(Math.max(...ff),S.PEN.pen.body);
});

test("Plumín has clear directional contrast on opposite strokes and varies on a turn",()=>{
    const forward=gesture("fountain",[[50,300],[350,300]]);
    const reverse=gesture("fountain",[[350,300],[50,300]]);
    const ff=penFactors(forward.doc[0])[0], rf=penFactors(reverse.doc[0])[0];
    a.ok(ff/rf>2.5,ff+" / "+rf);
    const cf=capsOf(svg(view([forward.doc[0]]),800,600));
    const cr=capsOf(svg(view([reverse.doc[0]]),800,600));
    a.ok(cf[0]/cr[0]>2.5,cf+" / "+cr);
    // The same stroke painted in one direction keeps that direction's width along its body.
    a.ok(penFactors(forward.doc[0]).every((v)=>Math.abs(v-ff)<1e-9));
    // On the turn the nib crosses its axis, so the width range is unmistakable.
    const bend=penFactors(gesture("fountain",turn(2)).doc[0]);
    a.ok(Math.max(...bend)-Math.min(...bend)>.8,Math.max(...bend)-Math.min(...bend));
});

test("preview, commit, undo and redo stay one stroke, without caching the growing preview",()=>{
    const s=m.state();
    s.style={...s.style,penMode:"pen"}; s.tool="pen";
    m.start(s,50,100); m.move(s,120,100);
    const first=bodyOf(svg(s,800,600));
    m.move(s,240,100);
    const second=bodyOf(svg(s,800,600));
    a.notEqual(first,second);
    a.equal(s.doc.length,0);
    a.equal(s.past.length,0);
    a.equal(m.finish(s,300,100),true);
    a.equal(s.doc.length,1);
    a.equal(s.past.length,1);
    const committed=bodyOf(svg(s,800,600));
    a.equal(committed,bodyOf(svg(s,800,600)));      // a committed ribbon is reusable
    a.equal((committed.match(/<circle /g)||[]).length,2);   // exactly the two committed caps
    a.equal(m.history(s,true),true);
    a.equal(s.doc.length,0);
    a.equal(m.history(s,false),true);
    a.equal(s.doc.length,1);
    // Cancel writes nothing and keeps the document and history as they were.
    const before=JSON.stringify(s.doc), past=s.past.length;
    m.start(s,10,10); m.move(s,200,10);
    a.equal(m.cancel(s),true);
    a.equal(JSON.stringify(s.doc),before);
    a.equal(s.past.length,past);
});

test("hit, eraser and culling use the painted reach, never half the nominal width",()=>{
    const pluma=gesture("pen",[[50,100],[350,100]]).doc[0];
    const nib=gesture("fountain",[[50,100],[350,100]]).doc[0];
    for(const o of [pluma,nib]){
        const max=Math.max(...penFactors(o));
        a.ok(m.reach(o)>=o.width*max/2,m.reach(o)+" vs "+o.width*max/2);
        a.equal(m.reach(o),o.width*(o.penMode==="fountain"?S.PEN.fountain.max:S.PEN.pen.max)/2);
        const s=m.state([{...o}]), r=m.reach(o);
        s.tool="select"; m.start(s,200,100+r+5); a.equal(s.sel,0);
        m.start(s,200,100+r+7); a.equal(s.sel,-1);
        const e=m.state([{...o}]); e.tool="erase"; m.start(e,0,100+r+7); m.move(e,400,100+r+7);
        a.equal(e.drag.hit.size,1);
        a.equal(m.finish(e,400,100+r+7),true);
        a.equal(e.doc.length,0);
        const miss=m.state([{...o}]); miss.tool="erase"; m.start(miss,0,100+r+9); m.move(miss,400,100+r+9);
        a.equal(miss.drag.hit.size,0);
    }
    // Off-screen paint is culled even though the wide ribbon reaches further than the centerline.
    const far=gesture("fountain",[[2000,2000],[2200,2000]]).doc[0];
    a.ok(!svg(view([far]),800,600).includes("M2000 2000"));
});

test("the ribbon stays bounded at the 4096-point cap while keeping both ends",()=>{
    const pts=Array.from({length:4096},(_,i)=>[i*.1,Math.sin(i/40)*20]);
    for(const mode of ["pen","fountain"]){
        const o={type:"pen",p:pts,ink:"#e6a5cc",fill:"none",width:3,opacity:1,penMode:mode};
        const out=svg(view([o]),800,600);
        const d=out.match(/<path d="([^"]+)"/)[1];
        a.ok((d.match(/L/g)||[]).length<=2*512+2,(d.match(/L/g)||[]).length);
    }
    const s=m.state();
    s.tool="pen"; m.start(s,0,0);
    for(let x=2;x<=10000;x+=2)m.move(s,x,0);
    m.finish(s,10000,0);
    a.ok(s.doc[0].p.length<=4096);
    a.deepEqual(s.doc[0].p[0],[0,0]);
    a.deepEqual(s.doc[0].p[s.doc[0].p.length-1],[10000,0]);
});
