function flatten(node){return [node,...(node.children||[]).flatMap(flatten)];}
function ops(node){return flatten(node).flatMap(n=>n.p?.shapes||[]);}
function memo(){
    const cache=new Map();
    return (k,v,f)=>{
        if(cache.get(k)?.v!==v)cache.set(k,{v,node:f()});
        return cache.get(k).node;
    };
}
module.exports={flatten,ops,memo};
