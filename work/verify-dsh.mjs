import {chromium} from "../outputs/Canvas/node_modules/playwright-core/index.mjs";
import {spawn,execFileSync} from "node:child_process";
import {mkdtempSync,rmSync,readFileSync} from "node:fs";
import {dirname,resolve} from "node:path";
import {once} from "node:events";
import {setTimeout as wait} from "node:timers/promises";
import assert from "node:assert/strict";
import {apply} from "../outputs/DSH/dsh-plugin-canvas/index.js";
import {verifyDshEditing} from "./verify-editing.mjs";

const root=resolve("outputs/DSH");
const home=mkdtempSync(resolve("work/dsh-test-"));
const endpoint="http://127.0.0.1:47732";
const web="http://127.0.0.1:3180";
const browser=await chromium.launch({channel:"chrome",headless:true});
const page=await browser.newPage({viewport:{width:1512,height:920},locale:"zh-CN"});
page.setDefaultTimeout(5000);
let host,dispose;
let installer;
try {
  for(const url of [endpoint,web]) {
    const busy=await fetch(url).then(()=>true,()=>false);
    assert(!busy,`${url} 已使用，跳过测试`);
  }
  process.env.DSH_HOME=home;
  process.env.CANVAS_WEB_ORIGIN=web;
  process.env.DSH_AGENTS_HOME=resolve(home,"agents");
  const cli=resolve(root,"node_modules/@deepseek-ai/dsh/lib/bin.js");
  const env={...process.env,HOME:home,PATH:`${dirname(process.execPath)}:${process.env.PATH}`};
  const run=args=>execFileSync(process.execPath,[cli,...args],{env,encoding:"utf8",stdio:"pipe",timeout:120000});
  if(process.env.CANVAS_TEST_INSTALLER) {
    installer=(...args)=>execFileSync(process.execPath,[process.env.CANVAS_TEST_INSTALLER,"web",...args],{env:{...env,CANVAS_DSH:cli},stdio:"inherit"});
    installer();
    installer();
    installer("--check");
  } else run(["plugin","--profile","web","add",resolve("release/Canvas-DSH-Web.tgz")]);
  assert.match(run(["web","--dump-config"]),/local-svg-canvas/);
  console.log("DSH packed installation PASS");
  const tools=new Map();
  await apply({effect:callback=>dispose=callback(),tools:{register:tool=>tools.set(tool.name,tool)}});
  assert.equal(tools.size,10);
  const call=async(action,args={})=>JSON.parse(await tools.get(`canvas_${action}`).execute({board:"测试",...args},{agent:{session:{id:"test"}}}));
  const opened=await call("open");
  await page.goto(opened.url);
  await page.waitForSelector("main canvas");
  await wait(320);
  const confirm=async pending=>{
    assert(pending.preview?.pending);
    assert.equal((await call("read")).revision,pending.revision);
    await page.locator(".preview-image canvas").waitFor();
    await page.getByRole("button",{name:"接受修改",exact:true}).click();
    await wait(300);
    await page.locator(".state").filter({hasText:"已保存"}).waitFor();
    return call("read");
  };
  const blank=await call("read");
  const inserted=await confirm(await call("apply",{revision:blank.revision,ops:[{op:"add",id:"test",type:"text",text:"本机画布",fontFamily:"宋体"}]}));
  assert.equal(inserted.elements[0].fontFamily,"Songti SC");
  await page.getByRole("button",{name:"锁定本窗口",exact:true}).click();
  const locked=await call("read");
  assert.equal(locked.editingLocked,true);
  await assert.rejects(call("apply",{revision:locked.revision,ops:[{op:"delete",id:"test"}]}),/已锁定/);
  await page.getByRole("button",{name:"解锁本窗口",exact:true}).click();
  await page.locator("main canvas").last().dblclick();
  const text=page.locator("textarea[data-type=wysiwyg]");
  await text.fill("浏览器改字");
  await text.press("Escape");
  await page.locator('.state[data-status="已保存"]').waitFor();
  const manual=await call("read");
  assert.equal(manual.editingLocked,false);
  assert.equal(manual.elements[0].text,"浏览器改字");
  await assert.rejects(call("apply",{revision:inserted.revision,ops:[{op:"delete",id:"test"}]}),/已变化/);
  await assert.rejects(call("apply",{revision:manual.revision,ops:[
    {op:"update",id:"test",text:"不应生效"},{op:"add",id:"bad",type:"rectangle",width:-1}
  ]}),/超出范围/);
  await assert.rejects(call("import",{revision:manual.revision,svg:"<svg><rect></svg>"}),/SVG 格式无效/);
  assert.deepEqual(await call("read"),manual);
  console.log("DSH stale revision, invalid batch and malformed SVG rejected without changes PASS");
  const updated=await confirm(await call("apply",{revision:manual.revision,ops:[{op:"update",id:"test",text:"本机画布"}]}));
  assert.equal(updated.elements[0].text,"本机画布");
  assert.equal(updated.elements[0].fontFamily,"Songti SC");
  console.log("DSH editing lock and browser ↔ tool round trip PASS");
  const imported=await confirm(await call("import",{revision:updated.revision,file:resolve("outputs/山海字谱-多字体拖拽测试.svg")}));
  assert.equal(imported.total,223);
  await call("fit");
  const exported=await call("export");
  assert(readFileSync(exported.svg,"utf8").includes("payload-start"));
  const library=await call("library");
  assert(library.components.some(item=>item.key==="template-web"));
  const focused=await call("locate",{ids:["test"]});
  assert.deepEqual(focused.selected,["test"]);
  const proposal=await call("preview",{revision:focused.revision,selectedOnly:true,ops:[{op:"update",id:"test",text:"临时预览"}]});
  assert(proposal.preview.pending);
  await page.getByRole("button",{name:"放弃",exact:true}).click();
  const scope=await call("read",{selectedOnly:true});
  assert.equal(scope.total,1);
  assert.equal(scope.elements[0].text,"本机画布");
  const component=await confirm(await call("insert",{revision:scope.revision,key:"server",x:-200,y:20}));
  assert(component.total>imported.total);
  console.log("Ten canvas tools PASS");
  await page.goto("about:blank");
  dispose();
  dispose=undefined;
  host=spawn(process.execPath,[cli,"web","--no-open","--host","127.0.0.1","--port","3180"],
    {cwd:root,env,stdio:["ignore","pipe","pipe"]});
  let address;
  host.stdout.on("data",data=>{
    const text=data.toString();
    address??=text.match(/http:\/\/127\.0\.0\.1:3180\/\?token=[^\s]+/)?.[0];
  });
  host.stderr.resume();
  for(let tick=0;tick<200&&!address&&host.exitCode===null;tick++) await wait(100);
  assert(address,"Web 未启动");
  assert.equal((await (await fetch(`${endpoint}/health`)).json()).folder,resolve(home,"canvas/drawings"));
  const loaded=[];
  page.on("response",response=>{if(response.url().includes("dsh-plugin-canvas")) loaded.push([response.status(),response.url()])});
  await page.goto(address,{waitUntil:"domcontentloaded"}).catch(()=>{throw Error("无法打开测试会话")});
  await wait(2900);
  assert(loaded.some(([status])=>status===200));
  await page.getByText("继续",{exact:true}).click();
  await wait(480);
  const keyOption=page.getByText("添加 API Key",{exact:true});
  if(await keyOption.isVisible()) await keyOption.click();
  await page.getByText("稍后配置",{exact:true}).click();
  await wait(480);
  const open=page.getByRole("button",{name:"打开右侧边栏",exact:true});
  if(await open.isVisible()) await open.click();
  await wait(400);
  await page.getByText("SVG 画布",{exact:true}).first().click();
  const frame=page.frameLocator('iframe[title="SVG 画布"]');
  await frame.locator("main canvas").last().waitFor();
  await wait(380);
  const area=frame.locator("main canvas").last();
  const bounds=await area.boundingBox();
  console.log("Excalidraw panel",bounds);
  assert(bounds.width>240&&bounds.height>360);
  const intercepted=await area.evaluate(canvas=>{
    const clipboardData=new DataTransfer();
    clipboardData.setData("text/plain",'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 100"><text x="20" y="55" font-size="42" font-family="Kaiti SC">测试改字</text></svg>');
    return !canvas.dispatchEvent(new ClipboardEvent("paste",{bubbles:true,cancelable:true,clipboardData}));
  });
  assert(intercepted);
  await wait(550);
  await area.dblclick();
  const editor=frame.locator("textarea[data-type=wysiwyg]");
  assert.equal(await editor.inputValue(),"测试改字");
  await editor.fill("修改后的楷体");
  await editor.press("Escape");
  await wait(580);
  const saved=JSON.parse(readFileSync(resolve(home,"canvas/drawings/画布.excalidraw")));
  assert.equal(saved.elements.length,1);
  assert.equal(saved.elements[0].text,"修改后的楷体");
  assert.equal(saved.elements[0].customData.localFont,"Kaiti SC");
  console.log("DSH sidebar, paste, editing, saved scene PASS");
  assert(await frame.locator(".studio-brand img").evaluate(image=>image.naturalWidth>0));
  assert.equal(saved.appState.gridModeEnabled,true);
  assert.equal(await frame.getByRole("button",{name:"AI 协作"}).count(),0);
  await verifyDshEditing({host:"Web",page,frame,service:endpoint,scenePath:resolve(home,"canvas/drawings/画布.excalidraw")});
  const draft=async()=>{
    await frame.getByRole("button",{name:"全部命令"}).click();
    await frame.getByRole("button",{name:/在对话中引用/}).click();
  };
  await draft();
  await frame.locator(".studio-toast").filter({hasText:"已填入对话草稿"}).waitFor();
  await draft();
  await frame.getByLabel("画布引用",{exact:true}).waitFor();
  console.log("Web draft handoff and existing draft protection PASS");
} finally {
  await browser.close();
  dispose?.();
  if(host&&host.exitCode===null) {
    const ended=once(host,"exit");
    host.kill();
    await Promise.race([ended,wait(2200)]);
    if(host.exitCode===null&&!host.signalCode) host.kill("SIGKILL");
  }
  try {
    if(installer&&host) {
      const path=resolve(home,"canvas/drawings/画布.excalidraw");
      const saved=readFileSync(path);
      installer("--uninstall");
      assert.deepEqual(readFileSync(path),saved);
      console.log("Web removal and drawing preservation PASS");
    }
  } finally {
    rmSync(home,{recursive:true,force:true});
  }
}
