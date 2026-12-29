import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {chmod,copyFile,lstat,mkdir,mkdtemp,readFile,readdir,rename,rm,writeFile} from "node:fs/promises";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {assets,buildService,copyFiles,pack} from "./build-dsh.mjs";
import {checkCodexPackage,checkDshManifest} from "./install.mjs";

const root=fileURLToPath(new URL("../",import.meta.url));
const canvas=join(root,"outputs/Canvas");
const output=join(root,"release");
const runtime=process.env.CANVAS_NODE_HOME&&resolve(process.env.CANVAS_NODE_HOME);
const codexOnly=process.argv.includes("--codex-only");
const desktopOnly=process.argv.includes("--desktop-only");
if(codexOnly&&desktopOnly) throw Error("--codex-only 和 --desktop-only 不能同时使用。");
const dshArchives=new Map([["Canvas-DSH-Web.tgz","web"],["Canvas-DSH-Desktop.tgz","desktop"]]);
const reuse=new Set(codexOnly?dshArchives.keys():desktopOnly?["Canvas-Codex.zip","Canvas-DSH-Web.tgz"]:[]);
const oldHashes=new Map();
const pluginSource=[".codex-plugin/plugin.json","bridge.mjs","attachments.mjs","index.html","skills/canvas/SKILL.md","assets/mark.svg","assets/composer.svg"];
const canvasSource=[".agents/plugins/marketplace.json","README.md","build.mjs","package.json","package-lock.json",
  ...pluginSource.map(path=>`plugin/${path}`),
  ...["Inspector.jsx","Library.jsx","assist.jsx","clipboard.js","components.js","editor.css","editor.jsx","fonts.js",
    "inspector.css","layout.js","library.css","panel.js","quality.js","references.js","scene.js","server.mjs","start.mjs","svg-elements.js","svg.js","sync.js","ui.jsx"].map(path=>`src/${path}`)];
const sourceFiles=[".gitignore","LICENSE","README.md","outputs/山海字谱-多字体拖拽测试.svg","outputs/DSH/README.md",
  ...canvasSource.map(path=>`outputs/Canvas/${path}`),
  ...["README.md","client.js","cordis.patch.yml","index.html","index.js","package.json"].map(path=>`outputs/DSH/dsh-plugin-canvas/${path}`),
  ...["build-desktop.mjs","build-dsh.mjs","install.mjs","notices.mjs","release.mjs","verify-desktop.mjs","verify-dsh.mjs","verify-dsh-compat.mjs",
    "verify-editing.mjs","verify-flow.mjs","verify-install.mjs","verify-panel.mjs","verify-quality.mjs","verify-studio.mjs","verify-sync.mjs","verify.mjs","安装画布.command"].map(path=>`work/${path}`)];
async function digest(directory,file) {
  const hash=createHash("sha256").update(await readFile(join(directory,file))).digest("hex");
  if(reuse.has(file)&&oldHashes.get(file)!==hash)
    throw Error(`${file} 与旧 SHA256SUMS 不符，已停止复用。`);
  return hash;
}
if(reuse.size) {
  const sums=await readFile(join(output,"SHA256SUMS"),"utf8");
  for(const line of sums.split(/\r?\n/)) {
    if(!line) continue;
    const entry=/^([a-f0-9]{64}) [ *](.+)$/i.exec(line);
    if(!entry||oldHashes.has(entry[2])) throw Error("旧 SHA256SUMS 格式错误或存在重复文件名。");
    oldHashes.set(entry[2],entry[1].toLowerCase());
  }
  checkDshManifest(JSON.parse(await readFile(join(root,"outputs/DSH/dsh-plugin-canvas/package.json"),"utf8")),"web");
  for(const file of reuse) {
    const path=join(output,file);
    if(!(await lstat(path)).isFile()) throw Error(`需要普通归档文件 ${file}`);
    await digest(output,file);
    const host=dshArchives.get(file);
    if(!host) continue;
    const manifest=execFileSync("tar",["-xOf",path,"package/package.json"],{encoding:"utf8"});
    checkDshManifest(JSON.parse(manifest),host);
  }
}
if(runtime) {
  if(process.platform!=="darwin"||process.arch!=="arm64") throw Error("合集构建需要 Apple 芯片 Mac");
  const binary=join(runtime,"bin/node");
  execFileSync("codesign",["--verify","--strict",binary]);
  const info=execFileSync(binary,["-p","[process.platform,process.arch,process.versions.node.split('.')[0]].join('-')"],{encoding:"utf8"});
  if(info.trim()!=="darwin-arm64-24") throw Error("需要 macOS arm64 Node.js 24");
}
const archives=[];
await mkdir(output,{recursive:true});
const temp=await mkdtemp(join(output,".build-"));
try {
  const codex=desktopOnly?join(temp,"reuse","Canvas-Codex"):canvas;
  if(desktopOnly) {
    execFileSync("python3",["-m","zipfile","-e",join(output,"Canvas-Codex.zip"),join(temp,"reuse")]);
    checkCodexPackage(codex);
  }
  execFileSync(process.execPath,[join(canvas,"build.mjs")],{stdio:"inherit"});
  checkCodexPackage(canvas);
  if(!codexOnly) {
    await buildService();
    if(!desktopOnly) await pack("web");
    await pack("desktop");
  }
  const targets=desktopOnly?[]:["Canvas-Codex"];
  if(runtime) targets.push("Canvas-Mac-arm64");
  for(const name of targets) {
    const target=join(temp,name);
    const pluginFiles=[...pluginSource,"dist/build.json","dist/panel.js",...await assets(join(codex,"plugin"))];
    await copyFiles(codex,target,[".agents/plugins/marketplace.json",...pluginFiles.map(path=>`plugin/${path}`)]);
    checkCodexPackage(target);
    await copyFiles(root,target,["LICENSE","README.md"]);
    await copyFiles(root,target,["outputs/Canvas/README.md",...name==="Canvas-Mac-arm64"?
      ["outputs/DSH/README.md","outputs/DSH/dsh-plugin-canvas/README.md"]:[]]);
    await copyFiles(join(root,"work"),target,["install.mjs"]);
    if(name==="Canvas-Mac-arm64") {
      await copyFiles(join(root,"work"),target,["安装画布.command"]);
      await chmod(join(target,"安装画布.command"),0o755);
      await copyFiles(runtime,join(target,"runtime"),["bin/node","LICENSE"]);
      for(const file of dshArchives.keys()) await copyFile(join(output,file),join(target,file));
    }
    const files={};
    for(const item of await readdir(target,{recursive:true,withFileTypes:true})) {
      if(!item.isFile()) continue;
      const file=join(item.parentPath,item.name).slice(target.length+1).replaceAll("\\","/");
      files[file]=await digest(target,file);
    }
    await writeFile(join(target,"files.json"),JSON.stringify(files,null,2)+"\n");
    const archive=`${name}.zip`;
    if(name==="Canvas-Mac-arm64") execFileSync("python3",["-m","zipfile","-c",archive,name],{cwd:temp});
    else execFileSync("zip",["-Xqr",archive,name],{cwd:temp});
    archives.push(archive);
  }
  if(process.argv.includes("--source")) {
    const name="Canvas-Source",archive=`${name}.zip`;
    const target=join(temp,name);
    await copyFiles(root,target,sourceFiles);
    await chmod(join(target,"work/安装画布.command"),0o755);
    execFileSync("python3",["-m","zipfile","-c",archive,name],{cwd:temp});
    archives.push(archive);
  }
  const existing=[...dshArchives.keys()];
  if(desktopOnly) existing.push("Canvas-Codex.zip");
  const lines=await Promise.all([...existing,...archives].map(async file=>
    `${await digest(existing.includes(file)?output:temp,file)}  ${file}`));
  await writeFile(join(temp,"SHA256SUMS"),lines.join("\n")+"\n");
  for(const file of [...archives,"SHA256SUMS"]) await rename(join(temp,file),join(output,file));
  console.log(lines.join("\n"));
} finally {
  await rm(temp,{recursive:true,force:true});
}
