import {chromium} from "../outputs/Canvas/node_modules/playwright-core/index.mjs";
import {spawn,execFileSync} from "node:child_process";
import {cpSync,mkdtempSync,rmSync,readFileSync} from "node:fs";
import {resolve} from "node:path";
import {once} from "node:events";
import {setTimeout as wait} from "node:timers/promises";
import assert from "node:assert/strict";
import {apply} from "../outputs/DSH/dsh-plugin-canvas/index.js";

const root=resolve("outputs/DSH");
const home=mkdtempSync(resolve("work/dsh-test-"));
const endpoint="http://127.0.0.1:47632";
const web="http://127.0.0.1:3080";
const redact=value=>value.replace(/token=[^&\s]+/gi,"token=hidden");
const browser=await chromium.launch({channel:"chrome",headless:true});
const page=await browser.newPage({viewport:{width:1512,height:920},locale:"zh-CN"});
page.setDefaultTimeout(5000);
page.on("pageerror",error=>console.error("page",redact(error.message).slice(0,400)));
page.on("console",entry=>{
  if(entry.type()==="error"||entry.text().includes("dsh-plugin-canvas")) console.log(redact(entry.text()).slice(0,380));
});
let host,dispose;
try {
  for(const url of [endpoint,web]) {
    const busy=await fetch(url).then(()=>true,()=>false);
    assert(!busy,`${url} 已使用，跳过测试`);
  }
  process.env.DSH_HOME=home;
  process.env.DSH_AGENTS_HOME=resolve(home,"agents");
  const cli=resolve(root,"node_modules/@deepseek-ai/dsh/lib/bin.js");
  const env={...process.env,PATH:`${root}/runtime/bin:${process.env.PATH}`};
  if(process.argv.includes("--packed")) {
    const run=args=>execFileSync(process.execPath,[cli,...args],{env,encoding:"utf8"});
    run(["web","--help"]);
    run(["plugin","--profile","web","add",resolve("outputs/dsh-plugin-canvas-1.3.0.tgz")]);
    assert.match(run(["web","--dump-config"]),/local-svg-canvas/);
    console.log("DSH packed installation PASS");
  } else cpSync(resolve(root,"data/profiles"),resolve(home,"profiles"),{recursive:true});
  const tools=new Map();
  await apply({effect:callback=>dispose=callback(),tools:{register:tool=>tools.set(tool.name,tool)}});
  assert.equal(tools.size,6);
  const call=async(action,args={})=>JSON.parse(await tools.get(`canvas_${action}`).execute({board:"测试",...args},{agent:{session:{id:"test"}}}));
  const opened=await call("open");
  await page.goto(opened.url);
  await page.waitForSelector("main canvas");
  await wait(320);
  const blank=await call("read");
  const inserted=await call("apply",{revision:blank.revision,ops:[{op:"add",id:"test",type:"text",text:"本机画布",fontFamily:"宋体"}]});
  assert.equal(inserted.elements[0].fontFamily,"Songti SC");
  const imported=await call("import",{revision:inserted.revision,file:resolve("outputs/山海字谱-多字体拖拽测试.svg")});
  assert.equal(imported.total,223);
  await call("fit");
  const exported=await call("export");
  assert(readFileSync(exported.svg,"utf8").includes("payload-start"));
  console.log("Six canvas tools PASS");
  await page.goto("about:blank");
  dispose();
  dispose=undefined;
  host=spawn(process.execPath,[cli,"web","--no-open","--host","127.0.0.1","--port","3080"],
    {cwd:root,env,stdio:["ignore","pipe","pipe"]});
  let address;
  host.stdout.on("data",data=>{
    const text=data.toString();
    address??=text.match(/http:\/\/127\.0\.0\.1:3080\/\?token=[^\s]+/)?.[0];
    console.log(redact(text).slice(0,250));
  });
  host.stderr.on("data",data=>console.error(redact(data.toString()).slice(0,500)));
  for(let tick=0;tick<200&&!address&&host.exitCode===null;tick++) await wait(100);
  assert(address,"Web 未启动");
  assert.equal((await (await fetch(`${endpoint}/health`)).json()).folder,resolve(home,"canvas/drawings"));
  const loaded=[];
  page.on("response",response=>{if(response.url().includes("dsh-plugin-canvas")) loaded.push([response.status(),response.url()])});
  await page.goto(address,{waitUntil:"domcontentloaded"});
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
  console.log("Sidebar",(await page.locator("body").innerText()).slice(-400));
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
} finally {
  await browser.close();
  dispose?.();
  if(host&&host.exitCode===null) {
    const ended=once(host,"exit");
    host.kill();
    await Promise.race([ended,wait(2200)]);
    if(host.exitCode===null&&!host.signalCode) host.kill("SIGKILL");
  }
  rmSync(home,{recursive:true,force:true});
}
