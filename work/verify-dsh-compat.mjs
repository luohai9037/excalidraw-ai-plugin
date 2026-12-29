import assert from "node:assert/strict";
import {execFileSync,spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {createRequire} from "node:module";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {runInNewContext} from "node:vm";
import {transformSync} from "../outputs/Canvas/node_modules/esbuild/lib/main.js";
import {chromium} from "../outputs/Canvas/node_modules/playwright-core/index.mjs";
import {checkDshManifest,checkDshPackage,checkDshRuntime} from "./install.mjs";
import {verifyDshEditing} from "./verify-editing.mjs";

const name="dsh-plugin-canvas";
const service="http://127.0.0.1:47733";
const origin="dsh-app://app";
const versions=["0.3.0-rc.5","0.4.0-rc.1"];
const json=file=>JSON.parse(readFileSync(file,"utf8"));
const script=fileURLToPath(import.meta.url);
const testProfile=root=>join(root,"data/profiles/desktop");

function verifyInstaller(root,archive,profile) {
  const bundle=join(root,"bundle"),target=join(root,".local-canvas/desktop");
  const file="Canvas-DSH-Desktop.tgz",cli=join(root,"test-dsh");
  mkdirSync(join(bundle,"runtime/bin"),{recursive:true});
  mkdirSync(target,{recursive:true});
  writeFileSync(join(bundle,"runtime/bin/node"),"fixture");
  copyFileSync(new URL("./install.mjs",import.meta.url),join(bundle,"install.mjs"));
  writeFileSync(cli,`#!/bin/sh
if [ "$#" = 1 ] && [ "$1" = --version ]; then echo "$TEST_VERSION"; exit 0; fi
touch "$HOME/unexpected-command"
exit 1
`,{mode:0o755});
  const run=version=>spawnSync(process.execPath,[join(bundle,"install.mjs"),"desktop"],{
    cwd:root,encoding:"utf8",timeout:15000,
    env:{HOME:root,DSH_HOME:join(root,"data"),CANVAS_DESKTOP:cli,TEST_VERSION:version,PATH:"/usr/bin:/bin"}
  });
  const hash=path=>createHash("sha256").update(readFileSync(path)).digest("hex");
  const files={[file]:hash(archive)};
  copyFileSync(archive,join(bundle,file));
  copyFileSync(archive,join(target,file));
  writeFileSync(join(bundle,"files.json"),JSON.stringify(files));
  writeFileSync(join(target,"files.json"),JSON.stringify({profile,files}));
  writeFileSync(join(target,".canvas-install"),"excalidraw-ai/desktop\n");
  const config=join(profile,"package.json");
  const original=readFileSync(config);
  const fixture=json(config);
  fixture.dependencies[name]=`file:${join(target,file)}`;
  writeFileSync(config,JSON.stringify(fixture));
  try {
    for(const version of versions) {
      const result=run(version);
      assert.equal(result.status,0,result.stderr);
      assert.match(result.stdout,/已安装，自检通过/);
    }
    const reject=(version,reason)=>{
      const result=run(version);
      assert.equal(result.status,1,result.stderr);
      assert.match(result.stderr,reason);
    };
    reject("0.4.0-rc.2",/未纳入验证/);
    writeFileSync(join(bundle,file),"wrong archive");
    reject(versions[1],/校验失败/);
    const wrong=join(root,"package");
    mkdirSync(wrong);
    writeFileSync(join(wrong,"package.json"),JSON.stringify({name,version:"2.1.0",canvasHost:"web"}));
    execFileSync("tar",["-czf",join(bundle,file),"-C",root,"package/package.json"]);
    writeFileSync(join(bundle,"files.json"),JSON.stringify({[file]:hash(join(bundle,file))}));
    reject(versions[1],/需要 desktop/);
    assert(!existsSync(join(root,"unexpected-command")));
    assert.equal(hash(join(target,file)),files[file]);
    console.log("Installer preflight on simulated profiles and CLI, no registration commands PASS");
  } finally {
    writeFileSync(config,original);
  }
}

function verifyTargets(manifest,boot) {
  assert.equal(manifest.version,"2.2.0");
  assert.equal(manifest.engines.dsh,versions.join(" || "));
  for(const version of [...versions,"0.4.0-rc.1+local"]) {
    checkDshRuntime("desktop",version);
    assert.equal(boot.evaluatePluginCompatibility(manifest,{},version),undefined);
    assert.equal(boot.evaluatePluginCompatibility({name,version:manifest.version,peerDependencies:manifest.peerDependencies},{},version),undefined);
  }
  for(const version of ["0.3.0-rc.4","0.3.0-rc.6","0.4.0-rc.10","0.4.0","0.5.0-rc.1"]) {
    assert.throws(()=>checkDshRuntime("desktop",version));
    assert(boot.evaluatePluginCompatibility(manifest,{},version)?.requirements["engines.dsh"]);
  }
  checkDshRuntime("web","0.3.0-rc.4");
  const legacy={...manifest,version:"2.1.0",engines:{dsh:"0.3.0-rc.5"}};
  assert.equal(boot.evaluatePluginCompatibility(legacy,{},"0.3.0-rc.5"),undefined);
  assert(boot.evaluatePluginCompatibility(legacy,{},"0.4.0-rc.1"));
  for(const version of versions) assert.throws(()=>checkDshRuntime("web",version));
  assert.throws(()=>checkDshManifest(manifest,"web"));
  const missingSlots={...manifest.dsh,client:{...manifest.dsh.client,inject:[]}};
  for(const change of [{engines:{dsh:"*"}},{peerDependencies:{}},{dsh:{}},{dsh:missingSlots},{canvasSupport:[]},{canvasHost:"web"},{version:"2.1.0"}])
    assert.throws(()=>checkDshManifest({...manifest,...change},"desktop"));
  console.log("Desktop version matrix, Web isolation and invalid package rejection PASS");
}

function loadClientSource(file,require) {
  const compiled=transformSync(readFileSync(file,"utf8"),{loader:"ts",format:"cjs"});
  const exported={};
  runInNewContext(compiled.code,{module:exported,require});
  return exported.exports;
}

function verifyClient(directory,modules,ctx) {
  const registryFile=join(modules,"dsh-client-ui-sidebar-right/src/client/tab-registry.ts");
  const {SidebarRightTabRegistry}=loadClientSource(registryFile,specifier=>specifier==="@deepseek-ai/dsh-client-store"?
    {notifySubscribers:listeners=>{for(const listener of listeners) listener()}}:createRequire(registryFile)(specifier));
  const {SessionInputShell}=loadClientSource(join(modules,"dsh-client-ui-conversation/src/client/input/facade.ts"),()=>({}));
  const tabs=new SidebarRightTabRegistry(ctx);
  const slots=new Map(),opened=[],cleanup=[];
  let client,stream,focused=0,active="session-a";
  const state={draft:"",phase:"plain"};
  const composer=Object.assign(Object.create(SessionInputShell.prototype),{
    deps:{},state:{getSnapshot:()=>state},core:{state},attachmentIds:[],
    setDraft:text=>{state.draft=text},focus:()=>focused++
  });
  const input={
    for:()=>composer,
    requestDraftInitialization:(target,options)=>{
      assert.equal(target,binding);
      assert.equal(options.whenDraftExists,"keep");
      return composer.requestDraftInitialization(options);
    }
  };
  let binding={sessionId:active,ctx:{get:key=>key==="conversation"?{input}:undefined}};
  const host={
    effect:callback=>cleanup.push(callback()),
    sidebarRightTabs:tabs,
    sidebarRight:{mounted:{getSnapshot:()=>active},openTab:(kind,{params})=>opened.push([kind,params.board])},
    sessions:{binding:session=>binding?.sessionId===session?binding:undefined},
    slots:{inject:(_slot,callback)=>callback(),register:(entry,component)=>{
      assert.equal(entry.key,name);
      assert.equal(typeof component,"function");
      slots.set(entry.name,entry);
      return ()=>slots.delete(entry.name);
    }}
  };
  runInNewContext(readFileSync(join(directory,"client.js"),"utf8"),{
    location:{protocol:"dsh-app:"},EventTarget,Event,
    window:{__ModuleLoader__:{load:definition=>{client=definition.factory(()=>({}))}}},
    EventSource:class {
      constructor(url) {assert.equal(url,`${service}/panel`);stream=this}
      close() {stream=null}
    }
  });
  assert.throws(()=>client.apply({...host,sidebarRightTabs:{}}),/右栏/);
  client.apply(host);
  assert.equal(tabs.get("svg-canvas").keepMounted,true);
  assert.equal(tabs.guide().find(item=>item.kind==="svg-canvas").title(),"SVG 画布");
  assert(slots.has("sidebar.right.pane.tab.title"));
  const entry=slots.get("sidebar.right.pane.tab");
  const bridge=entry.inject(active);
  const open=(session,board)=>stream.onmessage({data:JSON.stringify({session,board})});
  open(active,"画布");
  open("session-b","错会话");
  open(active,"../invalid");
  assert.deepEqual(opened,[["svg-canvas","画布"]]);
  assert.equal(bridge.requestDraft("1","第一组"),true);
  assert.equal(bridge.requestDraft("2","保留草稿"),false);
  assert.equal(state.draft,"第一组");
  state.draft="";
  composer.attachmentIds.push("attachment");
  assert.equal(bridge.requestDraft("only-file","已有附件"),false);
  composer.attachmentIds.length=0;
  assert.equal(bridge.requestDraft("1","重复"),false);
  state.phase="submitting";
  assert.equal(bridge.requestDraft("3","输入锁定"),false);
  state.phase="plain";
  active="session-b";
  assert.equal(bridge.requestDraft("4","切换会话"),false);
  active="session-a";
  binding={...binding};
  assert.equal(bridge.requestDraft("5","失效绑定"),false);
  const restored=binding;
  binding=undefined;
  const delayed=entry.inject(active);
  assert(delayed.isCurrent());
  assert.equal(delayed.requestDraft("wait","等待绑定"),false);
  binding=restored;
  assert.equal(delayed.requestDraft("ready","绑定恢复"),true);
  assert.equal(state.draft,"绑定恢复");
  state.draft="";
  delete input.requestDraftInitialization;
  const limited=entry.inject(active);
  assert(limited.isCurrent());
  assert.equal(limited.requestDraft("6","缺少接口"),false);
  delete host.sessions.binding;
  assert.equal(entry.inject(active).requestDraft("7","缺少绑定"),false);
  assert.equal(state.draft,"");
  assert.equal(focused,2);
  for(const dispose of cleanup.reverse()) dispose?.();
  assert.equal(tabs.get("svg-canvas"),undefined);
  assert.equal(stream,null);
  assert.equal(slots.size,0);
  console.log("Host sidebar registry and draft policy with simulated sessions, slots and editor PASS");
}

async function verifyNavigation(browser,directory) {
  const page=await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.route("**/*",route=>route.fulfill({contentType:"text/html",body:"<main></main>"}));
  await page.goto("http://127.0.0.1/");
  for(const dependency of ["react","react-dom"]) {
    const path=fileURLToPath(new URL(`../outputs/Canvas/node_modules/${dependency}/umd/${dependency}.production.min.js`,import.meta.url));
    await page.addScriptTag({path});
  }
  await page.evaluate(()=>{
    const slots=new Map();
    const active="session-a";
    const root=ReactDOM.createRoot(document.querySelector("main"));
    const host={
      effect:callback=>callback(),
      sidebarRightTabs:{register:()=>{}},
      sidebarRight:{mounted:{getSnapshot:()=>active}},
      sessions:{},
      slots:{inject:(_name,callback)=>callback(),register:(entry,component)=>slots.set(entry.name,{entry,component})}
    };
    window.__ModuleLoader__={load:definition=>definition.factory(()=>React).apply(host)};
    window.renderTab=withModes=>{
      const {entry,component}=slots.get("sidebar.right.pane.tab");
      const title=slots.get("sidebar.right.pane.tab.title").component;
      const bridge=entry.inject(active);
      const controller=new AbortController();
      const render=(visible,revision,board)=>{
        const navigation={address:"svg-canvas",revision,params:{board}};
        if(withModes) navigation.openMode=visible?"foreground":"background-lazy";
        const tab={id:"test",title:"SVG 画布",visible,navigation,signal:controller.signal};
        const props={sessionId:active,useTabInfo:()=>({tab}),...bridge};
        ReactDOM.flushSync(()=>root.render(React.createElement(React.Fragment,null,
          React.createElement(title,props),React.createElement(component,props))));
        const iframe=document.querySelector("iframe");
        if(!iframe) return null;
        const url=new URL(iframe.src);
        return [url.origin,url.searchParams.get("board"),document.querySelector("main").textContent];
      };
      const frames=[render(false,1,"初图"),render(true,1,"初图"),render(false,2,"新图"),render(true,2,"新图")];
      controller.abort();
      frames.push(render(true,3,"失效"));
      ReactDOM.flushSync(()=>root.render(null));
      return frames;
    };
  });
  const source=readFileSync(join(directory,"client.js"),"utf8");
  await page.addScriptTag({content:`(function(location){${source}\n})({protocol:"dsh-app:"})`});
  for(const withModes of [false,true]) {
    const frames=await page.evaluate(mode=>window.renderTab(mode),withModes);
    const shown=board=>[service,board,`SVG 画布 · ${board}`];
    assert.deepEqual(frames,[null,shown("初图"),shown("初图"),shown("新图"),shown("新图")]);
  }
  await page.close();
  console.log("React tab and title with simulated legacy and openMode navigation, hide, restore and abort PASS");
}

async function verifyEditor(tools,manifest,directory) {
  const board="画布";
  const call=async(action,args={})=>JSON.parse(await tools.get(`canvas_${action}`).execute(
    {board,...args},{agent:{session:{id:"session-a"}}}));
  const health=await (await fetch(`${service}/health`)).json();
  assert.equal(health.host,"dsh");
  assert.equal(health.version,manifest.version);
  assert.equal(health.folder,join(process.env.DSH_HOME,"canvas/drawings"));
  assert.equal((await fetch(`${service}/command`,{method:"POST"})).status,405);
  assert.equal((await fetch(`${service}/panel`,{headers:{Origin:"http://localhost"}})).status,403);
  const response=await fetch(`${service}/panel`,{headers:{Origin:origin},signal:AbortSignal.timeout(5000)});
  assert.equal(response.headers.get("access-control-allow-origin"),origin);
  const reader=response.body.getReader();
  const opened=await call("open");
  let received="";
  while(!received.includes("data: ")||!received.endsWith("\n\n")) {
    const chunk=await reader.read();
    assert(!chunk.done);
    received+=new TextDecoder().decode(chunk.value);
  }
  assert.deepEqual(JSON.parse(received.split("data: ")[1]),{session:"session-a",board});
  await reader.cancel();
  const browser=await chromium.launch({channel:"chrome",headless:true});
  try {
    await verifyNavigation(browser,directory);
    const page=await browser.newPage({viewport:{width:520,height:790},locale:"zh-CN"});
    const errors=[];
    page.on("pageerror",error=>errors.push(error.message));
    page.setDefaultTimeout(8500);
    const loaded=await page.goto(opened.url);
    assert(loaded.headers()["content-security-policy"].includes(`frame-ancestors ${origin};`));
    const area=page.locator("main canvas").last();
    await area.waitFor();
    await page.getByRole("button",{name:"管理画布"}).click();
    await page.locator(".dsh-support summary").click();
    const support=await page.locator(".dsh-support").innerText();
    for(const text of [...versions,manifest.version,"10 个工具","未在旧宿主运行","未实测","其他桌面版本未验证","Web"])
      assert(support.includes(text));
    assert(await page.locator(".boards-menu").evaluate(menu=>menu.scrollWidth<=menu.clientWidth));
    await page.keyboard.press("Escape");
    await page.evaluate(()=>document.fonts.ready);
    const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 100"><text x="20" y="55" font-size="42" font-family="Kaiti SC">桌面测字</text></svg>';
    assert(await area.evaluate((canvas,text)=>{
      const clipboardData=new DataTransfer();
      clipboardData.setData("text/plain",text);
      return !canvas.dispatchEvent(new ClipboardEvent("paste",{bubbles:true,cancelable:true,clipboardData}));
    },svg));
    await page.locator('.state[data-status="已保存"]').waitFor();
    await call("fit");
    await area.dblclick();
    const editor=page.locator("textarea[data-type=wysiwyg]");
    assert.equal(await editor.inputValue(),"桌面测字");
    await editor.fill("桌面楷体");
    await editor.press("Escape");
    await page.locator('.state[data-status="已保存"]').waitFor();
    const manual=await call("read");
    assert.equal(manual.elements[0].text,"桌面楷体");
    assert.equal(json(opened.path).elements[0].customData.localFont,"Kaiti SC");
    await verifyDshEditing({host:"DSH standalone",page,frame:page,service,scenePath:opened.path});
    const id=manual.elements[0].id;
    assert.deepEqual((await call("locate",{ids:[id]})).selected,[id]);
    const current=await call("read",{selectedOnly:true});
    const change={revision:current.revision,selectedOnly:true,ops:[{op:"update",id,text:"工具更新"}]};
    assert((await call("preview",change)).preview.pending);
    await page.getByRole("button",{name:"放弃",exact:true}).click();
    await page.locator(".preview-image").waitFor({state:"hidden"});
    assert.equal((await call("read")).elements[0].text,"桌面楷体");
    const accept=async pending=>{
      assert(pending.preview.pending);
      await page.getByRole("button",{name:"接受修改",exact:true}).click();
      await page.locator(".preview-image").waitFor({state:"hidden"});
      await page.locator('.state[data-status="已保存"]').waitFor();
      return call("read");
    };
    const updated=await accept(await call("apply",change));
    assert.equal(updated.elements[0].text,"工具更新");
    await assert.rejects(call("apply",change),/已变化/);
    const imported=await accept(await call("import",{revision:updated.revision,svg}));
    assert.equal(imported.total,2);
    assert((await call("library")).components.some(item=>item.key==="server"));
    const inserted=await accept(await call("insert",{revision:imported.revision,key:"server"}));
    assert(inserted.total>2);
    assert(readFileSync((await call("export")).svg,"utf8").includes("payload-start"));
    await page.reload();
    await area.waitFor();
    const restored=await call("read");
    assert.equal(restored.total,inserted.total);
    assert.equal(restored.elements.find(item=>item.id===id).text,"工具更新");
    assert.deepEqual(errors,[]);
    console.log("All ten tools, SVG text, preview, selection, stale writes, export, reopen and support menu PASS");
  } finally {
    await browser.close();
  }
}

async function runHost(root) {
  const profile=testProfile(root);
  const directory=join(profile,"node_modules",name);
  const manifest=json(join(directory,"package.json"));
  checkDshPackage(directory,"desktop");
  const anchor=join(process.resourcesPath,"app.asar/dsh/package.json");
  const locate=createRequire(anchor);
  const modules=join(process.resourcesPath,"app.asar/dsh/node_modules/@deepseek-ai");
  const load=specifier=>import(pathToFileURL(locate.resolve(`@deepseek-ai/${specifier}`)));
  const boot=await load("dsh-app-boot");
  const version=boot.getDshRuntimeVersion();
  checkDshRuntime("desktop",version);
  console.log(`DSH ${version}, Node ${process.versions.node}`);
  const {PluginManager}=await load("dsh-plugin-manager");
  const inspect=spec=>PluginManager.prototype.inspect.call({
    profile:{dir:profile,installAnchor:anchor},
    registries:async()=>({registry:null,resolved:null,fallbackRegistries:[]})
  },spec);
  const archive=json(join(profile,"package.json")).dependencies[name].slice(5);
  const accepted=await inspect(archive);
  assert.equal(accepted.status,"accepted");
  assert.equal(accepted.kind,"tarball");
  assert.notEqual((await inspect(join(root,"missing.tgz"))).status,"accepted");
  console.log("Host PluginManager local archive inspection with offline registry settings PASS");
  verifyTargets(manifest,boot);
  const loaded=boot.loadProfileDirectory("dsh",profile,anchor);
  assert.deepEqual(loaded.skippedBundles,[]);
  assert.equal(loaded.layers[0].packageName,name);
  assert.equal(loaded.layers[0].patches[0].insert[0].name,name);
  const resolution=await boot.createRuntimeResolution({installAnchor:anchor,profile:loaded,home:process.env.DSH_HOME});
  assert(resolution.localPackageNames.includes(name));
  assert.equal(resolution.entries.find(item=>item.name==="@deepseek-ai/dsh-tools")?.version,version);
  const {Context}=await load("cordis");
  const {ToolsService}=await load("dsh-tools");
  const ctx=new Context();
  verifyClient(directory,modules,ctx);
  ctx.reflect.provide("systemPrompt",{tools:()=>{}});
  const tools=new ToolsService(ctx);
  const loader=ctx.plugin(boot.PluginPackages,{resolution});
  const native=ctx.plugin(await load("dsh-tool-registry-native"));
  try {
    await Promise.all([loader.await(),native.await()]);
    const plugin=await import(pathToFileURL(join(directory,"index.js")));
    await assert.rejects(plugin.apply({}),/工具注册/);
    const fiber=ctx.plugin(plugin);
    try {
      await fiber.await();
      assert.equal(tools.getAll().length,10);
      await assert.rejects(tools.get("canvas_read").execute({},{}),/board/);
      await verifyEditor(tools,manifest,directory);
    } finally {
      await fiber.dispose();
      await fiber.await();
    }
    assert.equal(tools.getAll().length,0);
  } finally {
    await native.dispose();
    await loader.dispose();
  }
  console.log("DSH profile, Cordis registration and unload PASS");
}

if(process.versions.electron) {
  await runHost(process.argv[2]);
} else {
  const host=process.env.CANVAS_DESKTOP_APP||"/Applications/DeepSeek Harness.app";
  const archive=resolve(process.argv[2]||"release/Canvas-DSH-Desktop.tgz");
  const root=mkdtempSync(join(tmpdir(),"canvas-dsh-check-"));
  try {
    const profile=testProfile(root),directory=join(profile,"node_modules",name);
    mkdirSync(directory,{recursive:true});
    const entries=execFileSync("tar",["-tzf",archive],{encoding:"utf8"}).trim().split("\n");
    assert(entries.every(entry=>entry.startsWith("package/")&&!entry.split("/").includes("..")));
    assert(execFileSync("tar",["-tvzf",archive],{encoding:"utf8"}).trim().split("\n").every(line=>line.startsWith("-")));
    execFileSync("tar",["-xzf",archive,"--strip-components=1","-C",directory]);
    writeFileSync(join(profile,"package.json"),JSON.stringify({
      private:true,dependencies:{[name]:`file:${archive}`},dsh:{profile:{bundles:[name]}}
    }));
    verifyInstaller(root,archive,profile);
    execFileSync(join(host,"Contents/MacOS/DeepSeek Harness"),[script,root],{
      stdio:"inherit",cwd:root,timeout:100000,
      env:{HOME:root,TMPDIR:root,DSH_HOME:join(root,"data"),ELECTRON_RUN_AS_NODE:"1",PATH:"/usr/bin:/bin",LANG:"en_US.UTF-8"}
    });
  } finally {
    rmSync(root,{recursive:true,force:true,maxRetries:3});
  }
}
