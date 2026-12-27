"use strict";
const {painter,layer,grid,tint,scene,fresh}=require("./gpu");
const m=require("./model"),T=require("./text"),theme=require("./theme"),art=require("./art");

// Intersect the diagonal pattern with the shape analytically (no mask or image).
function hatch(p,l,t,r,b,ellipse,color){
    const a=(r-l)/2,c=(b-t)/2,x=l+a,y=t+c;
    if(!a||!c)return;
    const step=6*Math.SQRT2,extent=ellipse?Math.hypot(a,c):a+c;
    const start=Math.max(x+y-extent,(-p.X(0)-p.Y(0))/p.z);
    const end=Math.min(x+y+extent,(p.w+p.h-p.X(0)-p.Y(0))/p.z);
    for(let k=Math.ceil(start/step)*step;k<end;k+=step){
        let lo=Math.max(l,k-b),hi=Math.min(r,k-t);
        if(ellipse){
            const mid=x+(k-x-y)*a*a/(extent*extent);
            const half=a*c/extent*Math.sqrt(Math.max(0,1-((k-x-y)/extent)**2));
            lo=mid-half;hi=mid+half;
        }
        if(hi>lo)p.line([[lo,k-lo],[hi,k-hi]],color,1.5);
    }
}
function shape(p,o,dark,dim=false){
    if(!o||o.type==="image")return;
    const [l,t,r,b]=m.bounds(o),z=p.z,width=o.width||1;
    if(!p.visible(l,t,r,b,(width+12)*z))return;
    const alpha=(o.opacity??1)*(dim?m.eraser.preview:1),ink=tint(theme.ink(o.ink,dark),alpha);
    if(o.type==="text")return p.text(o.text,l,o.p[0][1],T.size(o),ink);
    if(o.type==="sticky"){
        const L=T.stickyLayout(o);
        p.rect(l,t,L.width,L.height,0,tint(o.fill||T.STICKY.fill,alpha),tint(T.STICKY.border,alpha));
        L.lines.forEach((s,i)=>p.text(s,l+L.padding,t+L.padding+L.fontSize+i*L.lineHeight,L.fontSize,tint(o.ink||T.STICKY.ink,alpha)));
        return;
    }
    if(o.type==="rect"||o.type==="ellipse"){
        const base=o.fill&&o.fill!=="none"?theme.ink(o.fill,dark):null;
        const fill=base&&tint(base,alpha*(o.fillStyle==="soft"?.5:o.fillStyle==="hatch"?.12:1));
        if(o.type==="rect")p.rect(l,t,r-l,b-t,0,fill,ink,width);
        else{
            const a=p.X(l),c=p.X(r),y=p.Y((t+b)/2),rx=(c-a)/2,ry=(b-t)*z/2;
            if(rx&&ry)p.add({kind:"path",d:"M"+a+" "+y+"a"+rx+" "+ry+" 0 1 0 "+2*rx+" 0a"+rx+" "+ry+" 0 1 0 "+(-2*rx)+" 0Z",stroke:ink,strokeWidth:width*z,...(fill?{fill}:{})});
            else p.line(o.p,ink,width);
        }
        if(base&&o.fillStyle==="hatch")hatch(p,l,t,r,b,o.type==="ellipse",tint(base,alpha));
        return;
    }
    const dot=(v,radius)=>p.add({kind:"circle",center:p.point(v),radius:radius*z,fill:ink});
    if(o.p.length===1)return dot(o.p[0],width/2);
    if(o.type==="pen"&&o.penMode&&o.penMode!=="monoline"){
        const {left,right,first,last,r0,r1}=art.outline(o);
        p.add({kind:"polygon",points:left.concat(right.reverse()).map(p.point),fill:ink});
        dot(first,r0);dot(last,r1);return;
    }
    const dash=art.dashArray(o.lineStyle,width);
    p.line(o.p,ink,width,dash?dash.split(" ").map(Number):null);
    if(o.type==="arrow")for(const tip of m.arrowTips(o))p.line([o.p[o.p.length-1],tip],ink,width);
}
function board(id){
    let doc=null,version=0;
    const bands=[];
    return function render(view,s,w,h,dark,skip,handle,photos){
        if(doc!==s.doc){
            doc=s.doc;
            for(let i=0;i<doc.length;i+=48){
                const old=bands[i/48],items=doc.slice(i,i+48);
                if(!old||old.items.length!==items.length||items.some((o,j)=>old.items[j]!==o))
                    bands[i/48]={items,version:++version};
            }
            bands.length=Math.ceil(doc.length/48);
        }
        const g=s.drag,z=s.zoom,cam={x:s.x,y:s.y,z},P=theme.pick(theme.canvas,dark);
        const nodes=[grid(view,w,h,cam,art.paperStep(z),P.dots),...photos];
        const moving=g&&g.preview?(g.tool==="select"?s.sel:g.tool==="resize"?g.index:doc.length):-1;
        const hit=g&&g.tool==="erase"?g.hit:null;
        const fixed=(a,b)=>{
            if(b<=a)return;
            for(let start=a;start<b;){
                const band=Math.floor(start/48),end=Math.min(b,(band+1)*48);
                const first=start;
                nodes.push(layer(view,"ink"+first,[id,bands[band].version,dark,skip,end,hit?Array.from(hit):null],w,h,cam,p=>{
                    for(let i=first;i<end;i++)if(i!==skip)shape(p,doc[i],dark,hit&&hit.has(i));
                }));
                start=end;
            }
        };
        fixed(0,moving<0?doc.length:moving);
        if(moving>=0){
            const live=painter(w,h,cam);
            shape(live,g.preview,dark);
            nodes.push(fresh(live));
            fixed(moving+1,doc.length);
        }
        const p=painter(w,h,cam),chosen=m.selection(s),pad=4/z;
        let right=-Infinity,top=Infinity;
        for(const i of chosen){
            if(i===skip)continue;
            const o=i===moving?g.preview:doc[i];
            if(!o)continue;
            const [l,t,r,b]=m.bounds(o);
            if(!p.visible(l,t,r,b,12))continue;
            p.rect(l-pad,t-pad,r-l+2*pad,b-t+2*pad,0,null,P.select,1/z,[4,3]);
            right=Math.max(right,r+pad);top=Math.min(top,t-pad);
            if(o.type==="text"&&handle&&chosen.length===1){
                const [x,y]=art.handleAt(o,z),d=(handle==="active"?12:10)/z;
                p.rect(x-d/2,y-d/2,d,d,2/z,handle==="rest"?P.paper:P.select,P.select,1.5/z);
                p.line([[x-2/z,y+2/z],[x+2/z,y-2/z]],handle==="rest"?P.select:P.paper,1.4/z);
            }
        }
        if(chosen.length>1&&isFinite(top)){
            p.rect(right-14/z,top-10/z,30/z,20/z,7/z,P.select);
            p.text(String(chosen.length),right-10/z,top+4/z,11/z,P.paper);
        }
        if(g&&g.tool==="lasso"&&g.pts.length>1){
            if(g.pts.length>2)p.add({kind:"polygon",points:g.pts.map(p.point),fill:tint(P.select,.1)});
            p.line(g.pts.concat([g.pts[0]]),P.select,1.5/z,[5/z,4/z]);
        }
        nodes.push(fresh(p));
        if(hit){
            const guide=painter(w,h);
            guide.line(g.trail,tint(P.guide,m.eraser.opacity),m.eraser.width);
            nodes.push(guide.finish());
        }
        return [scene(w,h,cam,nodes)];
    };
}
module.exports={board,shape};
