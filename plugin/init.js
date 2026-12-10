const plugin=require("@opencode/plugin");
const window=require("./window");
const legacyArchitectures=require("./legacy-architectures");
module.exports=plugin.defineWindow(ctx=>{window(ctx);legacyArchitectures(ctx);});
