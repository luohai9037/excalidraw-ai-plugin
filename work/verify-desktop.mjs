import {chromium} from "../outputs/Canvas/node_modules/playwright-core/index.mjs";
import {spawn} from "node:child_process";
import {cp, mkdtemp, readFile, rm} from "node:fs/promises";
import {homedir, tmpdir} from "node:os";
import {join} from "node:path";
import {setTimeout as wait} from "node:timers/promises";
import assert from "node:assert/strict";

const executable = "/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness";
const service = "http://127.0.0.1:47633";
assert(!await fetch(service).then(()=>true, ()=>false), "请先退出桌面版");
const root = await mkdtemp(join(tmpdir(), "desktop-canvas-"));
const home = join(root, "data");
const userData = join(root, "electron");
let host, browser, page;
async function poll(check) {
  for (let attempt=0; attempt<100; attempt++) {
    const value = await check();
    if (value) return value;
    if (host.exitCode !== null) throw Error(`测试应用退出 ${host.exitCode}`);
    await wait(150);
  }
  throw Error(`等待超时 ${check}`);
}

try {
  const profile = "profiles/desktop";
  for (const name of ["package.json", "cordis.yml", "pnpm-workspace.yaml", "node_modules/dsh-plugin-canvas"]) {
    await cp(join(homedir(), ".dsh", profile, name), join(home, profile, name), {recursive:true});
  }
  host = spawn(executable, [`--user-data-dir=${userData}`, "--remote-debugging-port=0", "--lang=zh-CN"],
    {env:{...process.env, DSH_HOME:home, DSH_AGENTS_HOME:join(home, "agents")}, stdio:"ignore"});
  const port = await poll(()=>readFile(join(userData, "DevToolsActivePort"), "utf8")
    .then(value=>Number(value.split("\n")[0]), ()=>false));
  const health = await poll(()=>fetch(`${service}/health`).then(response=>response.json(), ()=>false));
  assert.equal(health.folder, join(home, "canvas/drawings"));
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  page = await poll(()=>browser.contexts().flatMap(context=>context.pages()).find(item=>item.url().startsWith("dsh-app://app/")));
  page.setDefaultTimeout(5000);
  page.on("console", entry=>{
    if (entry.type()==="error" && /47633|dsh-plugin-canvas/.test(entry.text())) console.error(entry.text().slice(0,280));
  });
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
  async function command(action, args={}) {
    const response = await fetch(`${service}/command`, {method:"POST",
      headers:{"Content-Type":"application/json","x-canvas-client":"bridge"},
      body:JSON.stringify({action, board:"画布", ...args})});
    const result = await response.json();
    assert(!result.error, result.error);
    return result;
  }
  assert((await command("open")).connected);
  const snapshot = await command("read");
  const added = await command("apply",{revision:snapshot.revision,ops:[
    {op:"add",id:"node",type:"text",fontFamily:"宋体",text:"K3s"}
  ]});
  assert(added.elements.some(item=>item.fontFamily==="Songti SC"));
  const imported = await command("import", {revision:added.revision,
    svg:await readFile(new URL("../outputs/山海字谱-多字体拖拽测试.svg", import.meta.url),"utf8")});
  assert.equal(imported.elements.length,224);
  await command("fit");
  const exported = await command("export");
  assert((await readFile(exported.svg,"utf8")).includes("payload-start"));
  console.log("Desktop command bridge, 224 elements, SVG export PASS");
} catch (error) {
  if(page) {
    console.error((await page.locator("body").innerText().catch(()=>"")).slice(-380));
    console.error(await page.locator("button").evaluateAll(items=>items.map(item=>item.getAttribute("aria-label")||item.title).filter(Boolean).slice(-35)));
  }
  throw error;
} finally {
  await browser?.close();
  if (host && host.exitCode===null) {
    host.kill();
    for (let attempt=0; attempt<30 && host.exitCode===null && !host.signalCode; attempt++) await wait(100);
    if (host.exitCode===null && !host.signalCode) host.kill("SIGKILL");
  }
  await rm(root, {recursive:true, force:true, maxRetries:3});
}
