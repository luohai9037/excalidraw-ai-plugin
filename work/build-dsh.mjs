import {build} from "../outputs/Canvas/node_modules/esbuild/lib/main.js";
import {execFileSync} from "node:child_process";
import {cp, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {dirname, join, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {checkDshManifest,checkDshPackage,dshTargets} from "./install.mjs";

const root=fileURLToPath(new URL("../",import.meta.url));
const canvas=join(root,"outputs/Canvas");
const plugin=join(root,"outputs/DSH/dsh-plugin-canvas");
const output=join(root,"release");

export async function copyFiles(source,target,files) {
  for(const path of files) {
    let origin=source;
    for(const part of path.split("/")) {
      origin=join(origin,part);
      if(!part||part===".."||(await lstat(origin)).isSymbolicLink()) throw Error(`不安全的路径 ${path}`);
    }
    if(!(await lstat(origin)).isFile()) throw Error(`需要普通文件 ${path}`);
    if(!path.endsWith(".woff2")&&!path.endsWith("/node")) {
      const text=await readFile(origin,"utf8");
      if(text.includes(root)||/\/Users\/[\w.-]+\/|-----BEGIN (?:\w+ )?PRIVATE KEY-----|(?:github_pat_|gh[pousr]_|sk-proj-)[\w-]{24,}/.test(text)) throw Error(`疑似敏感内容 ${path}`);
    }
    await mkdir(dirname(join(target,path)),{recursive:true});
    await cp(origin,join(target,path));
  }
}

export async function assets(source) {
  const files=["dist/editor.js","dist/editor.css","dist/server.cjs","dist/mark.svg","dist/THIRD-PARTY.txt"];
  const fontFiles=[];
  const fonts=join(source,"dist/fonts");
  for(const name of await readdir(fonts,{recursive:true})) {
    const path=name.replaceAll("\\","/");
    if(/^[\w-]+\/[\w.-]+\.woff2$/.test(path)) fontFiles.push(`dist/fonts/${path}`);
    else if(!/^[\w-]+$/.test(path)||!(await lstat(join(fonts,name))).isDirectory()) throw Error(`异常字体路径 ${path}`);
  }
  if(!fontFiles.length) throw Error("缺少字体");
  return [...files,...fontFiles];
}

export async function buildService() {
  const source=join(canvas,"plugin");
  await rm(join(plugin,"dist/fonts"),{force:true,recursive:true});
  await copyFiles(source,plugin,(await assets(source)).filter(path=>path!=="dist/server.cjs"));
  await build({
    entryPoints:[join(canvas,"src/server.mjs")],outfile:join(plugin,"dist/server.cjs"),
    bundle:true,platform:"node",format:"cjs",target:"node24"
  });
}

export async function pack(host) {
  if(!["desktop","web"].includes(host)) throw Error("未知 DSH 宿主");
  const desktop=host==="desktop";
  const manifest=JSON.parse(await readFile(join(plugin,"package.json"),"utf8"));
  checkDshManifest(manifest,"web");
  const staging=await mkdtemp(join(tmpdir(),"canvas-package-"));
  try {
    await mkdir(output,{recursive:true});
    const files=["index.js","client.js","index.html","README.md","cordis.patch.yml",...await assets(plugin)];
    await copyFiles(plugin,staging,files);
    await copyFiles(root,staging,["LICENSE"]);
    manifest.license="MIT";
    if(desktop) {
      manifest.canvasHost=host;
      manifest.version=dshTargets.desktop.version;
      manifest.engines.dsh=dshTargets.desktop.runtimes.join(" || ");
      manifest.peerDependencies["@deepseek-ai/dsh-tools"]=manifest.engines.dsh;
      manifest.description="Excalidraw SVG 画布 · Desktop 0.4.0-rc.1 已验证加载和工具，0.3.0-rc.5 待实机复测。";
      manifest.canvasSupport=[
        "0.4.0-rc.1 · 已在 Apple 芯片 Mac 验证包识别、加载、右栏注册和 10 个工具。",
        "Chrome · 已验证粘贴 SVG、改字、选区、预览、保存、重开和导出。",
        "0.3.0-rc.5 · 保留安装目标。已核对源码并模拟右栏，未在旧宿主运行。",
        "两版均未实测桌面安装、真实会话输入和模型对话。",
        "其他桌面版本未验证，当前包不接受安装。Web 请用独立包。"
      ];
    }
    await writeFile(join(staging,"package.json"),JSON.stringify(manifest,null,2)+"\n");
    checkDshPackage(staging,host);
    const args=["pack","--ignore-scripts","--json","--offline"];
    const [packed]=JSON.parse(execFileSync(process.platform==="win32"?"npm.cmd":"npm",args,
      {cwd:staging,shell:process.platform==="win32",encoding:"utf8"}));
    const included=new Set(packed.files.map(item=>item.path));
    for(const path of ["package.json","LICENSE",...files]) if(!included.has(path)) throw Error(`DSH 包缺少 ${path}`);
    const target=join(output,desktop?"Canvas-DSH-Desktop.tgz":"Canvas-DSH-Web.tgz");
    const source=join(staging,`${manifest.name}-${manifest.version}.tgz`);
    await cp(source,`${target}.partial`);
    await rename(`${target}.partial`,target);
  } finally {
    await rm(staging,{recursive:true,force:true});
  }
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  await buildService();
  await pack("web");
}
