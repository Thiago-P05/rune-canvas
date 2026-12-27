"use strict";
const ui=require("@opencode/ui");
const zero={left:0,top:0};
// El motor anima con un resorte la posición y la escala de cada nodo que cambia por un clic, una
// tecla o la rueda, pero no lo que dibuja un canvas: textos, capas y líneas se separan hasta que
// llegan. Acá nada conserva la clave si cambia de lugar: la escena la renueva con la cámara y con
// `cut()`, cada capa con su contenido y `fresh` siempre. Así todo entra en su lugar final, y
// `still` le quita el fundido de entrada.
const still={enter:"none",exit:"none"};
let epoch=0;
const cut=()=>{epoch=(epoch+1)%1e9;};
const scene=(w,h,cam,nodes)=>ui.box({...still,key:["scene",epoch,cam.x,cam.y,cam.z].join(":"),w,h,pin:zero},nodes);
let drawn=0;
const fresh=p=>ui.box({...still,key:"live-"+(drawn=(drawn+1)%1e9),w:p.w,h:p.h,pin:zero},[p.finish()]);
function tint(color,opacity=1){
    return opacity>=1?color:color.slice(0,7)+Math.round(255*Math.max(0,opacity)).toString(16).padStart(2,"0");
}
// Keep native text in paint order. A text run closes the current GPU batch.
function painter(w,h,{x=0,y=0,z=1}={}){
    const nodes=[],X=v=>x+v*z,Y=v=>y+v*z,point=([a,b])=>[X(a),Y(b)];
    let shapes=[],cost=0;
    function flush(){
        if(shapes.length)nodes.push(ui.canvas({...still,w,h,pin:zero,shapes}));
        shapes=[];cost=0;
    }
    function add(op){
        const units=op.d?Math.max(8,Math.ceil(op.d.length/8)):op.points?op.points.length:op.kind==="circle"?32:8;
        if(units>16384||op.d&&op.d.length>32768)throw new Error("Figura demasiado compleja para el lienzo");
        if(shapes.length>=2048||cost+units>16384)flush();
        shapes.push(op);cost+=units;
    }
    function line(points,color,width,dash){
        for(let i=0;i<points.length-1;i+=2047){
            add({kind:"polyline",points:points.slice(i,i+2048).map(point),color,width:width*z,join:"round",cap:"round",...(dash?{dash:dash.map(v=>v*z)}:{})});
        }
    }
    function rect(a,b,width,height,radius,fill,stroke,sw=1,dash){
        add({kind:"rect",rect:[X(a),Y(b),width*z,height*z],radius:radius*z,...(fill?{fill}:{}),...(stroke?{stroke,strokeWidth:sw*z}:{}),...(dash?{dash}:{})});
    }
    function text(value,a,b,size,color,max){
        if(!value)return;
        flush();
        nodes.push(ui.text(value,{...still,pin:{left:X(a),top:Y(b-size)},size:size*z,lineHeight:size*1.26*z,color,noWrap:true,...(max?{w:max*z,truncate:true}:{})}));
    }
    function visible(l,t,r,b,pad=0){return X(r)>=-pad&&X(l)<=w+pad&&Y(b)>=-pad&&Y(t)<=h+pad;}
    function finish(){flush();return ui.box({...still,w,h,pin:zero},nodes);}
    return {w,h,X,Y,z,point,add,line,rect,text,visible,finish};
}
function grid(view,w,h,cam,step,color){
    const pitch=Math.round(step),scale=step/pitch;
    const W=w*1.04+pitch*2,H=h*1.04+pitch*2;
    const dots=view.Memo("dots",[w,h,pitch,color].join(":"),()=>{
        const p=painter(W,H);
        for(let y=1;y<H;y+=pitch){
            p.add({kind:"line",from:[.2,y],to:[W,y],width:1.6,color,dash:[1.6,pitch-1.6],cap:"butt"});
        }
        return p.finish();
    });
    return ui.box({...still,key:"paper-layer",w:W,h:H,scale,origin:{x:0,y:0},pin:{left:cam.x%step-step,top:cam.y%step-step}},[dots]);
}
// Only store numeric anchors (not host nodes). Hysteresis avoids rebaking
// a whole layer on either side of a grid boundary during tiny movements.
const anchors=new Map(),serials=new Map();
function layer(view,key,version,w,h,cam,paint){
    let anchor=anchors.get(key);
    let scale=anchor?cam.z/anchor.z:1;
    const W=w*1.32+144,H=h*1.32+144;
    if(!anchor||anchor.w!==w||anchor.h!==h||scale<.78||scale>1.34||
        Math.abs(cam.x-anchor.x*scale-w/2)>(W*scale-w)/2||
        Math.abs(cam.y-anchor.y*scale-h/2)>(H*scale-h)/2){
        anchor={w,h,x:cam.x-w/2,y:cam.y-h/2,z:cam.z};
        anchors.set(key,anchor);scale=1;
    }
    const {x,y,z}=anchor;
    const signature=JSON.stringify([version,w,h,x,y,z]);
    let serial=serials.get(key);
    if(!serial||serial.signature!==signature)serials.set(key,serial={signature,n:serial?(serial.n+1)%1e9:0});
    const node=view.Memo(key,signature,()=>{
        const p=painter(W,H,{x:x+W/2,y:y+H/2,z});
        paint(p);
        return p.finish();
    });
    return ui.box({...still,key:"layer-"+key+"-"+serial.n,w:W,h:H,scale,pin:{left:cam.x-x*scale-W/2,top:cam.y-y*scale-H/2}},[node]);
}
module.exports={cut,scene,fresh,still,painter,grid,layer,tint};
