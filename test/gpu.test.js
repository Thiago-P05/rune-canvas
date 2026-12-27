const test=require("node:test"),a=require("node:assert/strict"),Module=require("node:module");
const {ops,flatten}=require("./native");
const load=Module._load;
Module._load=function(name){
    if(name==="@opencode/ui")return new Proxy({},{get:(_,kind)=>(p,children)=>({kind,p,children:Array.isArray(children)?children:[]})});
    return load.apply(this,arguments);
};
const {painter}=require("../plugin/gpu");
Module._load=load;
test("lots of paths and 4096-point strokes retain every segment under both GPU budgets",()=>{
    const p=painter(500,500);
    for(let i=0;i<2200;i++)p.rect(i%100,i%200,4,5,0,"#123456");
    const d="M0 0"+" L1 1".repeat(5900);
    for(let i=0;i<10;i++)p.add({kind:"path",d,stroke:"#eeeeee",strokeWidth:1});
    p.line(Array.from({length:4096},(_,i)=>[i,i]),"#ffffff",2);
    const tree=p.finish(),all=ops(tree);
    a.equal(all.filter(o=>o.kind==="rect").length,2200);
    a.equal(all.filter(o=>o.kind==="path").length,10);
    a.equal(all.filter(o=>o.points).reduce((n,o)=>n+o.points.length-1,0),4095);
    for(const {p:{shapes}} of flatten(tree).filter(n=>n.p.shapes)){
        a.ok(shapes.length<=2048);
        a.ok(shapes.reduce((n,o)=>n+(o.d?Math.ceil(o.d.length/8):o.points?.length||8),0)<=16384);
    }
});
test("native text keeps its position between overlapping shapes",()=>{
    const p=painter(100,100);
    p.rect(0,0,80,80,0,"#123456");p.text("A",2,18,16,"#abcdef");
    p.rect(0,0,80,80,0,"#222222");
    a.deepEqual(p.finish().children.map(n=>n.kind),["canvas","text","canvas"]);
});
