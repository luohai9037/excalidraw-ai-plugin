import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {resolve} from "node:path";
import {chromium} from "../outputs/Canvas/node_modules/playwright-core/index.mjs";

const topButton=(scope,name)=>scope.locator(".studio-bar").getByRole("button",{name,exact:true});

export async function checkEditingHint(scope,label,content) {
  const control=topButton(scope,label);
  await control.hover();
  const hint=scope.getByRole("tooltip").filter({hasText:content});
  await hint.waitFor();
  assert.equal(await control.getAttribute("aria-describedby"),await hint.getAttribute("id"));
  const metrics=await hint.evaluate(element=>{
    const bounds=element.getBoundingClientRect();
    const heading=element.querySelector("strong");
    const detail=element.querySelector("span");
    return {
      viewport:innerWidth,width:bounds.width,height:bounds.height,
      title:parseFloat(getComputedStyle(heading).fontSize),body:parseFloat(getComputedStyle(detail).fontSize),
      inside:bounds.left>=0&&bounds.right<=innerWidth&&bounds.top>=0&&bounds.bottom<=innerHeight,
      clipped:[element,heading,detail].some(part=>part.scrollWidth>part.clientWidth||part.scrollHeight>part.clientHeight)
    };
  });
  assert(metrics.inside&&!metrics.clipped,`${label} 提示被裁切 ${JSON.stringify(metrics)}`);
  assert(metrics.title>=16&&metrics.body>=15,`${label} 提示字号过小`);
  return metrics;
}

async function editTitle(scope,previous,text) {
  await topButton(scope,"适应画布").click();
  await scope.locator("main canvas").last().dblclick();
  const input=scope.locator("textarea[data-type=wysiwyg]");
  assert.equal(await input.inputValue(),previous);
  await input.fill(text);
  await input.press("Escape");
  await scope.locator('.state[data-status="已保存"]').waitFor();
}

async function checkMirror(scope,text) {
  await topButton(scope,"图层").click();
  await scope.locator(".ci-inspector").getByText(text,{exact:true}).first().waitFor();
}

export async function verifyDshEditing({host,page,frame,service,scenePath}) {
  await frame.locator('.state[data-status="已保存"]').waitFor();
  const before=await readFile(scenePath);
  const original=JSON.parse(before).elements[0];
  await checkEditingHint(frame,"锁定本窗口","已保存");
  await topButton(frame,"锁定本窗口").click();
  await checkEditingHint(frame,"解锁本窗口","本窗口已锁定");
  await topButton(frame,"解锁本窗口").click();
  await topButton(frame,"锁定本窗口").waitFor();
  await frame.locator("main canvas").last().evaluate(canvas=>{
    const clipboardData=new DataTransfer();
    clipboardData.setData("text/plain","<svg><rect></svg>");
    canvas.dispatchEvent(new ClipboardEvent("paste",{bubbles:true,cancelable:true,clipboardData}));
  });
  await frame.locator(".studio-toast").filter({hasText:"SVG 格式无效"}).waitFor();
  assert.deepEqual(await readFile(scenePath),before);
  const browser=await chromium.launch({channel:"chrome",headless:true});
  try {
    const external=await browser.newPage({viewport:{width:320,height:720},locale:"zh-CN"});
    external.setDefaultTimeout(6000);
    await external.goto(`${service}/?board=${encodeURIComponent("画布")}`);
    await external.waitForSelector("main canvas");
    await checkEditingHint(external,"在此编辑","原窗口转为只读");
    await topButton(external,"在此编辑").click();
    const metrics=await checkEditingHint(frame,"在此编辑","原窗口转为只读");
    console.log(`${host} embedded read-only hint`,metrics);
    if(process.argv.includes("--screenshots")) {
      const bar=await frame.locator(".studio-bar").boundingBox();
      await page.screenshot({path:resolve(`demo/DSH-${host}-只读提示.png`),animations:"disabled",
        clip:{x:bar.x,y:Math.max(0,bar.y-44),width:bar.width,height:230}});
    }
    await editTitle(external,original.text,"浏览器接手");
    await checkMirror(frame,"浏览器接手");
    await topButton(frame,"在此编辑").click();
    await topButton(external,"在此编辑").waitFor();
    await editTitle(frame,"浏览器接手",original.text);
    await checkMirror(external,original.text);
    const saved=JSON.parse(await readFile(scenePath));
    assert.equal(saved.elements.length,1);
    const [restored]=saved.elements;
    assert.equal(restored.id,original.id);
    assert.equal(restored.text,original.text);
    assert.equal(restored.customData.localFont,original.customData.localFont);
    console.log(`${host} tooltip, lock, invalid SVG, browser ↔ sidebar edits and persistence PASS`);
  } finally {
    await browser.close();
  }
}
