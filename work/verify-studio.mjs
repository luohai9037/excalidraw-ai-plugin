import {chromium} from "../outputs/Canvas/node_modules/playwright-core/index.mjs";
import {WebSocket} from "../outputs/Canvas/node_modules/ws/wrapper.mjs";
import {execFile,execFileSync,spawn} from "node:child_process";
import {promisify} from "node:util";
import {createServer} from "node:net";
import {once} from "node:events";
import {mkdtemp,readFile,rm,readdir} from "node:fs/promises";
import {resolve,join} from "node:path";
import {setTimeout as wait} from "node:timers/promises";
import assert from "node:assert/strict";

const folder=await mkdtemp(resolve("work/tmp-studio-"));
const socket=createServer().listen(0,"127.0.0.1");
await once(socket,"listening");
const port=socket.address().port;
socket.close();
await once(socket,"close");
const root=`http://127.0.0.1:${port}`;
const board="交互";
const server=spawn(process.execPath,["outputs/Canvas/plugin/dist/server.cjs"],{
  env:{HOME:folder,CANVAS_DIR:folder,CANVAS_PORT:String(port)},stdio:["ignore","pipe","inherit"]
});
const screenshots=process.argv.includes("--screenshots");
const errors=[];
const importButton='button[aria-label="导入 SVG"]';
const removedControls=".editing-status,.state,#editing-hint";
const statusWarnings={
  "重连中":/^正在重连…$/,"未保存":/未保存|断线时有本地修改/,"只读":/只读|版本已更新/
};
let browser,page;
let saves=0;
async function command(action,extra={}) {
  const response=await fetch(`${root}/command`,{method:"POST",headers:{"Content-Type":"application/json","X-Canvas-Client":"bridge"},
    body:JSON.stringify({action,board,...extra}),signal:AbortSignal.timeout(30000)});
  const result=await response.json();
  if(result.error) throw Error(result.error);
  return result;
}
async function read() {return command("read")}
async function modify(ops,options={}) {
  return command("apply",{revision:(await read()).revision,ops,...options});
}
async function shot(name) {
  if(screenshots) await page.screenshot({path:join(folder,`${name}.png`),animations:"disabled"});
}
async function waitStatus(scope,status,writer=true) {
  const bar=scope.locator(`header.studio-bar[data-status="${status}"]`);
  await bar.waitFor();
  assert.equal(await bar.locator(importButton).isDisabled(),!writer,`${status} 的可写状态不符`);
}
async function stable() {
  await page.waitForTimeout(245);
  await waitStatus(page,"已保存");
}
async function checkHeader(scope=page) {
  const bar=scope.locator("header.studio-bar");
  const widths=await bar.evaluate(element=>[element.scrollWidth,element.clientWidth]);
  assert(widths[0]<=widths[1],`顶部溢出 ${widths}`);
  assert.equal(await bar.locator(':scope > .studio-anchor + .studio-grow:empty + button[aria-label="图层"]').count(),1);
  assert.equal(await scope.locator(removedControls).count(),0);
  return bar;
}
async function checkStatus(scope,status,writer,{sample=false,click=false}={}) {
  await waitStatus(scope,status,writer);
  const bar=await checkHeader(scope);
  const point=await bar.evaluate(header=>{
    const board=header.querySelector(".board").getBoundingClientRect();
    const space=header.querySelector(".studio-grow").getBoundingClientRect();
    return {left:space.left,expected:board.right+parseFloat(getComputedStyle(header).columnGap),
      x:space.left+Math.min(13,space.width/2),y:board.top+board.height/2,bottom:header.getBoundingClientRect().bottom};
  });
  assert(Math.abs(point.left-point.expected)<1,`图名后仍有占位 ${JSON.stringify(point)}`);
  await scope.mouse.move(point.x,point.y);
  assert(await bar.evaluate((header,point)=>{
    const space=header.querySelector(".studio-grow");
    const target=document.elementFromPoint(point.x,point.y);
    return (target===header||target===space)&&!target.closest("[title],[aria-describedby]")&&
      !header.querySelector('[role="status"],[role="tooltip"]')&&
      [...header.querySelectorAll(".studio-anchor,.board,.studio-grow")].every(element=>
        ["::before","::after"].every(pseudo=>getComputedStyle(element,pseudo).content==="none"));
  },point),`${status} 时图名旁仍有控件或悬停提示`);
  assert.equal(await scope.locator(removedControls).count(),0);
  const toast=scope.locator(".studio-toast");
  const warning=statusWarnings[status];
  if(warning) {
    await toast.filter({hasText:warning}).waitFor();
    assert(await toast.evaluate(element=>{
      const bounds=element.getBoundingClientRect();
      return bounds.top>innerHeight/2&&bounds.bottom<=innerHeight&&bounds.left>=0&&bounds.right<=innerWidth&&
        element.scrollWidth<=element.clientWidth&&element.scrollHeight<=element.clientHeight;
    }),`${status} 警告未完整显示在底部`);
  } else if(status==="连接中"||status==="保存中") {
    assert.equal(await toast.count(),0);
  } else {
    const syncText=/连接中|正在连接|已连接|保存中|正在保存|^已保存$|重连|未保存|只读|版本已更新|断线时有本地修改/;
    assert.equal(await toast.filter({hasText:syncText}).count(),0);
  }
  if(screenshots&&sample) {
    const {width,height}=scope.viewportSize();
    await scope.screenshot({path:join(folder,`status-hover-${width}.png`),animations:"disabled",
      clip:{x:0,y:0,width,height:Math.min(height,Math.ceil(point.bottom)+60)}});
  }
  if(click) {
    await scope.mouse.click(point.x,point.y);
    await waitStatus(scope,status,writer);
  }
  await scope.mouse.move(10,160);
}
async function checkHeaderTab(scope) {
  const bar=scope.locator("header.studio-bar");
  const boardName=bar.locator(".board");
  const layers=bar.getByRole("button",{name:"图层",exact:true});
  await boardName.focus();
  await scope.keyboard.press("Tab");
  assert(await layers.evaluate(element=>element===document.activeElement));
  assert.equal(await bar.getByRole("tooltip").count(),0);
  await scope.keyboard.press("Shift+Tab");
  assert(await boardName.evaluate(element=>element===document.activeElement));
  await scope.keyboard.press("Enter");
  await bar.locator(".boards-menu").waitFor();
  await scope.keyboard.press("Escape");
  await bar.locator(".boards-menu").waitFor({state:"detached"});
}
async function checkPaper() {
  await page.waitForFunction(()=>{
    const canvas=document.querySelector("main canvas.excalidraw__canvas.static");
    if(!canvas) return false;
    const {width,height}=canvas;
    const context=canvas.getContext("2d");
    const paper=(left,top)=>{
      const pixel=context.getImageData(Math.floor(left),Math.floor(top),1,1).data;
      return pixel[0]===238&&pixel[1]===241&&pixel[2]===237;
    };
    return paper(width/2,height/2)&&!paper(2,height/2)&&!paper(width-3,height/2)&&
      !paper(width/2,2)&&!paper(width/2,height-3);
  });
}
async function checkParallelEdits(dropAck=false) {
  const name=dropAck?"合并重连":"两处同时输入";
  let dropped=false;
  if(dropAck) await page.routeWebSocket(url=>url.pathname==="/live"&&url.searchParams.get("board")===name,channel=>{
    const peer=channel.connectToServer();
    peer.onMessage(data=>{
      const message=JSON.parse(data);
      if(!dropped&&message.type==="saved"&&message.merged) {
        dropped=true;
        channel.close();
        peer.close();
        return;
      }
      channel.send(data);
    });
  });
  const {url,surfaceId}=await command("open",{board:name});
  const first=(action,params={})=>command(action,{board:name,surfaceId,...params});
  await page.goto(url);
  await page.waitForSelector("main canvas");
  const ops=["品名","价格"].map((text,index)=>({op:"add",type:"text",id:`item-${index}`,x:index*360,y:40,text,fontSize:36}));
  await first("apply",{revision:(await first("read")).revision,ops});
  const peer=await browser.newPage({viewport:{width:800,height:720},locale:"zh-CN"});
  peer.setDefaultTimeout(4500);
  peer.on("pageerror",error=>errors.push(error.message));
  try {
    await peer.goto(url);
    await peer.waitForSelector("main canvas");
    const secondId=new URL(peer.url()).searchParams.get("surface");
    assert(secondId&&secondId!==surfaceId);
    const second=(action,params={})=>command(action,{board:name,surfaceId:secondId,...params});
    const begin=async(target,handle,index,value)=>{
      await handle("locate",{ids:[`item-${index}`]});
      await target.locator("main canvas").last().dblclick();
      const field=target.locator("textarea[data-type=wysiwyg]");
      assert.equal(await field.inputValue(),ops[index].text);
      await field.fill(value);
      return field;
    };
    const title=await begin(page,first,0,"手冲咖啡");
    const price=await begin(peer,second,1,"28 元");
    await price.press("Escape");
    await waitStatus(peer,"已保存");
    assert.equal(await title.inputValue(),"手冲咖啡");
    await second("locate",{ids:["item-1"]});
    const priceVersion=(await second("read")).revision;
    await second("apply",{revision:priceVersion,selectedOnly:true,ops:[{op:"update",id:"item-1",strokeColor:"#258363"}]});
    await title.press("Escape");
    if(dropAck) await waitStatus(page,"未保存",false);
    await stable();
    assert.equal(dropped,dropAck);
    const path=join(folder,`${name}.excalidraw`);
    const raw=await readFile(path,"utf8");
    const expected=["手冲咖啡","28 元"];
    assert.deepEqual(JSON.parse(raw).elements.map(item=>item.text),expected);
    for(const handle of [first,second]) {
      const latest=await handle("read");
      assert(latest.saved);
      assert.deepEqual(latest.elements.map(item=>item.text),expected);
      assert.equal(latest.elements[1].strokeColor,"#258363");
    }
    assert.deepEqual((await second("read")).selected,["item-1"]);
    assert.equal((await readdir(folder)).filter(file=>file.startsWith(`${name}-冲突-`)).length,0);
    await peer.evaluate(()=>localStorage.clear());
    await peer.reload();
    await peer.waitForSelector("main canvas");
    assert.deepEqual((await second("read")).elements.map(item=>item.text),expected);
    await wait(350);
    assert.equal(await readFile(path,"utf8"),raw);
    console.log("PASS simultaneous text inputs, coalesced edits, selection isolation, no echo and reopen with empty localStorage");
  } finally {await peer.close()}
}
async function checkSelectionChat() {
  const name="选区引用";
  const call=(action,params={})=>command(action,{board:name,...params});
  const chat=page.locator(".selection-chat");
  const open=await call("open");
  await page.goto(open.url);
  await page.waitForSelector("main canvas");
  await waitStatus(page,"已连接");
  assert.equal(await chat.count(),0);
  const initial=await call("read");
  assert.equal(initial.view.surface,"browser");
  assert.equal(initial.view.selectionAction,"clipboard");
  const ids=Array.from({length:44},(_,index)=>`item-${100+index}`);
  const ops=ids.map((id,index)=>({op:"add",id,type:"rectangle",x:index%8*96,y:Math.floor(index/8)*64,
    width:72,height:44,backgroundColor:"#d6f6ee",strokeColor:"#087c69"}));
  ops.push({op:"add",type:"text",id:"price",text:"¥22",x:780,y:340,fontSize:36});
  await call("apply",{revision:initial.revision,ops});
  const before=await call("locate",{ids});
  const raw=()=>readFile(join(folder,`${name}.excalidraw`),"utf8");
  const original=await raw();
  const refOf=text=>{
    assert.match(text,/^@画布「选区引用」· \d+ 项 #[a-f0-9]{12} $/);
    return text.trim().split("#")[1];
  };
  const copy=async()=>{
    await page.evaluate(()=>{window.copied=null});
    await chat.click();
    return page.evaluate(()=>window.copied);
  };
  const checkBounds=async()=>{
    const toolbar=page.locator(".selection-bar");
    await chat.hover();
    const hint=page.getByRole("tooltip").filter({hasText:"复制选区引用"});
    await hint.waitFor();
    for(const target of [toolbar,chat,hint]) {
      const bounds=await target.boundingBox();
      assert(bounds.x>=0&&bounds.y>=0&&bounds.x+bounds.width<=page.viewportSize().width&&
        bounds.y+bounds.height<=page.viewportSize().height,JSON.stringify(bounds));
    }
    assert(await toolbar.evaluate(bar=>[...bar.querySelectorAll(":scope > button,:scope > select")].every(control=>{
      const bounds=bar.getBoundingClientRect();
      const item=control.getBoundingClientRect();
      return item.left>=bounds.left&&item.right<=bounds.right;
    })));
  };
  for(const width of [1180,720,420,320]) {
    await page.setViewportSize({width,height:810});
    await checkBounds();
    if(width===720||width===320) await shot(`chat-${width}`);
  }
  const text=await copy();
  assert(text.includes("44 项")&&!text.includes("item-"));
  const selectionRef=refOf(text);
  const scoped=await call("read",{selectionRef,selectedOnly:false});
  assert.deepEqual(scoped.selected,ids);
  assert.deepEqual(scoped.elements,before.elements.slice(0,44));
  assert.notEqual(scoped.revision,before.revision);
  assert.equal(scoped.surfaceId,open.surfaceId);
  const edit={revision:scoped.revision,selectionRef,ops:[{op:"update",id:ids[0],backgroundColor:"#ffaf20"}]};
  await assert.rejects(call("apply",{...edit,selectionRef:undefined}),/版本|引用|变化/);
  await assert.rejects(call("apply",{...edit,revision:before.revision}),/版本|引用|变化/);
  await assert.rejects(call("apply",{...edit,selectedOnly:false,ops:[{op:"update",id:"price",text:"错改"}]}),/选区/);
  await assert.rejects(call("preview",{...edit,ops:[{op:"add",id:"bad",type:"text",text:"越界"}]}),/选区/);
  await assert.rejects(call("read",{selectionRef:""}),/引用/);
  await assert.rejects(call("locate",{selectionRef,ids:["price"]}),/引用/);
  assert((await call("apply",{...edit,checkOnly:true})).checkOnly);
  const preview=await call("preview",edit);
  assert(preview.preview.pending);
  assert.equal(preview.revision,scoped.revision);
  await page.getByRole("button",{name:"放弃",exact:true}).click();
  await chat.waitFor();
  await page.evaluate(()=>{
    const frame=document.createElement("iframe");
    frame.id="draft";
    frame.style.cssText="position:fixed;top:0;left:0;z-index:100;width:180px;height:48px";
    frame.srcdoc="<textarea style='width:150px;height:24px'>已有草稿</textarea>";
    document.body.append(frame);
  });
  const draft=page.frameLocator("#draft").locator("textarea");
  await chat.dragTo(draft,{targetPosition:{x:116,y:12}});
  assert.equal(await draft.inputValue(),`已有草稿${text}`);
  await page.evaluate(()=>document.getElementById("draft").remove());
  assert.equal((await call("read")).revision,before.revision);
  assert.equal(await raw(),original);
  await call("locate",{ids:["price"]});
  await checkBounds();
  await shot("chat-single");
  await assert.rejects(call("read",{selectionRef}),/引用/);
  await call("locate",{ids});
  await assert.rejects(call("read",{selectionRef}),/引用/);
  await assert.rejects(call("apply",edit),/引用/);
  assert.equal(await raw(),original);
  await page.evaluate(()=>{
    window.copied="保留剪贴板";
    window.requests=[];
    document.oai={annotation:{request(target,options){
      window.requests.push({connected:target.isConnected,rect:target.getBoundingClientRect().toJSON(),options});
      if(window.rejectRequest==="error") throw Error("unsupported");
      return {accepted:!window.rejectRequest};
    }}};
  });
  await page.setViewportSize({width:720,height:810});
  await call("locate",{ids:["price"]});
  await page.locator(".selection-region").waitFor();
  assert.equal(await chat.getAttribute("aria-label"),"关联选区");
  assert.equal(await chat.innerText(),"关联");
  assert(await chat.locator("svg").isVisible());
  assert.equal(await page.getByRole("button",{name:"加入对话",exact:true}).count(),0);
  await chat.focus();
  await page.keyboard.press("Enter");
  await page.getByText("已关联 1 项 · 网页无法插入草稿",{exact:true}).waitFor();
  assert.equal(await chat.getAttribute("aria-label"),"取消关联");
  const marked=new URL(page.url());
  const marker=new URLSearchParams(marked.hash.slice(1));
  assert.equal(marked.searchParams.get("surface"),open.surfaceId);
  assert.equal(marker.get("count"),"1");
  const pinned=marker.get("selectionRef");
  assert.match(pinned,/^[0-9a-f]{12}$/);
  assert.equal(await chat.getAttribute("aria-pressed"),"true");
  assert.equal(await page.evaluate(()=>window.requests.length),0);
  assert.equal(await page.evaluate(()=>window.copied),"保留剪贴板");
  const selected=await call("read",{surfaceId:open.surfaceId,selectionRef:pinned});
  assert.deepEqual(selected.selected,["price"]);
  assert.deepEqual((await call("read",{surfaceId:open.surfaceId})).markedSelection,{selectionRef:pinned,count:1});
  assert.equal((await call("read")).markedSelection,undefined);
  assert.equal(selected.view.selectionAction,"window");
  await chat.click();
  assert.equal(new URL(page.url()).hash,"");
  assert.equal((await call("read",{surfaceId:open.surfaceId})).markedSelection,undefined);
  await assert.rejects(call("read",{selectionRef:pinned}),/引用/);
  await chat.click();
  const pinnedAgain=new URLSearchParams(new URL(page.url()).hash.slice(1)).get("selectionRef");
  assert.notEqual(pinnedAgain,pinned);
  await call("locate",{ids});
  await page.waitForFunction(()=>!location.hash);
  await assert.rejects(call("read",{selectionRef:pinnedAgain}),/引用/);
  await call("locate",{ids:["price"]});
  await chat.click({modifiers:["Shift"]});
  const native=await page.evaluate(()=>({requests:window.requests,copied:window.copied}));
  assert.equal(native.copied,"保留剪贴板");
  assert.equal(native.requests.length,1);
  const [{connected,rect,options}]=native.requests;
  assert(connected&&rect.width>0&&rect.height>0);
  assert.equal(options.omitScreenshot,true);
  const single=refOf(options.initialComment);
  assert.deepEqual(options.metadata,{board:name,selectionRef:single,selectedOnly:true,count:1});
  const price=await call("read",{selectionRef:single});
  assert.deepEqual(price.selected,["price"]);
  assert.equal(price.view.selectionAction,"window");
  await page.evaluate(()=>{window.rejectRequest="denied"});
  await call("locate",{ids});
  await chat.click({modifiers:["Shift"]});
  assert((await page.evaluate(()=>window.copied)).includes("44 项"));
  await page.evaluate(()=>{window.rejectRequest="error"});
  await call("locate",{ids:["price"]});
  await chat.click({modifiers:["Shift"]});
  const latest=refOf(await page.evaluate(()=>window.copied));
  await page.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw Error("denied")}});
  await chat.click({modifiers:["Shift"]});
  const fallback=page.getByLabel("选区引用",{exact:true});
  assert.equal(refOf(await fallback.inputValue()),latest);
  await page.getByRole("button",{name:"关闭",exact:true}).click();
  assert.equal(await raw(),original);
  const current=await call("read",{selectionRef:latest});
  const update={revision:current.revision,selectionRef:latest,intentId:"ref-edit",
    ops:[{op:"update",id:"price",text:"¥28"}]};
  await checkStatus(page,"已保存",true,{click:true});
  assert(await chat.isVisible());
  assert.deepEqual((await call("read")).selected,["price"]);
  assert.equal((await call("read",{selectionRef:latest})).revision,current.revision);
  const after=await call("apply",update);
  assert(after.saved&&after.elements.length===1&&after.elements[0].text==="¥28");
  assert((await call("apply",update)).alreadyCommitted);
  await assert.rejects(call("read",{selectionRef:latest}),/引用/);
  assert.deepEqual((await call("read")).elements.slice(0,44),scoped.elements);
  await page.reload();
  await page.waitForSelector("main canvas");
  await call("locate",{ids:["price"]});
  const old=refOf(await copy());
  await checkStatus(page,"已连接",true,{click:true});
  assert.deepEqual((await call("read",{selectionRef:old})).selected,["price"]);
  assert.equal(refOf(await copy()),old);
  await page.reload();
  await page.waitForSelector("main canvas");
  await call("locate",{ids:["price"]});
  await assert.rejects(call("read",{selectionRef:old}),/引用/);
  const moved=refOf(await copy());
  const surfaceId=(await call("read")).surfaceId;
  await page.goto(`${root}/?board=other&surface=${surfaceId}`);
  await page.waitForSelector("main canvas");
  const other=await call("read",{surfaceId});
  assert.equal(other.board,"other");
  await call("apply",{board:"other",revision:other.revision,ops:[ops.at(-1)]});
  await call("locate",{board:"other",ids:["price"]});
  await assert.rejects(call("read",{surfaceId,selectionRef:moved}),/切换|引用/);
  await assert.rejects(call("read",{board:"other",selectionRef:moved}),/引用/);
  await page.setViewportSize({width:1180,height:820});
  console.log("PASS 44-item and single references, one-click window mark, unmark, Shift annotation, drag, fallback, preview, scoped write, reload and switch");
}
try {
  await Promise.race([once(server.stdout,"data"),once(server,"exit").then(()=>{throw Error("测试服务启动失败")})]);
  browser=await chromium.launch({channel:"chrome",headless:true});
  page=await browser.newPage({viewport:{width:1180,height:820},locale:"zh-CN"});
  await page.addInitScript(()=>Object.defineProperty(navigator,"clipboard",{value:{writeText:async text=>{window.copied=text}}}));
  page.setDefaultTimeout(4200);
  page.on("websocket",connection=>connection.on("framesent",event=>{
    if(JSON.parse(event.payload).scene) saves++;
  }));
  page.on("pageerror",error=>{errors.push(error.message);console.error(error.stack?.slice(0,1000)||error.message)});
  const button=(name,scope=page)=>scope.getByRole("button",{name,exact:true});
  const top=name=>button(name,page.locator(".studio-bar"));
  const panel=name=>button(name,page.locator(".studio-tabs"));
  const field=name=>page.getByLabel(name,{exact:true});
  const action=name=>page.locator(`[data-action="${name}"]`);
  const choose=async name=>{
    await top("全部命令").click();
    await button(name,page.locator(".command-list")).click();
  };
  const confirm=async (result,name=board)=>{
    assert(result.preview?.pending&&result.preview.requiresUserConfirmation);
    await page.locator(".preview-image canvas").waitFor();
    assert.equal((await command("read",{board:name})).revision,result.revision);
    await button("接受修改").click();
    await stable();
    const saved=await command("read",{board:name});
    assert(!saved.preview);
    return saved;
  };
  const direct=async (result,name=board)=>{
    assert(!result.preview&&result.elements.length);
    await stable();
    assert.equal(await page.locator(".preview-box").count(),0);
    const saved=await command("read",{board:name});
    assert(!saved.preview&&saved.view.visible);
    assert.equal(saved.revision,result.revision);
    return saved;
  };
  const open=async()=>{
    await page.goto((await command("open")).url);
    await page.waitForSelector("main canvas");
    await wait(300);
  };
  await checkSelectionChat();
  await checkParallelEdits();
  await checkParallelEdits(true);
  await open();
  await checkHeader();
  assert(await page.locator(".studio-brand img").evaluate(image=>image.naturalWidth>0));
  assert.equal(await page.locator(".studio-panel,.studio-welcome,.assist-toggle,.studio-assist").count(),0);
  assert.equal(await button("AI 协作").count(),0);
  const gridVisible=()=>page.locator("main canvas.excalidraw__canvas.static").evaluate(canvas=>{
    const pixels=canvas.getContext("2d").getImageData(0,0,canvas.width,canvas.height).data;
    let drawn=0;
    for(let index=0;index<pixels.length;index+=4) if(pixels[index]<250&&pixels[index+3]) drawn++;
    return drawn>canvas.width*2;
  });
  assert(await gridVisible());
  await page.locator("main canvas").last().click();
  await page.keyboard.press("Meta+Quote");
  await stable();
  assert(!await gridVisible());
  const noGrid=await read();
  await checkStatus(page,"已保存",true,{click:true});
  assert.equal(await page.locator(".studio-toast").count(),0);
  assert(!await gridVisible());
  assert.equal((await read()).revision,noGrid.revision);
  await open();
  assert(!await gridVisible());
  await checkStatus(page,"已连接",true,{click:true});
  await page.locator("main canvas").last().click();
  await page.keyboard.press("Meta+Quote");
  await stable();
  assert(await gridVisible());
  assert.equal(JSON.parse(await readFile(join(folder,`${board}.excalidraw`),"utf8")).appState.gridModeEnabled,true);
  await shot("grid");
  console.log("PASS clean initial canvas, grid default, native toggle and grid-only persistence");
  const library=await command("library");
  assert.equal(library.components.length,33);
  assert.equal(new Set(library.components.map(item=>item.key)).size,library.components.length);
  const first=await direct(await modify([
    {op:"add",type:"rectangle",id:"alpha",text:"服务 A",x:20,y:100,width:140,height:80,backgroundColor:"#e4e7ff"},
    {op:"add",type:"ellipse",id:"beta",text:"服务 B",x:300,y:20,width:140,height:80},
    {op:"add",type:"rectangle",id:"gamma",text:"数据存储",x:550,y:190,width:140,height:80},
    {op:"add",type:"arrow",id:"link",from:"alpha",to:"beta"}
  ]));
  assert(first.view.contentInView);
  const focused=await command("locate",{ids:["alpha","beta"],selectedOnly:true});
  assert.deepEqual(focused.selected,["alpha","beta"]);
  assert.deepEqual(focused.elements.map(item=>item.id),["alpha","beta"]);
  assert.equal(first.saved,true);
  assert.equal(first.board,board);
  assert(first.surfaceId);
  assert.equal((await command("read",{selectedOnly:true})).elements.length,2);
  await assert.rejects(command("apply",{revision:first.revision,ops:[{op:"delete",id:"gamma"}]}),/版本|变化/);
  await assert.rejects(modify([{op:"update",id:"gamma",x:400}],{selectedOnly:true}),/选区/);
  await assert.rejects(modify([{op:"delete",id:"alpha"}],{selectedOnly:true}),/选区外/);
  const ops=[{op:"update",id:"alpha",text:"服务 A+"},{op:"update",id:"beta",text:"服务 B+"}];
  const inspect=await command("apply",{revision:focused.revision,checkOnly:true,ops:[
    {op:"add",id:"title-one",type:"text",text:"一",x:0,y:0},
    {op:"add",id:"title-two",type:"text",text:"二",x:0,y:0}
  ]});
  assert(inspect.checkOnly&&inspect.layout.issues.some(item=>item.kind==="text-overlap"));
  assert.equal((await read()).revision,focused.revision);
  const proposal=await command("preview",{revision:focused.revision,selectedOnly:true,ops});
  assert(proposal.preview.pending);
  await page.locator(".preview-image canvas").waitFor();
  await button("原图").click();
  await page.locator(".preview-image canvas").waitFor();
  await button("修改后").click();
  assert.equal((await read()).revision,focused.revision);
  await assert.rejects(modify(ops),/预览/);
  await button("放弃").click();
  assert.equal((await read()).revision,focused.revision);
  await command("preview",{revision:focused.revision,selectedOnly:true,ops});
  await page.getByRole("button",{name:/挑选改动/}).click();
  await page.getByText("文字 服务 A → 服务 A+",{exact:true}).waitFor();
  await button("放大查看").click();
  assert(await page.locator(".preview-image").evaluate(panel=>panel.scrollWidth>panel.clientWidth));
  await button("适应窗口").click();
  await page.locator(".preview-ops input").last().uncheck();
  await page.locator(".preview-image canvas").waitFor();
  await shot("preview");
  await button("接受修改").click();
  await stable();
  const partial=await read();
  assert.deepEqual(partial.elements.slice(0,2).map(item=>item.text),["服务 A+","服务 B"]);
  await page.keyboard.press("Meta+z");
  await stable();
  assert.equal((await read()).elements[0].text,"服务 A");
  console.log("PASS preview, compare, partial accept, discard, stale revision, selection scope, undo");

  await command("locate",{ids:["alpha","beta","gamma"]});
  await button("排列与连线").click();
  await button("横向排列").click();
  await stable();
  const row=(await read()).elements;
  assert.equal(new Set(row.slice(0,3).map(item=>item.y)).size,1);
  assert(row[3].from==="alpha"&&row[3].to==="beta");
  await button("选区配色").click();
  await button("松绿").click();
  await stable();
  assert.equal((await read()).elements[0].strokeColor,"#087c69");
  await top("适应画布").click();
  await wait(350);
  await shot("selection");
  await command("locate",{ids:["gamma"]});
  await top("图层").click();
  await action("rename").click();
  await field("图层名称").fill("持久层");
  await action("check").click();
  await stable();
  assert.equal((await read()).elements[2].layerName,"持久层");
  await action("lock").click();
  await stable();
  await assert.rejects(modify([{op:"delete",id:"gamma"}]),/锁定/);
  await action("unlock").click();
  await stable();
  await panel("属性").click();
  await field("宽度").fill("188");
  await action("apply-properties").click();
  await stable();
  assert.equal((await read()).elements.find(item=>item.id==="gamma").width,188);
  await panel("文字").click();
  await field("查找文字").fill("服务");
  await field("替换为").fill("应用");
  await action("select-all").click();
  await action("preview-replace").click();
  await action("replace").click();
  await stable();
  assert.deepEqual((await read()).elements.slice(0,2).map(item=>item.text),["应用 A","应用 B"]);
  await field("查找文字").fill("应用");
  await field("字体").selectOption("Kaiti SC");
  await field("字号").fill("21");
  await action("apply-text").click();
  await stable();
  assert((await read()).elements.slice(0,2).every(item=>item.fontFamily==="Kaiti SC"&&item.fontSize===21));
  await shot("text");
  assert.equal(await page.locator("main .selected-shape-actions:visible").count(),0);
  console.log("PASS layout, connectors, style, layer naming and locks, properties, batch replace and fonts");

  await panel("版本历史").click();
  await button("保存一个版本").click();
  await page.locator(".studio-toast").filter({hasText:"已保存一个版本"}).waitFor();
  await confirm(await command("preview",{revision:(await read()).revision,ops:[{op:"update",id:"gamma",text:"修改后"}]}));
  await page.locator(".studio-history button:not(.soft-button)").first().click();
  await page.locator(".preview-image canvas").waitFor();
  await button("恢复此版本").click();
  await stable();
  assert.equal((await read()).elements.find(item=>item.id==="gamma").text,"数据存储");
  const beforeTools=await command("locate",{ids:["alpha","beta"]});
  await panel("属性").click();
  await page.locator(".style-tools summary").click();
  assert.equal(await page.locator(".assist-swatches button").count(),6);
  assert.equal(await page.locator(".assist-layout button").count(),4);
  await choose("缩放到选区");
  assert.equal((await read()).revision,beforeTools.revision);
  await shot("properties");
  for(const title of ["预览纵向排列","预览湖蓝"]) {
    await button(title).click();
    await page.locator(".preview-image canvas").waitFor();
    assert.equal((await read()).revision,beforeTools.revision);
    await button("放弃").click();
    assert.equal((await read()).revision,beforeTools.revision);
  }
  await field("预览字体").selectOption("Songti SC");
  await page.getByRole("dialog",{name:"字体预览 · 宋体"}).waitFor();
  assert.equal((await read()).revision,beforeTools.revision);
  await button("接受修改").click();
  await stable();
  const fontChange=await read();
  assert(fontChange.elements.slice(0,2).every(item=>item.fontFamily==="Songti SC"));
  assert.deepEqual(fontChange.elements[2],beforeTools.elements[2]);
  await page.keyboard.press("Meta+z");
  await stable();
  assert.deepEqual((await read()).elements,beforeTools.elements);
  await command("locate",{ids:["alpha"]});
  assert(await button("预览网格排列").isDisabled());
  await top("管理画布").click();
  await button("复制本机链接").click();
  assert.equal(await page.evaluate(()=>window.copied),`${root}/?board=${encodeURIComponent(board)}`);
  await choose("复制选区引用");
  assert.match(await page.evaluate(()=>window.copied),/^@画布「交互」· 1 项 #[a-f0-9]{12} $/);
  await page.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw Error("denied")}});
  await choose("复制选区引用");
  assert.match(await field("选区引用").inputValue(),/^@画布「交互」· 1 项 #[a-f0-9]{12} $/);
  await button("关闭",page.locator(".reference-box")).click();
  await command("locate",{ids:["beta"]});
  console.log("PASS layout and color previews, bound font edit, undo, local link and reference fallback");
  await choose("开启对话修改预览");
  assert((await modify([{op:"update",id:"alpha",text:"不应落盘"},{op:"update",id:"beta",text:"另一项"}])).preview.pending);
  await button("放弃").click();
  await choose("关闭对话修改预览");
  const batchBefore=await read();
  const batchRequest={revision:batchBefore.revision,ops,intentId:"one-edit",surfaceId:batchBefore.surfaceId};
  const batchAfter=await direct(await command("apply",batchRequest));
  assert.deepEqual(batchAfter.elements.slice(0,2).map(item=>item.text),["服务 A+","服务 B+"]);
  assert((await command("apply",batchRequest)).alreadyCommitted);
  await assert.rejects(command("apply",{...batchRequest,ops:ops.slice(1)}),/参数不同/);
  await page.keyboard.press("Meta+z");
  await stable();
  assert.deepEqual((await read()).elements,batchBefore.elements);
  console.log("PASS direct batch, replay protection, intent mismatch and one-step undo");
  assert((await modify([{op:"delete",id:"gamma"}])).preview.pending);
  await button("放弃").click();
  assert((await read()).elements.some(item=>item.id==="gamma"));
  await top("全部命令").click();
  await button("暂停跟随视角").waitFor();
  await page.keyboard.press("Escape");
  await page.mouse.move(120,300);
  await page.mouse.wheel(0,60);
  await wait(200);
  await choose("恢复跟随视角");
  await panel("关闭面板").click();
  await page.keyboard.press("Meta+Shift+k");
  await field("搜索命令").fill("明暗");
  await field("搜索命令").press("Enter");
  await page.waitForSelector("html[data-theme=dark]");
  await top("组件库").click();
  await page.locator('[data-favorite="server"]').click();
  await field("搜索组件").fill("服务器");
  await page.locator('[data-component-key="server"]').click();
  await stable();
  await action("save-selection").click();
  await field("组件名称").fill("复用服务");
  await action("save-component").click();
  const custom=page.locator('[data-component-key^="local-"]').first();
  const savedScene=await read();
  const savedCount=savedScene.elements.length;
  const originalParts=savedScene.elements.filter(item=>savedScene.selected.includes(item.id));
  await custom.click();
  await stable();
  const cloned=(await read()).elements;
  assert(cloned.length>savedCount);
  assert.equal(new Set(cloned.map(item=>item.id)).size,cloned.length);
  for(const next of cloned.slice(savedCount)) for(const old of originalParts) {
    assert(old.x+old.width<next.x||next.x+next.width<old.x||old.y+old.height<next.y||next.y+next.height<old.y);
  }
  await open();
  await top("组件库").click();
  assert.equal(await page.locator('[data-favorite="server"]').getAttribute("aria-pressed"),"true");
  await page.locator('[data-library-view="local"]').click();
  await custom.waitFor();
  await page.locator('[data-library-view="all"]').click();
  await page.locator('[data-component-key="database"]').dragTo(page.locator("main"),{targetPosition:{x:435,y:610}});
  await stable();
  const dropped=await command("read",{selectedOnly:true});
  assert(dropped.elements.some(item=>item.text==="数据库"));
  await page.keyboard.press("Meta+z");
  await stable();
  assert.equal((await read()).elements.length,cloned.length);
  const afterUndo=saves;
  await wait(400);
  assert.equal(saves,afterUndo,"撤销后不应持续触发保存");
  await panel("关闭面板").click();
  console.log("PASS history restoration, opt-in review, manual follow pause, commands, custom components");

  const template="架构图";
  await page.goto((await command("open",{board:template})).url);
  await page.waitForSelector("main canvas");
  await wait(300);
  const empty=await command("read",{board:template});
  const addTemplate=options=>command("insert",{board:template,key:"template-web",revision:empty.revision,...options});
  assert((await addTemplate({previewOnly:true})).preview.pending);
  await button("放弃").click();
  assert.equal((await command("read",{board:template})).elements.length,0);
  assert(!(await readdir(folder)).includes(`${template}.excalidraw`));
  const inserted=await direct(await addTemplate(),template);
  assert(inserted.view.contentInView);
  assert((await addTemplate({revision:inserted.revision,previewOnly:true})).preview.pending);
  await button("放弃").click();
  assert.equal(inserted.elements.filter(item=>item.from&&item.to).length,5);
  assert.deepEqual(inserted.selected,[]);
  assert(inserted.elements.some(item=>item.text==="业务数据库"));
  await top("组件库").click();
  await top("适应画布").click();
  await wait(2150);
  await shot("library");
  await panel("关闭面板").click();
  for(const width of [1180,900,720,670,461,460,420,320]) {
    await page.setViewportSize({width,height:730});
    await checkStatus(page,"已保存",true,{sample:[1180,720,320].includes(width)});
    if(width===320) await checkHeaderTab(page);
    await top("适应画布").click();
    await wait(120);
    if(width===420) await shot("narrow");
    await top("图层").click();
    const box=await page.locator(".studio-panel").boundingBox();
    assert(box.x>=0&&box.x+box.width<=width);
    await panel("关闭面板").click();
  }
  const svgBoard="网格画布";
  const svgLink=JSON.parse(execFileSync(process.execPath,["outputs/Canvas/plugin/bridge.mjs","open",svgBoard,'{"showAssist":true}'],
    {env:{...process.env,CANVAS_DIR:folder,CANVAS_PORT:String(port)},encoding:"utf8"}));
  assert.equal(new URL(svgLink.url).searchParams.get("panel"),null);
  await page.goto(`${svgLink.url}&panel=assist`);
  await page.waitForSelector("main canvas");
  assert.equal(await page.locator(".studio-panel").count(),0);
  await top("管理画布").click();
  await page.getByRole("button",{name:/切换明暗外观/}).click();
  await page.waitForSelector("html[data-theme=light]");
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="880" height="640"><rect width="880" height="640" fill="#eef1ed"/><text font-family="Songti SC" x="20" y="70" font-size="45">海上来信</text></svg>';
  const emptyDraft=await command("read",{board:svgBoard});
  const importDraft=options=>command("import",{board:svgBoard,revision:emptyDraft.revision,svg,...options});
  assert((await importDraft({previewOnly:true})).preview.pending);
  await button("放弃").click();
  assert.equal((await command("read",{board:svgBoard})).elements.length,0);
  assert(!(await readdir(folder)).includes(`${svgBoard}.excalidraw`));
  const imported=await direct(await importDraft(),svgBoard);
  assert(imported.view.contentInView);
  assert.equal(imported.elements.length,2);
  assert(!imported.elements.some(item=>item.locked));
  await checkPaper();
  await page.keyboard.press("Meta+z");
  await stable();
  assert.equal((await command("read",{board:svgBoard})).elements.length,0);
  await page.keyboard.press("Meta+Shift+z");
  await stable();
  await page.reload();
  await page.waitForSelector("main canvas");
  await checkPaper();
  const reopenedDraft=await command("read",{board:svgBoard});
  assert(reopenedDraft.view.contentInView);
  assert.deepEqual(reopenedDraft.elements,imported.elements);
  const heading=reopenedDraft.elements.find(item=>item.type==="text");
  const adjusted=await direct(await command("apply",{board:svgBoard,revision:reopenedDraft.revision,
    ops:[{op:"update",id:heading.id,text:"海风来信"}]}),svgBoard);
  assert(adjusted.view.contentInView);
  await checkPaper();
  const appended=await direct(await importDraft({revision:adjusted.revision}),svgBoard);
  assert.equal(appended.elements.length,4);
  assert(!appended.elements.some(item=>item.locked));
  await page.keyboard.press("Meta+z");
  await stable();
  assert.deepEqual((await command("read",{board:svgBoard})).elements,adjusted.elements);
  console.log("PASS SVG direct, undo, redo, reload, single update keeps full view, direct append and undo");
  const background=adjusted.elements[0];
  await top("适应画布").click();
  await checkPaper();
  await page.locator("main canvas").last().click();
  await page.locator(".selection-bar").waitFor();
  assert.deepEqual((await command("read",{board:svgBoard})).selected,[background.id]);
  await button("锁定选区",page.locator(".selection-bar")).click();
  await stable();
  const lockedDraft=await command("read",{board:svgBoard});
  assert.deepEqual(lockedDraft.elements[0],{...background,locked:true});
  const exportedDraft=await command("export",{board:svgBoard});
  const embedded=await readFile(exportedDraft.svg,"utf8");
  assert.match(embedded,/payload-start/);
  const reimported=await direct(await importDraft({revision:lockedDraft.revision,svg:embedded}),svgBoard);
  assert.equal(reimported.elements.length,4);
  assert.deepEqual(reimported.elements.slice(0,2),lockedDraft.elements);
  assert.deepEqual(reimported.elements.slice(2).map(item=>item.type),["rectangle","text"]);
  assert(!reimported.elements.slice(2).some(item=>item.locked));
  await page.keyboard.press("Meta+z");
  await stable();
  await page.reload();
  await page.waitForSelector("main canvas");
  assert.deepEqual((await command("read",{board:svgBoard})).elements,lockedDraft.elements);
  console.log("PASS imported background selectable, manual lock retained, embedded SVG copies unlocked, undo and reopen preserve original lock");
  await choose("属性");
  await page.locator(".style-tools summary").click();
  assert.equal(await field("预览字体").inputValue(),"Songti SC");
  await button("预览松绿").click();
  await button("接受修改").click();
  await stable();
  const recolored=await command("read",{board:svgBoard});
  assert.deepEqual(recolored.elements[0],lockedDraft.elements[0]);
  assert.equal(recolored.elements[1].strokeColor,"#087c69");
  await panel("关闭面板").click();
  await top("适应画布").click();
  for(const width of [1180,900,670,600,500,420,320]) {
    await page.setViewportSize({width,height:730});
    await checkHeader();
    await checkPaper();
    const canvas=await page.locator("main").boundingBox();
    assert.equal(canvas.width,width);
    await page.locator(".excalidraw .App-bottom-bar .App-toolbar-content").waitFor({state:width<730?"visible":"hidden"});
    if([1180,600,320].includes(width)) await shot(`canvas-${width}`);
  }
  console.log("PASS direct open, SVG text, manually locked background and automatic fit at 320–1180 px");
  await top("管理画布").click();
  await field("画布名称").fill("知识问答");
  await button("新建").click();
  await top("组件库").click();
  await page.locator('[data-component-key="template-rag"]').click();
  await stable();
  const knowledge=await command("read",{board:"知识问答"});
  assert.equal(knowledge.elements.filter(item=>item.from&&item.to).length,7);
  const switched=await command("read",{board:svgBoard,surfaceId:adjusted.surfaceId});
  assert.equal(switched.board,"知识问答");
  assert.equal(switched.revision,knowledge.revision);
  await assert.rejects(command("apply",{board:svgBoard,surfaceId:adjusted.surfaceId,revision:adjusted.revision,
    ops:[{op:"update",id:heading.id,text:"旧任务"}]}),/切换画布/);
  await assert.rejects(command("apply",{board:knowledge.board,revision:adjusted.revision,
    ops:[{op:"update",id:heading.id,text:"错误的窗口"}]}),/变化/);
  console.log("PASS conversation window follows manual board switches, stale target and foreign revision rejected");
  await command("locate",{board:"知识问答",ids:[knowledge.elements.find(item=>item.text==="智能回答").id]});
  const renamed=await command("apply",{board:"知识问答",selectedOnly:true,revision:(await command("read",{board:"知识问答"})).revision,
    ops:[{op:"update",id:knowledge.elements.find(item=>item.text==="智能回答").id,text:"回复内容"}]});
  assert.equal(renamed.elements.length,1);
  assert.equal(renamed.elements[0].text,"回复内容");
  await page.reload();
  await page.waitForSelector("main canvas");
  await page.setViewportSize({width:1120,height:780});
  await wait(250);
  await top("适应画布").click();
  await shot("knowledge");
  console.log("PASS component spacing, drag-drop and undo, new board, one-click template, selected-only output");
  const sampleBoard="完整组件测试";
  await page.goto((await command("open",{board:sampleBoard})).url);
  await page.waitForSelector("main canvas");
  let samples=await command("read",{board:sampleBoard});
  const groupIds=new Set();
  for(const [index,component] of library.components.entries()) {
    const previous=samples.elements.length;
    const template=component.key.startsWith("template-");
    const point=template?{x:460,y:1200+(index-30)*450}:{x:(index%6)*184,y:Math.floor(index/6)*180};
    samples=await command("insert",{board:sampleBoard,key:component.key,...point,revision:samples.revision});
    const parts=samples.elements.slice(previous);
    assert(parts.length>1,component.key);
    const partIds=new Set(parts.map(item=>item.id));
    const groups=new Set(parts.flatMap(item=>item.groupIds||[]));
    assert(groups.size>0);
    for(const group of groups) {
      assert(!groupIds.has(group));
      groupIds.add(group);
    }
    for(const item of parts) {
      assert([item.x,item.y,item.width,item.height].every(Number.isFinite));
      if(item.from||item.to) assert(partIds.has(item.from)&&partIds.has(item.to));
    }
    if(!template) assert(parts.some(item=>item.text===component.name),component.key);
  }
  assert.equal(new Set(samples.elements.map(item=>item.id)).size,samples.elements.length);
  assert.equal(samples.elements.filter(item=>item.from&&item.to).length,17);
  assert.equal((await readdir(join(folder,".versions",sampleBoard))).length,12);
  const reopened=(await command("open",{board:sampleBoard})).url;
  await page.goto(reopened);
  await page.waitForSelector("main canvas");
  const restored=await command("read",{board:sampleBoard});
  assert.deepEqual(restored.elements.map(item=>item.id),samples.elements.map(item=>item.id));
  assert.equal(restored.elements.filter(item=>item.from&&item.to).length,17);
  await top("适应画布").click();
  await shot("catalog");
  console.log(`PASS all 33 insertions, ${restored.elements.length} objects, 17 bound arrows, 12 snapshots, reload`);
  const sharedBoard="窗口切换";
  const shared=async(action,params={})=>{
    const request={jsonrpc:"2.0",id:1,method:"tools/call",params:{name:`canvas_${action}`,arguments:{board:sharedBoard,...params}}};
    const response=promisify(execFile)(process.execPath,["outputs/Canvas/plugin/bridge.mjs"],{
      env:{HOME:folder,CANVAS_DIR:folder,CANVAS_PORT:String(port)},encoding:"utf8",timeout:30000
    });
    response.child.stdin.end(JSON.stringify(request)+"\n");
    const {result}=JSON.parse((await response).stdout);
    const text=result.content[0].text;
    if(result.isError) throw Error(text);
    return JSON.parse(text);
  };
  const diskTitle=async()=>JSON.parse(await readFile(join(folder,`${sharedBoard}.excalidraw`),"utf8")).elements.find(item=>item.id==="title").text;
  const legacy=new WebSocket(`ws://127.0.0.1:${port}/live?board=${encodeURIComponent(sharedBoard)}`,{origin:root});
  const [initial]=await once(legacy,"message");
  assert.equal(JSON.parse(initial).writer,false);
  const metadata=await shared("open");
  assert.equal(metadata.connected,false);
  const sharedUrl=metadata.url;
  assert.equal(new URL(sharedUrl).searchParams.get("v"),"2.4.10");
  const reader=await browser.newPage({viewport:{width:320,height:720},locale:"zh-CN"});
  reader.setDefaultTimeout(4500);
  reader.on("pageerror",error=>errors.push(error.message));
  try {
    const handshake=Promise.withResolvers();
    await reader.routeWebSocket(url=>url.pathname==="/live",channel=>{
      handshake.promise.then(()=>channel.send(initial.toString()));
    });
    await reader.goto(sharedUrl);
    await checkStatus(reader,"连接中",false);
    handshake.resolve();
    await reader.waitForSelector("main canvas");
    await checkStatus(reader,"只读",false,{click:true});
    assert.equal(await button("在此编辑",reader).count(),0);
  } finally {await reader.close()}
  await page.goto(sharedUrl);
  await page.waitForSelector("main canvas");
  await checkStatus(page,"已连接",true,{click:true});
  const starting=await direct(await shared("apply",{revision:(await shared("read")).revision,
    ops:[{op:"add",type:"text",text:"初稿",fontSize:36,x:50,y:70,id:"title"}]}),sharedBoard);
  await checkHeaderTab(page);
  await checkStatus(page,"已保存",true,{click:true});
  const unchanged=await shared("read");
  assert.equal(unchanged.revision,starting.revision);
  assert.deepEqual(unchanged.elements,starting.elements);
  assert.deepEqual(unchanged.selected,starting.selected);
  assert(await page.locator('header.studio-bar button[aria-label="导出 SVG"]').isEnabled());
  assert(await gridVisible());
  assert.equal(await diskTitle(),"初稿");
  console.log("PASS clear header beside board name, legacy read-only warning, hover, Escape, Tab navigation and MCP edits");
  const mirror=await browser.newPage({viewport:{width:320,height:720},locale:"zh-CN"});
  mirror.setDefaultTimeout(4500);
  mirror.on("pageerror",error=>errors.push(error.message));
  await mirror.addInitScript(()=>Object.defineProperty(navigator,"clipboard",{value:{writeText:async text=>{window.copied=text}}}));
  await mirror.goto(sharedUrl);
  await mirror.waitForSelector("main canvas");
  await checkStatus(mirror,"已连接",true);
  const secondId=new URL(mirror.url()).searchParams.get("surface");
  assert(secondId&&secondId!==metadata.surfaceId);
  const second=(action,params={})=>shared(action,{surfaceId:secondId,...params});
  assert.equal((await second("read")).connectedWindows,2);
  assert.equal((await shared("read")).surfaceId,metadata.surfaceId);
  assert.equal(await button("在此编辑",mirror).count(),0);
  const pending=await shared("preview",{revision:starting.revision,ops:[{op:"update",id:"title",text:"取消预览"}]});
  assert(pending.preview.pending);
  assert((await shared("read")).preview.pending);
  await checkStatus(mirror,"已连接",true,{click:true});
  assert.equal((await shared("read")).elements[0].text,"初稿");
  await mirror.locator(".studio-bar").getByRole("button",{name:"适应画布"}).click();
  await wait(200);
  await mirror.locator("main canvas").last().dblclick();
  const editingBox=mirror.locator("textarea[data-type=wysiwyg]");
  assert.equal(await editingBox.inputValue(),"初稿");
  await editingBox.fill("浏览器改字");
  assert((await second("read")).editing);
  await editingBox.press("Escape");
  await waitStatus(mirror,"已保存");
  await page.locator(".preview-box").waitFor({state:"detached"});
  await page.locator(".studio-toast").filter({hasText:"旧预览已取消"}).waitFor();
  await mirror.getByRole("button",{name:"适应画布",exact:true}).click();
  await mirror.locator("main canvas").last().click();
  const manual=await second("read");
  assert.equal(manual.elements[0].text,"浏览器改字");
  assert(manual.recentManual.some(item=>item.id==="title"&&item.fields.includes("text")));
  assert.deepEqual(manual.selected,["title"]);
  assert.deepEqual((await shared("read")).selected,[]);
  await button("复制选区引用",mirror).click();
  const selectionRef=(await mirror.evaluate(()=>window.copied)).trim().split("#")[1];
  await checkStatus(mirror,"已保存",true,{click:true});
  assert.deepEqual((await second("read")).selected,manual.selected);
  assert.equal((await shared("read",{selectionRef})).surfaceId,secondId);
  await assert.rejects(shared("read",{selectionRef,surfaceId:metadata.surfaceId}),/窗口|失效/);
  assert.equal(await diskTitle(),"浏览器改字");
  await assert.rejects(shared("apply",{revision:starting.revision,ops:[{op:"delete",id:"title"}]}),/变化/);
  const remote=await second("preview",{revision:manual.revision,selectedOnly:true,ops:[{op:"update",id:"title",text:"对话改字"}]});
  assert(remote.preview.pending);
  await mirror.locator(".preview-image canvas").waitFor();
  assert.equal(await page.locator(".preview-box").count(),0);
  assert.equal(await diskTitle(),"浏览器改字");
  await button("接受修改",mirror).click();
  await wait(320);
  await waitStatus(mirror,"已保存");
  await top("图层").click();
  await page.locator(".ci-inspector").getByText("对话改字",{exact:true}).first().waitFor();
  assert.equal(await diskTitle(),"对话改字");
  assert.equal((await shared("read")).elements[0].text,"对话改字");
  await top("图层").click();
  await waitStatus(page,"已保存");
  await page.keyboard.press("Meta+z");
  await wait(350);
  assert.equal((await shared("read")).elements[0].text,"对话改字");
  await top("适应画布").click();
  await page.locator("main canvas").last().dblclick();
  const returned=page.locator("textarea[data-type=wysiwyg]");
  assert.equal(await returned.inputValue(),"对话改字");
  await returned.fill("右栏回改");
  await returned.press("Escape");
  await stable();
  assert.equal((await shared("read")).elements[0].text,"右栏回改");
  await button("图层",mirror.locator(".studio-bar")).click();
  await mirror.locator(".ci-inspector").getByText("右栏回改",{exact:true}).first().waitFor();
  await button("图层",mirror.locator(".studio-bar")).click();
  for(const scope of [page,mirror]) await checkStatus(scope,"已保存",true,{click:true});
  await waitStatus(page,"已保存");
  const peerUpdate=await second("apply",{revision:(await second("read")).revision,ops:[{op:"update",id:"title",strokeColor:"#125436"}]});
  assert(peerUpdate.saved);
  await wait(220);
  const synced=await shared("read");
  assert.equal(synced.elements[0].strokeColor,"#125436");
  assert.equal(synced.connectedWindows,2);
  assert(synced.saved);
  await top("适应画布").click();
  await page.locator("main canvas").last().dblclick();
  await returned.fill("保留这份草稿");
  const firstEdit=await second("apply",{revision:(await second("read")).revision,ops:[{op:"update",id:"title",text:"另一处输入"}]});
  assert(firstEdit.saved);
  await wait(260);
  assert.equal(await returned.inputValue(),"保留这份草稿");
  await returned.press("Escape");
  await button("查看副本").waitFor();
  const copies=(await readdir(folder)).filter(file=>file.startsWith(`${sharedBoard}-冲突-`)&&file.endsWith(".excalidraw"));
  assert.equal(copies.length,1);
  const copyScene=JSON.parse(await readFile(join(folder,copies[0]),"utf8"));
  assert.equal(copyScene.elements[0].text,"保留这份草稿");
  assert.equal(await diskTitle(),"另一处输入");
  assert.equal((await shared("read")).elements[0].text,"另一处输入");
  await button("关闭副本提示").click();
  await shared("apply",{revision:(await shared("read")).revision,ops:[{op:"update",id:"title",text:"右栏回改"}]});
  await mirror.close();
  await waitStatus(page,"已保存");
  assert.equal((await shared("read")).elements[0].text,"右栏回改");
  legacy.close();
  await page.reload();
  await page.waitForSelector("main canvas");
  await checkStatus(page,"已连接",true);
  assert.equal(await diskTitle(),"右栏回改");
  assert.equal((await shared("read")).elements[0].text,"右栏回改");
  console.log("PASS browser edit → MCP read and selected-only proposal → accept → mirror → edit back → MCP read and disk reload");
  console.log("PASS two writers after header clicks, separate selections, routed references, stale preview, undo isolation, preserved text conflict and reload");
  const moveTitle=async position=>{
    const current=await shared("read");
    await direct(await shared("apply",{revision:current.revision,reposition:true,ops:[{op:"update",id:"title",x:position}]}),sharedBoard);
    const marker=await page.locator(".flash-layer .changed").first().boundingBox();
    const canvas=await page.locator("main").boundingBox();
    return marker.x+marker.width/2-canvas.x-canvas.width/2;
  };
  assert(Math.abs(await moveTitle(4000))<5);
  await page.mouse.move(450,300);
  await page.mouse.wheel(0,80);
  await wait(200);
  assert(Math.abs(await moveTitle(-4000))>500);
  await choose("恢复跟随视角");
  assert(Math.abs(await moveTitle(6000))<5);
  console.log("PASS follow actual changed bounds, manual pan protection and resume");
  const fragmentBoard="渐变源文字";
  const fragment=(action,extra)=>command(action,{board:fragmentBoard,...extra});
  await page.goto((await fragment("open")).url);
  await page.waitForSelector("main canvas");
  const importedFragment=await fragment("import",{revision:(await fragment("read")).revision,
    svg:`<svg xmlns="http://www.w3.org/2000/svg" width="480" height="140">
      <defs><linearGradient id="paint"><stop stop-color="#326b47"/><stop offset="1" stop-color="#fe8b42"/></linearGradient></defs>
      <text x="40" y="85" fill="url(#paint)" font-size="38">山野咖啡</text></svg>`});
  assert.equal(importedFragment.elements[0].svgSourceText,"山野咖啡");
  await page.locator("main canvas").last().dblclick();
  const sourceInput=field("SVG 文字");
  await sourceInput.fill("山野手冲咖啡");
  await sourceInput.press("Enter");
  await sourceInput.waitFor({state:"hidden"});
  await stable();
  const editedFragment=await fragment("read");
  assert.equal(editedFragment.elements[0].svgSourceText,"山野手冲咖啡");
  assert(editedFragment.recentManual.some(item=>item.fields.includes("text")));
  await page.keyboard.press("Meta+z");
  await stable();
  assert.equal((await fragment("read")).elements[0].svgSourceText,"山野咖啡");
  await page.reload();
  await page.waitForSelector("main canvas");
  assert.equal((await fragment("read")).elements[0].svgSourceText,"山野咖啡");
  console.log("PASS gradient SVG text double click, edit, undo and reopen");

  const recoveryBoard="写入保护";
  const recover=(action,extra)=>command(action,{board:recoveryBoard,...extra});
  const recoveryDisk=async()=>JSON.parse(await readFile(join(folder,`${recoveryBoard}.excalidraw`),"utf8"));
  let fault="",submissions=0,disconnectOnce;
  await page.routeWebSocket(url=>url.pathname==="/live"&&url.searchParams.get("board")===recoveryBoard,channel=>{
    const peer=channel.connectToServer();
    disconnectOnce=()=>Promise.all([channel.close(),peer.close()]);
    channel.onMessage(data=>{
      const message=JSON.parse(data);
      if(message.scene) submissions++;
      if(fault==="expired"&&message.type==="stage") {
        fault="";
        return peer.send(JSON.stringify({...message,id:"expired"}));
      }
      if(fault==="manual"&&message.scene&&!message.id) {
        fault="";
        return disconnectOnce();
      }
      peer.send(data);
    });
    peer.onMessage(data=>{
      if(fault==="ack"&&JSON.parse(data).type==="saved") {
        fault="";
        return disconnectOnce();
      }
      channel.send(data);
    });
  });
  await page.goto((await recover("open")).url);
  await page.waitForSelector("main canvas");
  const pathOps=[
    {op:"add",id:"left",type:"rectangle",x:0,y:0,width:100,height:80},
    {op:"add",id:"middle",type:"rectangle",x:200,y:0,width:100,height:80},
    {op:"add",id:"right",type:"rectangle",x:400,y:0,width:100,height:80},
    {op:"add",id:"path",type:"arrow",from:"left",to:"right"}
  ];
  const routed=await recover("apply",{revision:(await recover("read")).revision,ops:pathOps});
  assert(routed.layout?.repairs.some(item=>item.kind==="reroute-arrow"));
  assert(routed.elements.find(item=>item.id==="path").points.length>2);
  assert.equal(submissions,1);
  fault="expired";
  const retryRequest={revision:routed.revision,intentId:"change-middle",ops:[{op:"update",id:"middle",text:"已写入"}]};
  await assert.rejects(recover("apply",retryRequest),/过期/);
  assert.deepEqual((await recover("read")).elements,routed.elements);
  await wait(260);
  assert.equal(submissions,2);
  assert(!(await recoveryDisk()).elements.some(item=>item.text==="已写入"));
  fault="ack";
  await assert.rejects(recover("apply",retryRequest),/断开/);
  await waitStatus(page,"重连中",false);
  await waitStatus(page,"已连接");
  assert.equal((await recover("read")).elements.find(item=>item.id==="middle").text,"已写入");
  assert((await recover("apply",retryRequest)).alreadyCommitted);
  assert.equal(submissions,3);
  const latest=await recover("read");
  await recover("apply",{revision:latest.revision,ops:[{op:"update",id:"left",strokeColor:"#2563eb"}]});
  await page.locator("main canvas").last().click();
  fault="manual";
  await page.keyboard.press("Meta+Quote");
  await waitStatus(page,"未保存",false);
  await stable();
  assert.equal(submissions,6);
  assert.equal((await recoveryDisk()).appState.gridModeEnabled,false);
  assert((await recover("read")).saved);
  console.log("PASS real bound arrow reroute, expired write rejection, dropped ACK, idempotent retry and manual reconnect");
  const interrupted="断线时保留未保存的修改";
  let disconnect,held,reconnect;
  await page.routeWebSocket(url=>url.pathname==="/live"&&url.searchParams.get("board")===interrupted,channel=>{
    const peer=channel.connectToServer();
    disconnect=()=>{
      reconnect=Promise.withResolvers();
      return Promise.all([channel.close(),peer.close()]);
    };
    peer.onMessage(async data=>{
      if(reconnect&&JSON.parse(data).type==="init") await reconnect.promise;
      channel.send(data);
    });
    channel.onMessage(data=>{
      if(JSON.parse(data).scene) held=true;
      else peer.send(data);
    });
  });
  await page.setViewportSize({width:320,height:680});
  await page.goto((await command("open",{board:interrupted})).url);
  await page.waitForSelector("main canvas");
  await checkStatus(page,"已连接",true);
  await disconnect();
  await checkStatus(page,"重连中",false);
  reconnect.resolve();
  await checkStatus(page,"已连接",true,{click:true});
  await page.locator("main canvas").last().click();
  await page.keyboard.press("Meta+Quote");
  for(let tick=0;!held&&tick<40;tick++) await wait(50);
  assert(held);
  await checkStatus(page,"保存中",true,{click:true});
  assert(!await gridVisible());
  await disconnect();
  await checkStatus(page,"未保存",false);
  reconnect.resolve();
  await page.locator(".studio-toast").filter({hasText:"断线时有本地修改"}).waitFor();
  await checkStatus(page,"未保存",true);
  assert(!await gridVisible());
  assert(!(await readdir(folder)).includes(`${interrupted}.excalidraw`));
  console.log("PASS narrow reconnect and unsaved warnings, save in flight and protection after interrupted save");
  assert((await readdir(join(folder,".versions",board))).length>0);
  const persisted=JSON.parse(await readFile(join(folder,`${board}.excalidraw`),"utf8"));
  assert(!persisted.elements.some(item=>item.text==="不应落盘"));
  assert.deepEqual(errors,[]);
  console.log(`PASS ${library.components.length} built-ins, template labels, arrow bindings, dark mode, 320–1180 px`);
} catch(error) {
  if(page) {
    await shot("failure");
    console.error("Studio:",await page.locator(".studio-toast").textContent({timeout:100}).catch(()=>""));
  }
  throw error;
} finally {
  await browser?.close();
  if(server.exitCode===null&&!server.signalCode) {
    server.kill();
    await once(server,"exit");
  }
  if(screenshots) console.log(folder);
  else await rm(folder,{recursive:true,force:true});
}
