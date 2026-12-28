import {chromium} from "../outputs/Canvas/node_modules/playwright-core/index.mjs";
import {execFileSync,spawn} from "node:child_process";
import {access, mkdtemp, readFile, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {setTimeout as wait} from "node:timers/promises";
import assert from "node:assert/strict";
import {verifyDshEditing} from "./verify-editing.mjs";

const executable = "/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness";
const service = "http://127.0.0.1:47733";
assert(!await fetch(service).then(()=>true, ()=>false), "测试端口已使用");
const root = await mkdtemp(join(tmpdir(), "desktop-canvas-"));
const home = join(root, "data");
const userData = join(root, "electron");
let host, browser, page, installer, savedPath;
const env={...process.env,HOME:root,DSH_HOME:home,DSH_AGENTS_HOME:join(home,"agents")};
const launch=()=>spawn(executable,[`--user-data-dir=${userData}`,"--remote-debugging-port=0","--lang=zh-CN"],{env,stdio:"ignore"});
async function stop() {
  if(host&&host.exitCode===null&&!host.signalCode) {
    host.kill();
    for(let attempt=0;attempt<50&&host.exitCode===null&&!host.signalCode;attempt++) await wait(100);
    if(host.exitCode===null&&!host.signalCode) host.kill("SIGKILL");
  }
}
async function poll(check) {
  for (let attempt=0; attempt<100; attempt++) {
    const value = await check();
    if (value) return value;
    if (host.exitCode !== null || host.signalCode) throw Error(`测试应用退出 ${host.exitCode}`);
    await wait(150);
  }
  throw Error(`等待超时 ${check}`);
}

try {
  host=launch();
  await poll(()=>access(join(home,"profiles/desktop/package.json")).then(()=>true,()=>false));
  await wait(1200);
  await stop();
  await rm(join(userData,"DevToolsActivePort"),{force:true});
  const cli="/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh";
  if(process.env.CANVAS_TEST_INSTALLER) {
    installer=(...args)=>execFileSync(process.execPath,[process.env.CANVAS_TEST_INSTALLER,"desktop",...args],{env,stdio:"inherit"});
    installer();
    installer();
    installer("--check");
  } else execFileSync(cli,["plugin","--profile","desktop","add",resolve("release/Canvas-DSH-Desktop.tgz")],{env,stdio:"pipe",timeout:120000});
  console.log("Desktop packed installation PASS");
  host=launch();
  const port = await poll(()=>readFile(join(userData, "DevToolsActivePort"), "utf8")
    .then(value=>Number(value.split("\n")[0]), ()=>false));
  const health = await poll(()=>fetch(`${service}/health`).then(response=>response.json(), ()=>false));
  assert.equal(health.folder, join(home, "canvas/drawings"));
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  page = await poll(()=>browser.contexts().flatMap(context=>context.pages()).find(item=>item.url().startsWith("dsh-app://app/")));
  page.setDefaultTimeout(5000);
  const button = label=>page.getByText(label, {exact:true}).first();
  await poll(async()=>await button("继续").isVisible() || await button("标准模式").isVisible());
  if (await button("继续").isVisible()) {
    await button("继续").click();
    await wait(600);
    if (await button("添加 API Key").isVisible()) await button("添加 API Key").click();
    await button("稍后配置").click();
  }
  await wait(800);
  const sidebar = page.getByRole("button",{name:"打开右侧边栏", exact:true});
  if (await sidebar.isVisible()) await sidebar.click();
  await button("SVG 画布").click();
  const frame = page.frameLocator('iframe[title="SVG 画布"]');
  const area = frame.locator("main canvas").last();
  await area.waitFor();
  await wait(450);
  assert(await area.evaluate(canvas=>{
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 100"><text x="20" y="55" font-size="42" font-family="Kaiti SC">桌面测字</text></svg>');
    return !canvas.dispatchEvent(new ClipboardEvent("paste",{bubbles:true,cancelable:true,clipboardData}));
  }));
  await wait(550);
  await area.dblclick();
  const editor = frame.locator("textarea[data-type=wysiwyg]");
  assert.equal(await editor.inputValue(),"桌面测字");
  await editor.fill("桌面楷体");
  await editor.press("Escape");
  const saved = await poll(async()=>{
    const data = await readFile(join(health.folder, "画布.excalidraw"), "utf8").catch(()=>null);
    return data && JSON.parse(data).elements.find(item=>item.text==="桌面楷体");
  });
  assert.equal(saved.customData.localFont,"Kaiti SC");
  console.log("Desktop sidebar, SVG paste, double-click text editing, font and persistence PASS");
  assert.equal((await fetch(`${service}/command`,{method:"POST"})).status,405);
  assert(await frame.locator(".studio-brand img").evaluate(image=>image.naturalWidth>0));
  const exportButton=frame.locator(".export-tool");
  if(await exportButton.isVisible()) await exportButton.click();
  else {
    await frame.getByRole("button",{name:"全部命令"}).click();
    await frame.locator(".command-list").getByRole("button",{name:"导出 SVG"}).click();
  }
  await poll(()=>readFile(join(health.folder,"画布.svg"),"utf8").then(text=>text.includes("payload-start"),()=>false));
  console.log("Desktop export and command isolation PASS");
  savedPath=join(health.folder,"画布.excalidraw");
  assert.equal(JSON.parse(await readFile(savedPath,"utf8")).appState.gridModeEnabled,true);
  assert.equal(await frame.getByRole("button",{name:"AI 协作"}).count(),0);
  await verifyDshEditing({host:"Desktop",page,frame,service,scenePath:savedPath});
  await frame.getByRole("button",{name:"全部命令"}).click();
  await frame.getByRole("button",{name:/在对话中引用/}).click();
  await frame.locator(".studio-toast").filter({hasText:"已填入对话草稿"}).waitFor();
  console.log("Desktop draft handoff PASS");
} finally {
  await browser?.close();
  await stop();
  try {
    if(installer&&savedPath) {
      const data=await readFile(savedPath);
      installer("--uninstall");
      assert.deepEqual(await readFile(savedPath),data);
      console.log("Desktop removal and drawing preservation PASS");
    }
  } finally {
    await rm(root, {recursive:true, force:true, maxRetries:3});
  }
}
