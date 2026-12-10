const test=require("node:test"),a=require("node:assert/strict");
const th=require("../plugin/theme"),icons=require("../plugin/icons");

test("the scheme comes from Theme.IsDark, then view.dark, then dark; nothing throws",()=>{
  const ctxWith=(service)=>({GetService:()=>service});
  const live={dark:false,connect:[]};
  const service={IsDark:()=>live.dark,Changed:{Connect:f=>{live.connect.push(f);return {};}}};
  let fired=0;const w=th.watch(ctxWith(service),()=>{fired++;});
  a.equal(w.available(),true);a.equal(w.dark(),false);live.dark=true;a.equal(w.dark(),true);
  live.connect.forEach(f=>f());a.equal(fired,1);
  // the service wins over view.dark, view.dark over the default, the default is dark
  a.equal(th.watch(ctxWith(service),()=>{}).dark({dark:false}),true);
  const none=th.watch(ctxWith(undefined),()=>{});a.equal(none.available(),false);
  a.equal(none.dark(),true);a.equal(none.dark({}),true);a.equal(none.dark({dark:false}),false);a.equal(none.dark({dark:true}),true);
  // hostile or partial services degrade to the fallback
  a.equal(th.watch(ctxWith({IsDark:()=>{throw new Error("boom");}}),()=>{}).dark(),true);
  a.equal(th.watch(ctxWith({IsDark:()=>"yes"}),()=>{}).dark({dark:false}),false);
  a.equal(th.watch(ctxWith({IsDark:()=>true,Changed:{Connect(){throw new Error("no signal");}}}),()=>{}).dark(),true);
  a.equal(th.watch({GetService(){throw new Error("no service");}},()=>{}).dark(),true);
  a.doesNotThrow(()=>th.watch(ctxWith({IsDark:()=>true,Changed:{Connect:f=>{f();return {};}}}),()=>{throw new Error("late");}));
});
test("chrome text and controls have contrast on both papers",()=>{
  for(const dark of [true,false]){
    const C=th.pick(th.chrome,dark);
    a.ok(th.contrast(C.ink,C.paper)>=12,"ink "+dark);
    a.ok(th.contrast(C.ink,C.card)>=10,"ink on card "+dark);
    a.ok(th.contrast(C.muted,C.paper)>=4.5&&th.contrast(C.muted,C.card)>=4.5,"muted "+dark);
    a.ok(th.contrast(C.faint,C.card)>=3.5,"captions "+dark);
    a.ok(th.contrast(C.chipOnRim,C.card)>=3,"selection ring "+dark);
    a.ok(th.contrast(C.error,C.card)>=4.5,"error "+dark);
    a.ok(th.contrast(C.rim,C.paper)>=1.2,"border is visible "+dark);
  }
  a.equal(th.chrome.dark.paper,"#100c10");a.equal(th.chrome.light.paper,"#ffffff");
  a.equal(th.canvas.dark.paper,th.chrome.dark.paper);a.equal(th.diagram.dark.paper,th.canvas.dark.paper);
  a.equal(th.diagram.dark.dots,th.canvas.dark.dots);a.equal(th.diagram.light.paper,th.canvas.light.paper);
});

test("icons: only bundled names and #RRGGBB colors reach the markup",()=>{
  const s=icons.svg("lock","#112233",16);
  a.ok(s.startsWith("<svg ")&&s.includes('stroke="#112233"')&&s.includes('width="16"'));
  a.equal(icons.svg("</svg><image href=x>","#112233",16),icons.svg("more","#112233",16));
  a.ok(!icons.svg("lock",'"/><script>',16).includes("script")&&icons.svg("lock","red",16).includes("#888888"));
  for(const name of Object.keys(icons.paths))a.match(icons.svg(name,"#000000",18),/^<svg [^>]+><path d="[^"<>]+"[^>]+\/><\/svg>$/);
});
test("the icon cache is per name, color and size, bounded, and released with the panel",()=>{
  const made=[],freed=[];
  const images={FromSvg:s=>{made.push(s);return made.length;},Release:id=>freed.push(id)};
  const c=icons.createIcons(images);
  const x=c.image("lock","#000000",16);a.equal(c.image("lock","#000000",16),x);a.equal(made.length,1);
  c.image("lock","#ffffff",16);c.image("lock","#000000",18);a.equal(made.length,3);
  c.release();a.deepEqual(freed.sort(),[1,2,3]);a.equal(c.size(),0);
  for(let i=0;i<400;i++)c.image("lock","#"+(i%256).toString(16).padStart(2,"0").repeat(3),16+(i%7));
  a.ok(c.size()<=160);
});
test("an icon button is a focusable named control; disabled takes no press and dims",()=>{
  const ui=new Proxy({}, {get:(_,k)=>k==="hex"?(c=>c):((p,children)=>({p,children:Array.isArray(children)?children:[]}))});
  const c=icons.createIcons({FromSvg:s=>s,Release(){}});
  const base={key:"k",icon:"undo",label:"Deshacer",color:"#000000",fill:"#00000000",onFill:"#eee",ring:"#f00",hover:"#ddd",onPress(){}};
  const on=icons.iconButton(ui,c,{...base,on:true}).p,off=icons.iconButton(ui,c,{...base,disabled:true}).p,exact=icons.iconButton(ui,c,{...base,on:true,exact:true}).p;
  a.equal(on.role,"button");a.equal(on.focusable,true);a.equal(on.label,"Deshacer (activo)");a.equal(exact.label,"Deshacer");
  a.equal(typeof on.onPress,"function");a.ok(!off.onPress&&off.disabled&&off.opacity<1);
  a.equal(on.help,"Deshacer");
});
