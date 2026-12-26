import {build} from "../outputs/Canvas/node_modules/esbuild/lib/main.js";
import {cp,readFile,mkdir} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import {resolve} from "node:path";

const canvas=fileURLToPath(new URL("../outputs/Canvas/",import.meta.url));
const plugin=resolve(canvas,"../DSH/dsh-plugin-canvas");
await mkdir(resolve(plugin,"dist"),{recursive:true});
for(const asset of ["index.html","dist/editor.js","dist/editor.css","dist/fonts"]) {
  await cp(resolve(canvas,"plugin",asset),resolve(plugin,asset),{recursive:true});
}
let source=await readFile(resolve(canvas,"src/server.mjs"),"utf8");
function replaceOnce(pattern,replacement) {
  if(source.split(pattern).length!==2) throw Error(`画布服务入口已变更 ${pattern}`);
  source=source.replace(pattern,replacement);
}
replaceOnce("const port = Number(process.env.CANVAS_PORT || 47631);",
  "export function createCanvas(folder,port,webOrigin,subscribe) {");
replaceOnce("const folder = process.env.CANVAS_DIR || DRAWINGS;","");
replaceOnce("frame-ancestors 'none'","frame-ancestors ${webOrigin}");
replaceOnce('if (path==="/health")','if (path==="/panel") return subscribe(request,response);\n    if (path==="/health")');
replaceOnce('server.listen(port,"127.0.0.1",()=>console.log(`Local Canvas ${origin}`));',`
  return {run,server,close(){
    for(const client of sockets.clients) client.terminate();
    sockets.close();
    server.close();
    server.closeAllConnections();
  }};
}`);
await build({stdin:{contents:source,resolveDir:canvas,sourcefile:"server.mjs"},
  outfile:resolve(plugin,"dist/server.cjs"),bundle:true,platform:"node",format:"cjs",target:"node24"});
