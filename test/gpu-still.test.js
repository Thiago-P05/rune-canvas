"use strict";
// El host anima posición y escala en el cuadro de un clic: la escena tiene que entrar con clave
// nueva y sin fundido, o los textos y las capas se separan al hacer zoom con los botones.
const test=require("node:test"),a=require("node:assert/strict"),Module=require("node:module");
const load=Module._load,mk=kind=>(...args)=>({kind,args});
Module._load=function(id,...rest){return id==="@opencode/ui"?{box:mk("box"),text:mk("text"),canvas:mk("canvas")}:load.call(this,id,...rest);};
const gpu=require("../plugin/gpu.js");
test("cut recrea la escena entera en su lugar final",()=>{
  const cam={x:0,y:0,z:1},key=()=>gpu.scene(10,10,cam,[]).args[0].key,before=key();
  a.equal(key(),before);gpu.cut();a.notEqual(key(),before);
  const still=key();cam.y-=40;a.notEqual(key(),still,"la rueda mueve la cámara");
});
test("ningún nodo de la escena tiene transición de entrada o salida",()=>{
  const p=gpu.painter(100,100);p.rect(0,0,5,5,1,"#ffffff");p.text("hola",1,10,8,"#ffffff",40);
  const root=p.finish(),view={Memo:(k,v,build)=>build()},cam={x:0,y:0,z:1};
  const all=[root,...root.args[1],gpu.scene(10,10,cam,[]),gpu.fresh(p),gpu.grid(view,50,50,cam,20,"#ffffff"),gpu.layer(view,"x",[1],50,50,cam,()=>{})];
  for(const n of all){const props=n.kind==="text"?n.args[1]:n.args[0];a.equal(props.enter,"none",n.kind);a.equal(props.exit,"none",n.kind);}
});
test("una capa que cambia de contenido o de ancla no conserva la clave",()=>{
  const view={Memo:(k,v,build)=>build()},key=(version,y)=>gpu.layer(view,"k",version,50,50,{x:0,y,z:1},()=>{}).args[0].key;
  const first=key([1],0);a.equal(key([1],3),first,"un desplazamiento chico reusa la capa");
  a.notEqual(key([2],3),first);const second=key([2],3);a.notEqual(key([2],900),second);
});
