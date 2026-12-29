import {build} from "esbuild";
import {cp, mkdir, readFile, readdir, rm, writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {notices} from "../../work/notices.mjs";
import {fileURLToPath} from "node:url";

process.chdir(fileURLToPath(new URL(".", import.meta.url)));
const version=JSON.parse(await readFile("plugin/.codex-plugin/plugin.json","utf8")).version;
const hash=createHash("sha256");
const sources=(await readdir("src")).filter(name=>/\.(?:css|js|jsx|mjs)$/.test(name)).sort();
for(const path of ["build.mjs","package-lock.json","plugin/.codex-plugin/plugin.json","plugin/index.html",
  "plugin/bridge.mjs","plugin/attachments.mjs","plugin/skills/canvas/SKILL.md",...sources.map(name=>`src/${name}`)]) {
  hash.update(path).update("\0").update(await readFile(path)).update("\0");
}
const compatibleServers=version==="2.4.10"?[
  {version:"2.4.1",build:"47814c186de95280366fe4e4"},
  {version:"2.4.2",build:"f0188f0ead448781101f6825"},
  {version:"2.4.3",build:"b01aa36ccd91a1fbb86d9bef"},
  {version:"2.4.4",build:"373a708e7a9363538355a560"},
  {version:"2.4.5",build:"581d442c3061ec236eec6b69"},
  {version:"2.4.6",build:"d0954fbec4361a9b3a163afa"},
  {version:"2.4.7",build:"bcf8da344f36c314b3526cfc"},
  {version:"2.4.8",build:"86b3d8103a83facd9ad75557"},
  {version:"2.4.9",build:"0ac2e30146ba072a561649db"}
]:[];
const identity={version,build:hash.digest("hex").slice(0,24),compatibleServers};
const define={__CANVAS_BUILD__:JSON.stringify(identity.build),__CANVAS_VERSION__:JSON.stringify(version)};
const clientDefine={...define,__CANVAS_COMPATIBLE_SERVERS__:JSON.stringify(compatibleServers)};
await mkdir("plugin/dist", {recursive:true});
await rm("plugin/dist/fonts",{recursive:true,force:true});
const [editor,service]=await Promise.all([
  build({
    absWorkingDir:process.cwd(),
    entryPoints:["src/editor.jsx"], outfile:"plugin/dist/editor.js",
    banner:{js:'window.EXCALIDRAW_ASSET_PATH=new URL("./",import.meta.url).href;'},
    plugins:[{name:"offline-fonts",setup(builder){
      builder.onLoad({filter:/excalidraw[\\/]dist[\\/]prod[\\/]index\.js$/},async ({path})=>{
        const text=await readFile(path,"utf8");
        const matches=[...text.matchAll(/Array\.from\(([\w$]+)\.registered\.entries\(\)\)/g)];
        if(matches.length!==1) throw Error("请检查当前 Excalidraw 版本的字体注册接口");
        const paste=/[\w$]+\.pasteFromClipboard\(([\w$]+\(\{types:[\w$]+\}\))\)/g;
        if([...text.matchAll(paste)].length!==1) throw Error("请检查当前 Excalidraw 版本的右键粘贴入口");
        const editor=text.replace(paste,"document.dispatchEvent($1)");
        return {contents:`${editor}\nexport {${matches[0][1]} as LocalFonts};`};
      });
      builder.onLoad({filter:/excalidraw[\\/]dist[\\/]prod[\\/]chunk-.*\.js$/},async ({path})=>{
        const text=await readFile(path,"utf8");
        const offline=text.replace(/VITE_APP_FIREBASE_CONFIG:\s*'\{[^']*\}'/g,"VITE_APP_FIREBASE_CONFIG:'{}'");
        if(/AIza[\w-]{35}/.test(offline)) throw Error("请复核上游编辑器的云端配置，已停止构建");
        return {contents:offline.replace(/`https:\/\/esm\.sh\/.*?\/dist\/prod\/`/g,'window.EXCALIDRAW_ASSET_PATH')};
      });
    }}],
    define: {...clientDefine,
      "process.env.NODE_ENV": '"production"', "import.meta.env.DEV":"false"},
    bundle:true, minify:true, format:"esm", conditions:["production"], target:"chrome120",
    external:["./fonts/*"], legalComments:"eof", metafile:true
  }),
  build({
    absWorkingDir:process.cwd(),
    entryPoints:["src/start.mjs"], outfile:"plugin/dist/server.cjs",
    bundle:true, platform:"node", format:"cjs", target:"node22", metafile:true, define
  }),
  build({
    absWorkingDir:process.cwd(),
    stdin:{resolveDir:process.cwd(),contents:`import {connectPanel} from "./src/panel.js";
      connectPanel()?.catch(()=>{
        document.getElementById("root").textContent="面板未连接，请在当前会话重新打开画布。";
      });`},
    outfile:"plugin/dist/panel.js",bundle:true,minify:true,format:"iife",target:"chrome120",
    define:{...clientDefine,"import.meta.url":"document.currentScript.dataset.origin"}
  }),
  cp("node_modules/@excalidraw/excalidraw/dist/prod/fonts","plugin/dist/fonts",{recursive:true}),
  cp("plugin/assets/mark.svg","plugin/dist/mark.svg")
]);
await notices([editor,service]);
await writeFile("plugin/dist/build.json",JSON.stringify(identity)+"\n");
