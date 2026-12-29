import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {copyFileSync,existsSync,lstatSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,realpathSync,renameSync,rmSync,writeFileSync} from "node:fs";
import {homedir} from "node:os";
import {delimiter,dirname,join,relative,resolve,sep} from "node:path";
import {fileURLToPath} from "node:url";
import {isDeepStrictEqual} from "node:util";

const source=dirname(fileURLToPath(import.meta.url));
const base=join(homedir(),".local-canvas");
const market="excalidraw-ai";
const plugin=`local-canvas@${market}`;
const codexVersion="2.4.10";
export const dshTargets={
  desktop:{version:"2.2.0",runtimes:["0.3.0-rc.5","0.4.0-rc.1"]},
  web:{version:"2.1.0",runtimes:["0.3.0-rc.4"]}
};
const tools=["canvas_open","canvas_read","canvas_apply","canvas_import","canvas_fit","canvas_export",
  "canvas_preview","canvas_locate","canvas_library","canvas_insert"].sort();
const codexFiles=["plugin/bridge.mjs","plugin/attachments.mjs","plugin/dist/build.json","plugin/dist/server.cjs","plugin/dist/panel.js","plugin/dist/editor.js","plugin/dist/editor.css",
  "plugin/dist/mark.svg","plugin/dist/THIRD-PARTY.txt","plugin/assets/mark.svg","plugin/assets/composer.svg",
  "plugin/.codex-plugin/plugin.json","plugin/index.html","plugin/skills/canvas/SKILL.md",".agents/plugins/marketplace.json"];
const runtimeFiles=["runtime/bin/node","runtime/LICENSE"];
const fontPattern=/^plugin\/dist\/fonts\/[\w-]+\/[\w.-]+\.woff2$/;
const [host="codex",mode="--install"]=process.argv.slice(2);
const version=host==="codex"?codexVersion:dshTargets[host]?.version;
const target=join(base,host);
const desktop=host==="desktop";
const archive=`Canvas-DSH-${desktop?"Desktop":"Web"}.tgz`;
const profile=host==="codex"?resolve(process.env.CODEX_HOME||join(homedir(),".codex")):
  resolve(process.env.DSH_HOME||join(homedir(),".dsh"),"profiles",host);
const dshName="dsh-plugin-canvas";
const dshRoot=join(profile,"node_modules",dshName);
const marker=`${market}/${host}\n`;
const cli=host==="codex"?process.env.CANVAS_CODEX||"codex":desktop?
  process.env.CANVAS_DESKTOP||"/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh":
  process.env.CANVAS_DSH||"dsh";
const candidates=host==="codex"&&!process.env.CANVAS_CODEX?[cli,
  "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
  "/Applications/Codex.app/Contents/Resources/codex"]:[cli];
const env={...process.env,PATH:[dirname(process.execPath),process.env.PATH,"/opt/homebrew/bin","/usr/local/bin"].join(delimiter)};
const execute=(command,args)=>spawnSync(command,args,{env,encoding:"utf8",timeout:180000,maxBuffer:8*1024*1024,windowsHide:true});
let command;
function run(args) {
  const result=execute(command,args);
  if(result.status!==0) throw Error(host==="codex"?
    "Codex 操作失败。请确认 CLI 支持 plugin 命令，检查同名插件和写入权限后重试。":
    "DSH 插件操作失败。请先退出宿主，检查 pnpm、网络和配置目录后重试。");
  return result.stdout;
}
const readJson=path=>JSON.parse(readFileSync(path,"utf8"));
const status=path=>lstatSync(path,{throwIfNoEntry:false});
function regularFile(root,name) {
  let path=root;
  for(const part of name.split("/")) {
    path=join(path,part);
    if(status(path)?.isSymbolicLink()) throw Error(`不支持链接文件 ${name}`);
  }
  const info=status(path);
  if(!info?.isFile()||!info.size) throw Error(`缺少或损坏的文件 ${name}，请使用完整安装包。`);
  return path;
}
function checkIcons(root,metadata,allowed) {
  for(const [key,value] of Object.entries(metadata)) {
    if(value&&typeof value==="object") checkIcons(root,value,allowed);
    else if(/(?:icon|logo)(?:Dark|Light)?$/i.test(key)) {
      if(!allowed.includes(value)) throw Error(`图标路径不在安装清单中 ${key}`);
      regularFile(root,value.slice(2));
    }
  }
}
function codexManifest(root) {
  const manifest=readJson(regularFile(root,"plugin/.codex-plugin/plugin.json"));
  const catalog=readJson(regularFile(root,".agents/plugins/marketplace.json"));
  const entry=catalog.plugins?.[0];
  if(catalog.name!==market||catalog.plugins?.length!==1||entry?.name!=="local-canvas"||
    entry.source?.source!=="local"||entry.source.path!=="./plugin"||manifest.name!==entry.name)
    throw Error(`插件身份或本地市场来源不符，需要 ${plugin}。`);
  return manifest;
}
export function checkCodexPackage(root) {
  const manifest=codexManifest(root);
  if(manifest.version!==codexVersion||manifest.mcpServers!=="./.mcp.json") throw Error(`需要 ${plugin} ${codexVersion} 的插件清单和 MCP 配置。`);
  const metadata=readJson(regularFile(root,"plugin/dist/build.json"));
  if(metadata.version!==codexVersion||typeof metadata.build!=="string"||!/^[a-f0-9]{24}$/.test(metadata.build))
    throw Error(`需要 ${plugin} ${codexVersion} 的有效构建标识。`);
  if(manifest.interface?.logo!=="./assets/mark.svg"||manifest.interface.composerIcon!=="./assets/composer.svg")
    throw Error("Codex 的 logo 或 composerIcon 路径不正确。");
  checkIcons(join(root,"plugin"),manifest,["./assets/mark.svg","./assets/composer.svg"]);
  const mark=readFileSync(regularFile(root,"plugin/dist/mark.svg"));
  if(!mark.equals(readFileSync(join(root,"plugin/assets/mark.svg")))) throw Error("画布和 Codex 的 mark.svg 不一致。");
}
export function checkDshRuntime(expectedHost,reported) {
  const target=dshTargets[expectedHost];
  const runtime=reported.trim().replace(/\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*$/,"");
  if(!target?.runtimes?.includes(runtime))
    throw Error(`${expectedHost} 安装目标为 ${target?.runtimes?.join(" 或 ")}，当前版本未纳入验证，已停止安装。`);
}
export function checkDshManifest(manifest,expectedHost) {
  const target=dshTargets[expectedHost];
  if(!target?.runtimes||manifest.name!==dshName||manifest.version!==target.version||manifest.canvasHost!==expectedHost)
    throw Error(`需要 ${expectedHost} 的 ${dshName} ${target?.version}。`);
  const range=target.runtimes.join(" || ");
  if(manifest.engines?.dsh!==range||manifest.peerDependencies?.["@deepseek-ai/dsh-tools"]!==range)
    throw Error(`${expectedHost} 的 DSH 与工具版本声明必须同时匹配 ${range}。`);
  const client=manifest.dsh?.client;
  const services=["dsh-client-ui-sidebar-right","dsh-client-ui-react","dsh-client-ui-slots","dsh-api-session-controller","dsh-client-ui-conversation"];
  if(manifest.dsh?.bundle?.patch!=="./cordis.patch.yml"||client?.platform!=="web"||!Array.isArray(client.inject)||
    !services.every(service=>client.inject.includes(`@deepseek-ai/${service}`))||
    manifest.exports?.["."]!=="./index.js"||manifest.exports?.["./client"]!=="./client.js"||
    manifest.exports?.["./cordis.patch.yml"]!=="./cordis.patch.yml")
    throw Error("DSH 插件缺少服务、右栏或组合包入口。");
  if(expectedHost==="desktop"&&(!Array.isArray(manifest.canvasSupport)||
    !manifest.canvasSupport.every(line=>typeof line==="string")||
    !target.runtimes.every(version=>manifest.canvasSupport.some(line=>line.includes(version)))))
    throw Error("桌面画布缺少宿主版本及验证范围说明。");
}
export function checkDshPackage(root,expectedHost) {
  const manifest=readJson(regularFile(root,"package.json"));
  checkDshManifest(manifest,expectedHost);
  checkIcons(root,manifest,["./dist/mark.svg"]);
  for(const name of ["index.js","client.js","index.html","cordis.patch.yml","dist/editor.js","dist/editor.css",
    "dist/server.cjs","dist/mark.svg","dist/THIRD-PARTY.txt"]) regularFile(root,name);
  if(!readdirSync(join(root,"dist/fonts"),{recursive:true}).some(name=>name.endsWith(".woff2"))) throw Error("DSH 包缺少字体。");
}
function verifyFiles(root,files,destination) {
  const bundle=Object.hasOwn(files,"runtime/bin/node")||Object.hasOwn(files,"安装画布.command")||status(join(root,"runtime"));
  const fonts=Object.keys(files).filter(name=>fontPattern.test(name));
  if(host==="codex"&&!fonts.length) throw Error("缺少画布字体，请完整解压安装包。");
  const required=host==="codex"?[...codexFiles,...fonts,...bundle?runtimeFiles:[]]:[archive];
  const verified={};
  for(const name of required) {
    if(!Object.hasOwn(files,name)) throw Error(`缺少 ${name}，请完整解压安装包。`);
    const input=regularFile(root,name);
    if(destination) {
      mkdirSync(dirname(join(destination,name)),{recursive:true});
      copyFileSync(input,join(destination,name));
    }
    const digest=createHash("sha256").update(readFileSync(join(destination||root,name))).digest("hex");
    if(digest!==files[name]) throw Error(`文件校验失败 ${name}，请重新安装。`);
    verified[name]=digest;
  }
  return verified;
}
function serverConfig(files) {
  const command=files["runtime/bin/node"]?join(target,"runtime/bin/node"):process.execPath;
  return {mcpServers:{canvas:{command,args:[join(target,"plugin/bridge.mjs")]}}};
}
function stage(path) {
  const files=verifyFiles(source,readJson(regularFile(source,"files.json")),path);
  if(host==="codex") {
    checkCodexPackage(path);
    writeFileSync(join(path,"plugin/.mcp.json"),JSON.stringify(serverConfig(files),null,2)+"\n");
  } else {
    const result=execute("/usr/bin/tar",["-xOf",join(path,archive),"package/package.json"]);
    if(result.status!==0) throw Error(`无法读取 ${archive} 中的插件清单。`);
    checkDshManifest(JSON.parse(result.stdout),host);
  }
  writeFileSync(join(path,"files.json"),JSON.stringify({profile,files},null,2)+"\n");
  writeFileSync(join(path,".canvas-install"),marker);
}
function ownedTarget() {
  const existing=status(target);
  if(!existing) return false;
  if(!existing.isDirectory()||!status(join(target,".canvas-install"))?.isFile()||
    readFileSync(join(target,".canvas-install"),"utf8")!==marker) throw Error("目标目录已有其他内容，已保留原目录。");
  const receipt=status(join(target,"files.json"))&&readJson(regularFile(target,"files.json"));
  if(receipt&&receipt.profile!==profile) throw Error("安装目录属于其他宿主配置，请使用原来的 CODEX_HOME 或 DSH_HOME。");
  const allowed=[".canvas-install","files.json",...host==="codex"?[...codexFiles,...runtimeFiles,"plugin/.mcp.json"]:[archive]];
  for(const entry of readdirSync(target,{recursive:true,withFileTypes:true})) {
    const name=relative(target,join(entry.parentPath,entry.name)).split(sep).join("/");
    const font=host==="codex"&&fontPattern.test(name);
    const directory=entry.isDirectory()&&(allowed.some(file=>file.startsWith(`${name}/`))||
      host==="codex"&&/^plugin\/dist\/fonts(?:\/[\w-]+)?$/.test(name));
    if(directory||entry.isFile()&&(allowed.includes(name)||font||entry.name===".DS_Store")) continue;
    throw Error(`安装目录包含未管理的内容 ${name}，已保留原目录。`);
  }
  if(host==="codex"&&(!receipt||existsSync(join(target,"plugin/.codex-plugin/plugin.json"))&&
    existsSync(join(target,".agents/plugins/marketplace.json")))) codexManifest(target);
  return true;
}
function registration(owned) {
  if(host==="codex") {
    const entry=JSON.parse(run(["plugin","marketplace","list","--json"])).marketplaces.find(item=>item.name===market);
    if(!entry) return {};
    if(!owned||entry.marketplaceSource?.source!==target) throw Error("已注册其他同名市场，未覆盖。");
    const list=JSON.parse(run(["plugin","list","--marketplace",market,"--json"]));
    return {market:true,item:list.installed.find(item=>item.pluginId===plugin)};
  }
  const path=join(profile,"package.json");
  const config=existsSync(path)?readJson(path):{};
  const spec=config.dependencies?.[dshName];
  if(!spec&&!status(dshRoot)&&!config.devDependencies?.[dshName]&&!config.optionalDependencies?.[dshName]) return {};
  const origin=typeof spec==="string"&&spec.startsWith("file:")&&resolve(profile,spec.slice(5).replace(/^~(?=[\\/])/,()=>homedir()));
  const info=existsSync(join(dshRoot,"package.json"))&&readJson(join(dshRoot,"package.json"));
  if(!owned||origin!==join(target,archive)||info&&(info.name!==dshName||info.canvasHost!==host))
    throw Error("DSH 同名插件来源不同，已保留原插件。请检查 DSH_HOME。");
  return {item:{version:info?.version,enabled:config.dsh?.profile?.bundles?.includes(dshName)}};
}
function checkInstalled(current) {
  const files=verifyFiles(target,readJson(regularFile(target,"files.json")).files);
  const {item}=current??registration(true);
  if(!item?.enabled||item.version!==version) throw Error(`${host} 未启用画布 ${version}，请检查宿主配置。`);
  if(host!=="codex") return checkDshPackage(dshRoot,host);
  checkCodexPackage(target);
  const expected=serverConfig(files);
  if(!isDeepStrictEqual(readJson(regularFile(target,"plugin/.mcp.json")),expected))
    throw Error("canvas 启动命令或路径不符，请用原安装环境重新安装。");
  const server=expected.mcpServers.canvas;
  const input=["tools/list","resources/list","resources/templates/list"].map((method,id)=>
    JSON.stringify({jsonrpc:"2.0",id,method})+"\n").join("");
  const test=spawnSync(server.command,server.args,{env,input,encoding:"utf8",timeout:10000});
  if(test.status!==0) throw Error("无法启动画布插件，请检查安装目录。");
  const replies=test.stdout.trim().split("\n").map(line=>JSON.parse(line));
  const catalog=replies.find(reply=>reply.id===0)?.result?.tools;
  const names=catalog?.map(tool=>tool.name).sort();
  if(!isDeepStrictEqual(names,tools)) throw Error("canvas 工具名称自检失败，请检查插件版本。");
  const entry=catalog.find(tool=>tool.name==="canvas_open")._meta?.ui?.resourceUri;
  const resource=replies.find(reply=>reply.id===1)?.result?.resources?.find(item=>item.uri===entry);
  const templates=replies.find(reply=>reply.id===2)?.result?.resourceTemplates;
  if(!entry||resource?.mimeType!=="text/html;profile=mcp-app"||
      !["canvas://panel/{surfaceId}/{board}","canvas://selection/{surfaceId}/{board}/{selectionRef}"]
        .every(uri=>templates?.some(item=>item.uriTemplate===uri))) throw Error("画布面板入口或附件接口缺失。");
}
function register(prior,desired=version) {
  if(prior.item&&prior.item.version!==desired) unregister(false);
  if(host==="codex") {
    if(!prior.market) run(["plugin","marketplace","add",target,"--json"]);
    run(["plugin","add",plugin,"--json"]);
  } else run(["plugin","--profile",host,"add",join(target,archive)]);
}
function unregister(removeMarket=true) {
  const current=registration(true);
  if(host==="codex") {
    if(current.item) run(["plugin","remove",plugin]);
    if(current.market&&removeMarket) run(["plugin","marketplace","remove",market]);
  } else if(current.item) run(["plugin","--profile",host,"remove",dshName]);
}
function main() {
  if(!["codex","desktop","web"].includes(host)||!["--install","--check","--uninstall"].includes(mode)||process.argv.length>4)
    throw Error("用法 node install.mjs codex|web|desktop [--check|--uninstall]");
  const [major,minor]=process.versions.node.split(".").map(Number);
  if(major<22||major===22&&minor<12) throw Error("请使用 Node.js 22.12 或更新版本。");
  if(host!=="codex"&&!existsSync(join(source,"runtime/bin/node"))) throw Error("请使用 Mac 合集或对应的 DSH 独立插件包。");
  for(const candidate of candidates) {
    const result=execute(candidate,["--version"]);
    if(result.status!==0) continue;
    if(host!=="codex") checkDshRuntime(host,result.stdout);
    command=candidate;
    break;
  }
  if(!command) throw Error(host==="codex"?"未找到 Codex，请先安装支持插件的 Codex 客户端或 CLI。":
    desktop?"未找到 DeepSeek Harness 桌面版，请先安装到「应用程序」。":"未找到 DSH Web，请先安装 dsh 与 pnpm。");
  const directory=status(base);
  if(directory&&!directory.isDirectory()) throw Error("安装目录必须是普通目录，不能是符号链接。");
  const existing=ownedTarget();
  if(!existing&&mode!=="--install") throw Error("此目录没有由本安装器管理的插件。");
  if(host!=="codex") {
    if(desktop&&!existsSync(join(profile,"package.json"))) throw Error("请先启动一次 DeepSeek Harness 桌面版，再完全退出后安装。");
    if(host==="web"&&execute("pnpm",["--version"]).status!==0) throw Error("DSH Web 需要 pnpm，请先确保 pnpm 在 PATH 中。");
  }
  if(mode==="--check") {
    checkInstalled();
    console.log(`${host} 画布 ${version} 自检通过。`);
    return;
  }
  if(mode==="--uninstall") {
    unregister();
    const remaining=registration(true);
    if(remaining.market||remaining.item) throw Error("宿主仍在使用此插件源，已保留安装目录。");
    if(ownedTarget()) rmSync(target,{recursive:true});
    console.log("已卸载插件，保留全部画布工程。");
    return;
  }
  mkdirSync(base,{recursive:true,mode:0o700});
  const temp=mkdtempSync(join(base,`.${host}-`));
  const pending=join(temp,"new");
  const previous=join(temp,"previous");
  try {
    stage(pending);
    const prior=registration(existing);
    if(existing&&prior.item?.enabled&&prior.item.version===version&&existsSync(join(target,"files.json"))&&
      isDeepStrictEqual(readJson(join(target,"files.json")),readJson(join(pending,"files.json")))) {
      try {
        checkInstalled(prior);
        console.log(`${host} 画布 ${version} 已安装，自检通过。`);
        return;
      } catch(error) {
        console.warn(`将修复当前安装。${error.message}`);
      }
    }
    if(existing) renameSync(target,previous);
    try {
      renameSync(pending,target);
      register(prior);
      checkInstalled();
    } catch(error) {
      const switched=!status(pending);
      if(existing) {
        if(switched) renameSync(target,pending);
        renameSync(previous,target);
      }
      if(switched) {
        try {
          if(prior.item) {
            register(registration(true),prior.item.version);
            const restored=registration(true).item;
            if(!restored||restored.version!==prior.item.version||restored.enabled!==prior.item.enabled) throw Error("宿主状态与原版本不符。");
          } else unregister(!prior.market);
        } catch(recovery) {
          throw Error(`${error.message} ${existing?"已恢复原文件":"已保留安装目录"} ${target}，宿主恢复失败。${recovery.message}`);
        }
        if(!existing) renameSync(target,pending);
      }
      throw error;
    }
    if(existing) rmSync(previous,{recursive:true});
  } finally {
    if(!existsSync(previous)) rmSync(temp,{recursive:true,force:true});
  }
  console.log(`已安装 ${host} 画布 ${version}，自检通过。`);
  console.log(host==="codex"?"在 Codex 中打开「本地画布」面板，选中图形后点「加入对话」。只有显示此按钮的窗口支持直接添加草稿附件。":
    `${desktop?"重新打开桌面版":"运行 dsh web --host 127.0.0.1 --port 3080"}，在会话右侧栏选择「SVG 画布」。`);
}
if(process.argv[1]&&existsSync(process.argv[1])&&realpathSync(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {main()} catch(error) {
    console.error("未完成。",error instanceof SyntaxError?"无法识别宿主或安装包格式，请检查版本。":error.message);
    process.exitCode=1;
  }
}
