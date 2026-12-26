import {build} from "esbuild";
import {cp, mkdir, readFile, writeFile} from "node:fs/promises";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";

process.chdir(fileURLToPath(new URL(".", import.meta.url)));
await mkdir("drawings", {recursive:true});
await mkdir("plugin/dist", {recursive:true});
await Promise.all([
  build({
    entryPoints:["src/editor.jsx"], outfile:"plugin/dist/editor.js",
    banner:{js:'window.EXCALIDRAW_ASSET_PATH="/dist/";'},
    plugins:[{name:"offline-fonts",setup(builder){
      builder.onLoad({filter:/excalidraw\/dist\/prod\/index\.js$/},async ({path})=>{
        const text=await readFile(path,"utf8");
        const matches=[...text.matchAll(/Array\.from\(([\w$]+)\.registered\.entries\(\)\)/g)];
        if(matches.length!==1) throw Error("请检查当前 Excalidraw 版本的字体注册接口");
        const paste=/[\w$]+\.pasteFromClipboard\(([\w$]+\(\{types:[\w$]+\}\))\)/g;
        if([...text.matchAll(paste)].length!==1) throw Error("请检查当前 Excalidraw 版本的右键粘贴入口");
        const editor=text.replace(paste,"document.dispatchEvent($1)");
        return {contents:`${editor}\nexport {${matches[0][1]} as LocalFonts};`};
      });
      builder.onLoad({filter:/excalidraw\/dist\/prod\/chunk-.*\.js$/},async ({path})=>{
        const text=await readFile(path,"utf8");
        return {contents:text.replace(/`https:\/\/esm\.sh\/.*?\/dist\/prod\/`/g,'location.origin+"/dist/"')};
      });
    }}],
    define: {"process.env.NODE_ENV": '"production"', "import.meta.env.DEV":"false"},
    bundle:true, minify:true, format:"esm", conditions:["production"], target:"chrome120",
    external:["./fonts/*"], legalComments:"eof"
  }),
  build({
    entryPoints:["src/server.mjs"], outfile:"plugin/dist/server.cjs",
    bundle:true, platform:"node", format:"cjs", target:"node22",
    define:{DRAWINGS:JSON.stringify(resolve("drawings"))}
  }),
  cp("node_modules/@excalidraw/excalidraw/dist/prod/fonts","plugin/dist/fonts",{recursive:true}),
  writeFile("plugin/.mcp.json", JSON.stringify({mcpServers:{
    canvas:{command:process.execPath,args:[resolve("plugin/bridge.mjs")]}
  }},null,2)+"\n")
]);
