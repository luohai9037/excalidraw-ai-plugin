import assert from "node:assert/strict";
import {execFileSync,spawn,spawnSync} from "node:child_process";
import {createInterface} from "node:readline";
import {createHash} from "node:crypto";
import {existsSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,renameSync,rmSync,writeFileSync} from "node:fs";
import {createServer} from "node:net";
import {join,resolve} from "node:path";
import {once} from "node:events";
import {setTimeout as wait} from "node:timers/promises";
import {chromium} from "../outputs/Canvas/node_modules/playwright-core/index.mjs";
import {checkDshManifest} from "./install.mjs";

const root=mkdtempSync(resolve("work/tmp-安装 测试-"));
const canvas=resolve("outputs/Canvas");
const mac=process.platform==="darwin"&&process.arch==="arm64";
const packages=["Canvas-Codex"];
if(existsSync("release/Canvas-Mac-arm64.zip")) packages.push("Canvas-Mac-arm64");
const codexVersion="2.4.10";
const market="excalidraw-ai";
const plugin=`local-canvas@${market}`;
const tools=["canvas_open","canvas_read","canvas_apply","canvas_import","canvas_fit","canvas_export",
  "canvas_preview","canvas_locate","canvas_library","canvas_insert"].sort();
const readJson=path=>JSON.parse(readFileSync(path,"utf8"));
const digest=bytes=>createHash("sha256").update(bytes).digest("hex");
function sourceBuild() {
  const hash=createHash("sha256");
  const sources=readdirSync(join(canvas,"src")).filter(name=>/\.(?:css|js|jsx|mjs)$/.test(name)).sort();
  for(const path of ["build.mjs","package-lock.json","plugin/.codex-plugin/plugin.json","plugin/index.html",
    "plugin/bridge.mjs","plugin/attachments.mjs","plugin/skills/canvas/SKILL.md",...sources.map(name=>`src/${name}`)]) {
    hash.update(path).update("\0").update(readFileSync(join(canvas,path))).update("\0");
  }
  return hash.digest("hex").slice(0,24);
}
function verifyPackage(directory,bundle) {
  const catalog=readJson(join(directory,".agents/plugins/marketplace.json"));
  assert.equal(catalog.name,market);
  assert.equal(catalog.plugins[0].name,"local-canvas");
  assert.deepEqual(catalog.plugins[0].source,{source:"local",path:"./plugin"});
  const manifest=readJson(join(directory,"plugin/.codex-plugin/plugin.json"));
  assert.equal(manifest.name,"local-canvas");
  assert.equal(manifest.version,codexVersion);
  assert.equal(manifest.mcpServers,"./.mcp.json");
  assert.equal(manifest.interface.logo,"./assets/mark.svg");
  assert.equal(manifest.interface.composerIcon,"./assets/composer.svg");
  const receipt=readJson(join(directory,"files.json"));
  const files=receipt.files??receipt;
  const compare=(file,source)=>{
    const expected=digest(readFileSync(source));
    assert.equal(files[file],expected,`清单与开发目录不符 ${file}`);
    assert.equal(digest(readFileSync(join(directory,file))),expected,`文件与开发目录不符 ${file}`);
  };
  const fonts=readdirSync(join(canvas,"plugin/dist/fonts"),{recursive:true})
    .filter(name=>name.endsWith(".woff2")).map(name=>`plugin/dist/fonts/${name.replaceAll("\\","/")}`);
  assert(fonts.length>0);
  const expectedFiles=[".agents/plugins/marketplace.json","plugin/.codex-plugin/plugin.json","plugin/bridge.mjs","plugin/attachments.mjs",
    "plugin/index.html","plugin/skills/canvas/SKILL.md","plugin/assets/mark.svg","plugin/assets/composer.svg",
    "plugin/dist/build.json","plugin/dist/panel.js","plugin/dist/editor.js","plugin/dist/editor.css","plugin/dist/server.cjs",
    "plugin/dist/mark.svg","plugin/dist/THIRD-PARTY.txt",...fonts];
  const included=Object.keys(files).filter(path=>path.startsWith("plugin/")||path.startsWith(".agents/"));
  assert.deepEqual(included.sort(),expectedFiles.sort());
  for(const file of expectedFiles) compare(file,join(canvas,file));
  if(bundle!==undefined) {
    assert(!existsSync(join(directory,"plugin/.mcp.json")));
    compare("install.mjs","work/install.mjs");
    compare("README.md","README.md");
    compare("outputs/Canvas/README.md","outputs/Canvas/README.md");
    if(bundle) {
      compare("安装画布.command","work/安装画布.command");
      compare("outputs/DSH/README.md","outputs/DSH/README.md");
      compare("outputs/DSH/dsh-plugin-canvas/README.md","outputs/DSH/dsh-plugin-canvas/README.md");
    }
  }
  const identity=readJson(join(directory,"plugin/dist/build.json"));
  assert.equal(identity.version,codexVersion);
  assert.match(identity.build,/^[a-f0-9]{24}$/);
  assert.equal(identity.build,sourceBuild(),"构建标识与当前开发源码不符");
  for(const [key,path] of Object.entries(manifest.interface)) {
    if(!/(?:icon|logo)(?:Dark|Light)?$/i.test(key)) continue;
    assert.match(path,/^\.\/assets\/(mark|composer)\.svg$/);
    const icon=readFileSync(join(directory,"plugin",path));
    assert.match(icon.toString(),/<svg\b/);
    assert.equal(digest(icon),files[`plugin/${path.slice(2)}`]);
  }
  const mark=readFileSync(join(directory,"plugin/dist/mark.svg"));
  assert.equal(digest(mark),files["plugin/dist/mark.svg"]);
  assert.deepEqual(mark,readFileSync(join(directory,"plugin/assets/mark.svg")));
  const editor=readFileSync(join(directory,"plugin/dist/editor.js"),"utf8");
  assert(!/AIza[\w-]{35}/.test(editor),"安装包中存在上游云服务配置");
  return mark;
}
function verifyDsh(directory,mark) {
  for(const host of ["Web","Desktop"]) {
    const name=`Canvas-DSH-${host}.tgz`;
    const archive=resolve("release",name);
    const read=path=>execFileSync("tar",["-xOf",archive,`package/${path}`]);
    const manifest=JSON.parse(read("package.json"));
    checkDshManifest(manifest,host.toLowerCase());
    assert.equal(manifest.version,host==="Desktop"?"2.2.0":"2.1.0");
    assert.equal(manifest.engines.dsh,host==="Desktop"?"0.3.0-rc.5 || 0.4.0-rc.1":"0.3.0-rc.4");
    assert.deepEqual(read("dist/mark.svg"),mark);
    assert.match(read("index.html").toString(),/\/dist\/mark\.svg/);
    if(directory) {
      const hash=digest(readFileSync(archive));
      assert.equal(digest(readFileSync(join(directory,name))),hash);
      assert.equal(readJson(join(directory,"files.json"))[name],hash);
    }
  }
}
async function verifyEditor(call,info,env) {
  const browser=await chromium.launch({channel:"chrome",headless:true,env});
  const errors=[];
  const open=async metadata=>{
    assert.equal(metadata.path,info.path);
    const url=new URL(metadata.url);
    assert.equal(url.origin,new URL(info.url).origin);
    assert(metadata.surfaceId);
    assert.equal(url.searchParams.get("surface"),metadata.surfaceId);
    const page=await browser.newPage({viewport:{width:1080,height:760},locale:"zh-CN"});
    page.on("pageerror",error=>errors.push(error.message));
    await page.goto(metadata.url);
    await page.waitForSelector("main canvas",{timeout:10000});
    return page;
  };
  const readSaved=async (surfaceId,write)=>{
    if(write) {
      assert(!write.preview,"出现了待确认预览");
      assert.equal(write.saved,true);
    }
    let state;
    for(let attempt=0;attempt<12;attempt++) {
      if(attempt) await wait(100);
      state=call("canvas_read",{surfaceId});
      if(state.saved&&state.view.visible&&state.view.contentInView) break;
    }
    assert.equal(state.surfaceId,surfaceId);
    assert.equal(state.board,info.board);
    assert(!state.preview);
    assert.equal(state.saved,true);
    assert.equal(state.view.visible,true);
    assert.equal(state.view.contentInView,true);
    if(write) {
      assert.equal(state.revision,write.revision);
      assert.deepEqual(state.elements,write.elements);
    }
    return state;
  };
  try {
    const page=await open(info);
    const {surfaceId}=info;
    const blank=call("canvas_read",{surfaceId});
    assert.deepEqual(blank.elements,[]);
    assert.equal(blank.saved,false);
    const svg='<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="980"><rect width="1600" height="980" fill="#eef1ed"/><text x="120" y="160" font-size="56" font-family="Arial">海上来信</text></svg>';
    const imported=await readSaved(surfaceId,call("canvas_import",{surfaceId,revision:blank.revision,svg}));
    assert.notEqual(imported.revision,blank.revision);
    assert.equal(imported.elements.length,2);
    const title=imported.elements.find(item=>item.type==="text");
    assert(title&&!title.locked);
    assert.equal(title.text,"海上来信");
    const text="海风来信";
    const edited=await readSaved(surfaceId,call("canvas_apply",{surfaceId,revision:imported.revision,
      ops:[{op:"update",id:title.id,text}]}));
    assert.notEqual(edited.revision,imported.revision);
    assert.equal(edited.elements.find(item=>item.id===title.id)?.text,text);
    assert.equal(readJson(info.path).elements.find(item=>item.id===title.id&&!item.isDeleted)?.text,text);
    await page.close();
    const reopened=call("canvas_open");
    await open(reopened);
    const restored=await readSaved(reopened.surfaceId);
    assert.deepEqual(restored.elements,edited.elements);
    assert.deepEqual(errors,[]);
  } finally {
    await browser.close();
  }
}
async function verifyPanelTransport(command,args,env,target,endpoint) {
  const processHandle=spawn(command,args,{env,stdio:["pipe","pipe","inherit"]});
  const lines=createInterface({input:processHandle.stdout})[Symbol.asyncIterator]();
  const timer=setTimeout(()=>processHandle.kill(),20000);
  let id=0;
  async function send(method,params) {
    processHandle.stdin.write(JSON.stringify({jsonrpc:"2.0",id:++id,method,params})+"\n");
    const response=JSON.parse((await lines.next()).value);
    assert.equal(response.id,id);
    assert(!response.error,response.error?.message);
    return response.result;
  }
  try {
    const hello=await send("initialize",{protocolVersion:"2025-11-25"});
    assert.equal(hello.serverInfo.version,codexVersion);
    processHandle.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    const {tools}=await send("tools/list");
    const uri=tools.find(tool=>tool.name==="canvas_open")._meta.ui.resourceUri;
    const {resources}=await send("resources/list");
    assert.equal(resources[0].uri,uri);
    const [opening,resource]=[await send("tools/call",{name:"canvas_open",arguments:{board:"测试"}}),
      (await send("resources/read",{uri})).contents[0]];
    assert.equal(opening._meta.ui.resourceUri,uri);
    assert.equal(resource.uri,uri);
    assert.equal(resource.mimeType,"text/html;profile=mcp-app");
    assert(resource.text.includes(readFileSync(join(target,"plugin/dist/panel.js"),"utf8")));
    for(const file of ["editor.js","editor.css"]) {
      const bytes=readFileSync(join(target,"plugin/dist",file));
      const hash=createHash("sha384").update(bytes).digest("base64");
      assert(resource.text.includes(`integrity="sha384-${hash}"`));
      assert(resource.text.includes(`${endpoint}/dist/${file}`));
    }
    const {board,panelSurfaceId}=opening.structuredContent;
    const address=`canvas://panel/${panelSurfaceId}/${encodeURIComponent(board)}`;
    const access=JSON.parse((await send("resources/read",{uri:address})).contents[0].text);
    assert.equal(access.origin,endpoint);
    assert.equal(access.bridgeVersion,codexVersion);
    assert.equal(access.build,readJson(join(target,"plugin/dist/build.json")).build);
    assert(/^[a-f0-9-]{36}$/.test(access.ticket));
  } finally {
    clearTimeout(timer);
    processHandle.stdin.end();
    if(processHandle.exitCode===null&&processHandle.signalCode===null) await once(processHandle,"exit");
  }
}
async function verify(name) {
  const home=join(root,`${name} 用户`);
  const target=join(home,".local-canvas/codex");
  const folder=join(home,".local-canvas/drawings");
  const saved=join(folder,"我的作品.excalidraw");
  const temp=join(root,name);
  const bundle=name==="Canvas-Mac-arm64";
  const archive=resolve("release",`${name}.zip`);
  if(mac) execFileSync("ditto",["-x","-k",archive,root]);
  else execFileSync("unzip",["-q",archive,"-d",root]);
  const mark=verifyPackage(temp,bundle);
  verifyDsh(bundle?temp:null,mark);
  if(bundle&&!mac) {
    console.log(`${name} ${codexVersion} package contents PASS, installation requires Apple silicon macOS`);
    return;
  }
  const socket=createServer().listen(0,"127.0.0.1");
  await once(socket,"listening");
  const port=socket.address().port;
  socket.unref();
  const env={HOME:home,CODEX_HOME:join(home,".codex"),PATH:process.env.PATH,CANVAS_PORT:String(port),LANG:"en_US.UTF-8"};
  mkdirSync(env.CODEX_HOME,{recursive:true});
  mkdirSync(folder,{recursive:true});
  writeFileSync(saved,"preserve");
  const executable=bundle?join(temp,"安装画布.command"):process.execPath;
  const parameters=[...bundle?[]:[join(temp,"install.mjs")],"codex"];
  const install=(...args)=>execFileSync(executable,[...parameters,...args],{env,stdio:"inherit"});
  const reject=(reason,...args)=>{
    const result=spawnSync(executable,[...parameters,...args],{env,encoding:"utf8"});
    assert.equal(result.status,1,result.stderr);
    assert.match(result.stderr,reason);
  };
  const codex=(...args)=>execFileSync("codex",args,{env,stdio:"pipe"});
  const installed=()=>JSON.parse(codex("plugin","list","--marketplace",market,"--json")).installed.find(item=>item.pluginId===plugin);
  try {
    install();
    if(!bundle) {
      codex("plugin","remove",plugin);
      const path=join(target,"plugin/.codex-plugin/plugin.json");
      const legacy=readJson(path);
      legacy.version="1.4.0";
      delete legacy.interface.logo;
      delete legacy.interface.composerIcon;
      writeFileSync(path,JSON.stringify(legacy));
      rmSync(join(target,"files.json"));
      rmSync(join(target,"plugin/assets"),{recursive:true});
      rmSync(join(target,"plugin/dist/mark.svg"));
      rmSync(join(target,"plugin/dist/build.json"));
      codex("plugin","add",plugin,"--json");
      assert.equal(installed()?.version,legacy.version);
      install();
    }
    install();
    install("--check");
  } finally {
    socket.close();
    await once(socket,"close");
  }
  assert.equal(installed()?.version,codexVersion);
  assert.deepEqual(verifyPackage(target),mark);
  assert.equal(readFileSync(saved,"utf8"),"preserve");
  const server=JSON.parse(codex("mcp","list","--json")).find(item=>item.name==="canvas");
  assert(server?.enabled);
  const {command,args}=server.transport;
  assert.equal(command,bundle?join(home,".local-canvas/codex/runtime/bin/node"):process.execPath);
  assert.deepEqual(args,[join(home,".local-canvas/codex/plugin/bridge.mjs")]);
  const config=join(target,"plugin/.mcp.json");
  assert.deepEqual(readJson(config),{mcpServers:{canvas:{command,args}}});
  const relocated=join(root,`已移动 ${name}`);
  renameSync(temp,relocated);
  const rpc=(method,params)=>JSON.parse(execFileSync(command,args,{env,timeout:45000,
    input:JSON.stringify({jsonrpc:"2.0",id:1,method,params})+"\n"})).result;
  const call=(name,options={})=>{
    const result=rpc("tools/call",{name,arguments:{board:"测试",...options}});
    assert(!result.isError,`${name} ${result.content[0].text}`);
    return JSON.parse(result.content[0].text);
  };
  const endpoint=`http://127.0.0.1:${port}`;
  try {
    const listed=rpc("tools/list").tools;
    assert.deepEqual(listed.map(tool=>tool.name).sort(),tools);
    const openTool=listed.find(item=>item.name==="canvas_open");
    assert.deepEqual(openTool._meta["openai/ui"].entrypoints,[{type:"thread"},{type:"file",extensions:[".localcanvas"]}]);
    assert.equal(openTool._meta["openai/ui"].preferredModelDisplayMode,"fullscreen");
    assert.equal(openTool.inputSchema.required.length,0);
    assert.equal(openTool.icons[0].src,`data:image/svg+xml;base64,${readFileSync(join(target,"plugin/assets/composer.svg")).toString("base64")}`);
    for(const {name,inputSchema} of listed) {
      const supportsRef=["canvas_read","canvas_apply","canvas_preview"].includes(name);
      assert.equal(Object.hasOwn(inputSchema.properties,"selectionRef"),supportsRef,`${name} 的 selectionRef 声明不符`);
      assert(!inputSchema.required?.includes("selectionRef"),`${name} 不应要求 selectionRef`);
      if(!supportsRef) continue;
      const {type,pattern}=inputSchema.properties.selectionRef;
      assert.equal(type,"string",`${name} 的 selectionRef 应为字符串`);
      const reference=new RegExp(pattern);
      for(const size of [0,11,12,13,23,24,25,36])
        assert.equal(reference.test("a".repeat(size)),size===12||size===24,`${name} 的选区引用长度不符`);
      assert(!reference.test("Z".repeat(12))&&!reference.test("f".repeat(12)+"G".repeat(12)));
    }
    const info=call("canvas_open");
    assert.equal(info.path,join(folder,"测试.excalidraw"));
    assert.equal(new URL(info.url).origin,endpoint);
    const page=await fetch(info.url);
    assert.equal(page.status,200);
    assert.match(await page.text(),/\/dist\/mark\.svg/);
    const health=await (await fetch(`${endpoint}/health`)).json();
    assert.equal(health.host,"codex");
    assert.equal(health.folder,folder);
    assert.equal(health.version,codexVersion);
    assert.equal(health.build,readJson(join(target,"plugin/dist/build.json")).build);
    await verifyPanelTransport(command,args,env,target,endpoint);
    const icon=await fetch(`${endpoint}/dist/mark.svg`);
    assert.equal(icon.status,200);
    assert.match(icon.headers.get("content-type"),/^image\/svg\+xml/);
    assert.deepEqual(Buffer.from(await icon.arrayBuffer()),mark);
    assert((await fetch(`${endpoint}/dist/editor.js`)).ok);
    await verifyEditor(call,info,env);
  } finally {
    const health=await fetch(`${endpoint}/health`).then(response=>response.json(),()=>null);
    if(health?.folder===folder&&health.host==="codex") {
      const pid=Number(execFileSync("lsof",["-nP","-t",`-iTCP:${port}`,"-sTCP:LISTEN"],{encoding:"utf8"}).trim());
      assert(Number.isInteger(pid)&&pid>1);
      assert(execFileSync("ps",["-p",String(pid),"-o","command="],{encoding:"utf8"}).includes(join(home,".local-canvas/codex/plugin/dist/server.cjs")));
      process.kill(pid,"SIGTERM");
      await wait(250);
    }
    renameSync(relocated,temp);
  }
  const foreign=join(target,"保留.excalidraw");
  writeFileSync(foreign,"preserve");
  reject(/未管理/,"--uninstall");
  assert.equal(readFileSync(foreign,"utf8"),"preserve");
  rmSync(foreign);
  const launch=readFileSync(config);
  const changed=JSON.parse(launch);
  changed.mcpServers.canvas.args.push("open");
  writeFileSync(config,JSON.stringify(changed));
  reject(/启动命令或路径不符/,"--check");
  writeFileSync(config,launch);
  const composer=join(target,"plugin/assets/composer.svg");
  rmSync(composer);
  reject(/composer\.svg/,"--check");
  install();
  assert.deepEqual(verifyPackage(target),mark);
  const bridge=join(temp,"plugin/bridge.mjs");
  const hashes=join(temp,"files.json");
  const original=readFileSync(bridge);
  const files=readJson(hashes);
  writeFileSync(bridge,"damaged");
  reject(/校验失败/);
  const wrong=tools.map(name=>({name:name==="canvas_preview"?"canvas_wrong":name}));
  const response=JSON.stringify({jsonrpc:"2.0",id:1,result:{tools:wrong}});
  writeFileSync(bridge,`console.log(${JSON.stringify(response)})\n`);
  files["plugin/bridge.mjs"]=digest(readFileSync(bridge));
  writeFileSync(hashes,JSON.stringify(files));
  reject(/工具名称自检失败/);
  assert.deepEqual(readFileSync(join(target,"plugin/bridge.mjs")),original);
  writeFileSync(bridge,original);
  files["plugin/bridge.mjs"]=digest(original);
  writeFileSync(hashes,JSON.stringify(files));
  install("--check");
  install("--uninstall");
  assert.equal(readFileSync(saved,"utf8"),"preserve");
  assert(!existsSync(join(home,".local-canvas/codex")));
  const registry=JSON.parse(codex("plugin","marketplace","list","--json"));
  assert(!registry.marketplaces.some(item=>item.name===market));
  console.log(`${name} ${codexVersion} source, build, icons, installation, repeat, relocation, MCP SVG import, edit, reopen, integrity, rollback and safe removal PASS`);
  if(bundle&&process.argv.includes("--dsh")) {
    for(const script of ["verify-dsh.mjs","verify-desktop.mjs"]) {
      execFileSync(join(temp,"runtime/bin/node"),[resolve("work",script)],{env:{...process.env,CANVAS_TEST_INSTALLER:join(temp,"install.mjs")},stdio:"inherit"});
    }
  }
}
try {
  for(const name of packages) await verify(name);
} finally {
  rmSync(root,{recursive:true,force:true,maxRetries:3});
}
