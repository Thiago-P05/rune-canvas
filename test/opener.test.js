// The agent's call opens its panel by itself, in its own chat, and never moves the person.
const test=require("node:test"),a=require("node:assert/strict");
const createOpener=require("../plugin/opener");
const keyOf=(d,s)=>"project:"+d;
function setup(o={}){
  const log=[],listeners=[],panel={open:false,state:"closed",sessionId:""};
  const all={ses_a:{id:"ses_a",directory:"/a"},ses_kid:{id:"ses_kid",directory:"/a",parentId:"ses_a"},ses_far:{id:"ses_far",directory:"/b",parentId:"ses_a"},ses_b:{id:"ses_b",directory:"/a"}};
  const w={routed:"ses_a",panel,log};
  const sessions={Routed:()=>w.routed?all[w.routed]:null,Get:id=>all[id]||null,RoutedChanged:{Connect:f=>listeners.push(f)}};
  const layout={OpenPanel:(id,opt)=>{log.push([id,opt.sessionId]);if(!o.stuck)setTimeout(()=>Object.assign(panel,{open:true,state:"visible",sessionId:opt.sessionId}),20);}};
  w.route=id=>{w.routed=id;for(const f of listeners)f(all[id]);};
  const op=createOpener({ctx:{GetService:n=>n==="Sessions"?sessions:null},layout,servers:{Current:()=>"local"},panelId:"main",keyOf,current:()=>panel});
  w.run=c=>op.run({x:1},c,(args,who)=>({drew:who.sessionId}),(args,who)=>({saved:who.sessionId}));
  return w;
}
test("a closed panel opens in the calling chat and then draws",async()=>{
  const w=setup();
  a.deepEqual(await w.run({sessionId:"ses_a",directory:"/a"}),{drew:"ses_a"});
  a.deepEqual(w.log,[["main","ses_a"]]);
  a.deepEqual(w.run({sessionId:"ses_a",directory:"/a"}),{drew:"ses_a"});      // already open: at once
  a.equal(w.log.length,1);
});
test("a subagent counts for the chat that launched it, only in the same folder",async()=>{
  const w=setup();
  a.deepEqual(await w.run({sessionId:"ses_kid",directory:"/a"}),{drew:"ses_a"});
  const v=setup();
  a.deepEqual(await v.run({sessionId:"ses_far",directory:"/b"}),{saved:"ses_far"});a.equal(v.log.length,0);
});
test("another chat on screen: it is saved, nobody is moved, and it opens on return",async()=>{
  const w=setup();w.routed="ses_b";
  a.deepEqual(await w.run({sessionId:"ses_a",directory:"/a"}),{saved:"ses_a"});
  a.equal(w.log.length,0);
  w.route("ses_a");a.deepEqual(w.log,[["main","ses_a"]]);
  w.route("ses_b");w.route("ses_a");a.equal(w.log.length,1);                  // once
});
test("the person leaves while it opens: it is saved instead",async()=>{
  const w=setup({stuck:true});
  const r=w.run({sessionId:"ses_a",directory:"/a"});w.routed="ses_b";
  a.deepEqual(await r,{saved:"ses_a"});
});