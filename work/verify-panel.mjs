import assert from "node:assert/strict";
import {execFileSync,spawn} from "node:child_process";
import {once} from "node:events";
import {copyFile,cp,mkdtemp,readFile,rm,stat,symlink,writeFile} from "node:fs/promises";
import {createServer} from "node:net";
import {createServer as createHttpServer} from "node:http";
import {join,resolve} from "node:path";
import {createInterface} from "node:readline";
import {chromium} from "../outputs/Canvas/node_modules/playwright-core/index.mjs";
import {WebSocket} from "../outputs/Canvas/node_modules/ws/wrapper.mjs";
import {DraftReferences,selectionStatus,attachmentRecord} from "../outputs/Canvas/src/references.js";
import {attachmentStore} from "../outputs/Canvas/plugin/attachments.mjs";

const previous=process.argv[2]?.match(/^--previous=(.+)$/)?.[1];
assert(process.argv.length===2||previous&&process.argv.length===3);
const plugin=resolve("outputs/Canvas/plugin");
const previousDist=previous&&resolve(previous,"dist");
if(previousDist) {
  const identity=JSON.parse(await readFile(join(plugin,"dist/build.json"),"utf8"));
  const prior=JSON.parse(await readFile(join(previousDist,"build.json"),"utf8"));
  assert(identity.compatibleServers.some(item=>item.version===prior.version&&item.build===prior.build));
  const original=await readFile(join(previousDist,"server.cjs"),"utf8");
  const current=await readFile(join(plugin,"dist/server.cjs"),"utf8");
  const expected=original.replace(prior.build,identity.build).replace(prior.version,identity.version)
    .replace(`webOrigin = "'none'", subscribe)`, `webOrigin = "'none'", subscribe, pluginInfo)`)
    .replace(`const version = subscribe || false ? "2.1.0" : "${identity.version}";`,
      `const version = pluginInfo?.version ?? (false ? "2.1.0" : "${identity.version}");`)
    .replace("parentOrigin: subscribe ? webOrigin : null, build,", "parentOrigin: subscribe ? webOrigin : null, pluginInfo, build,");
  assert(expected===current,"服务程序存在版本标识及 DSH 插件信息以外的差异，不能直接复用");
}
const directory=await mkdtemp(resolve("work/tmp-panel-"));
if(previousDist) {
  await cp(join(plugin,"dist"),join(directory,"dist"),{recursive:true});
  await copyFile(join(plugin,"index.html"),join(directory,"index.html"));
  await copyFile(join(previousDist,"server.cjs"),join(directory,"dist/server.cjs"));
}
const probe=createServer().listen(0,"127.0.0.1");
await once(probe,"listening");
const port=probe.address().port;
probe.close();
await once(probe,"close");
const base=`http://127.0.0.1:${port}`;
const pages=[];
async function servePage(html,headers={}) {
  const service=createHttpServer((request,response)=>{
    response.writeHead(200,{"content-type":"text/html;charset=utf-8",...headers});
    response.end(html);
  }).listen(0,"127.0.0.1");
  pages.push(service);
  await once(service,"listening");
  return `http://127.0.0.1:${service.address().port}`;
}
const host=await servePage('<form id="chat"><textarea>已经写好的修改要求</textarea><div id="chips"></div></form><form id="other"><textarea>另一条草稿</textarea></form>');
let sandbox;
const env={HOME:directory,CANVAS_DIR:directory,CANVAS_PORT:String(port)};
const startServer=()=>spawn(process.execPath,[join(previousDist?directory:plugin,"dist/server.cjs")],{env,stdio:["ignore","pipe","inherit"]});
let server=startServer();
const board="选区草稿";
const errors=[];
let browser;
function rpc(method,params={}) {
  const packet=JSON.parse(execFileSync(process.execPath,["outputs/Canvas/plugin/bridge.mjs"],{env,timeout:20000,
    input:JSON.stringify({jsonrpc:"2.0",method,id:1,params})+"\n",encoding:"utf8"}));
  assert(!packet.error,packet.error?.message);
  return packet.result;
}
function tool(name,values={}) {
  const result=rpc("tools/call",{name,arguments:{board,...values}});
  if(result.isError) throw Error(result.content[0].text);
  return result;
}
const command=(action,values)=>JSON.parse(tool(`canvas_${action}`,values).content[0].text);
async function rejectSocket(address,protocols) {
  const socket=new WebSocket(address,protocols,{origin:sandbox,handshakeTimeout:1500});
  const accepted=await new Promise(resolve=>{
    socket.on("error",()=>resolve(false));
    socket.on("open",()=>resolve(true));
  });
  socket.terminate();
  assert(!accepted,"未授权的面板连接必须拒绝");
}

async function mount(opening,mode="draft",slow=false) {
  const page=await browser.newPage({viewport:{width:780,height:820},locale:"zh-CN"});
  page.setDefaultTimeout(6500);
  page.on("console",message=>{if(message.type()==="error") console.error(message.text().slice(0,210))});
  page.on("requestfailed",request=>console.error(new URL(request.url()).pathname,request.failure()?.errorText));
  page.on("pageerror",error=>errors.push(error.message));
  await page.exposeFunction("resource",uri=>rpc("resources/read",{uri}));
  await page.route("**/*",route=>[host,sandbox,base].includes(new URL(route.request().url()).origin)?route.continue():route.abort());
  const assets=Promise.withResolvers();
  if(slow) await page.route(`${base}/dist/editor.*`,async route=>{
    await assets.promise;
    await route.continue();
  });
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,"clipboard",{value:{writeText:async text=>{window.copied=text}}});
    document.oai={annotation:{request(){throw Error("不应打开批注")}}};
    window.WebSocket=class extends WebSocket {
      constructor(...args) {
        super(...args);
        window.testConnection=this;
      }
    };
  });
  await page.goto(host);
  await page.evaluate(({opening,mode,sandbox})=>{
    window.messages=[];
    window.updates=[];
    window.replies=[];
    window.active="chat";
    window.handshakes=[];
    const draft=["draft","both","noText","standard","legacy"].includes(mode);
    window.registrations=0;
    const context=["context","both"].includes(mode);
    const panel=document.createElement("iframe");
    panel.style.cssText="width:720px;height:720px";
    panel.allow="loopback-network; clipboard-write";
    panel.src=sandbox;
    const notify=value=>panel.contentWindow.postMessage({jsonrpc:"2.0",method:"ui/notifications/host-context-changed",
      params:{"openai/modelContext":value}},sandbox);
    window.notifyContext=notify;
    window.clearContext=()=>{
      document.querySelectorAll("#chips [data-context]").forEach(item=>item.remove());
      notify(null);
    };
    addEventListener("message",async event=>{
      if(event.source!==panel.contentWindow||event.origin!==sandbox) return;
      const {id,method,params}=event.data;
      const reply=packet=>event.source.postMessage({jsonrpc:"2.0",id,...packet},sandbox);
      if(method==="ui/initialize") {
        window.handshakes.push(method);
        if(mode==="legacy") reply({method:"ui/notifications/tool-result",params:opening});
        reply({result:{protocolVersion:params.protocolVersion,hostCapabilities:{message:mode==="noText"?{image:{}}:{text:{}},serverResources:{},
          updateModelContext:context||mode==="untracked"?{text:{}}:undefined,
          experimental:{"openai/modelContext":context?{}:undefined,"openai/message":mode==="standard"||mode==="context"?{}:
            mode==="deniedDraft"?{draft:false}:draft?{draft:{}}:undefined}}}});
      } else if(method==="ui/notifications/initialized") {
        window.handshakes.push(method);
        if(opening&&mode!=="legacy") reply({method:"ui/notifications/tool-result",params:opening});
      } else if(method==="resources/read") {
        if(mode==="legacy"&&params.uri.startsWith("canvas://selection/")) {
          window.registrations++;
          return reply({error:{code:-32002,message:"未知画布资源"}});
        }
        const result=await window.resource(params.uri);
        if(mode==="legacy") {
          const access=JSON.parse(result.contents[0].text);
          delete access.bridgeVersion;
          result.contents[0].text=JSON.stringify(access);
        }
        reply({result});
      } else if(method==="ui/message"||method==="ui/update-model-context") {
        const update=method==="ui/update-model-context";
        if(update) {
          if(!context) throw Error("宿主未声明带回执的选区引用能力");
          window.updates.push(params);
        } else {
          const options=params._meta?.["openai/message"];
          if(!draft||options?.send!==false||options.target!=="active") throw Error("禁止发送或新建会话");
          window.messages.push(params);
        }
        if(window.active!=="chat") return reply({result:{ok:false}});
        if(window.deny) return reply({error:{code:-32601,message:"unsupported"}});
        if(window.pause) {window.replies.push(reply);return}
        if(window.noReceipt) return reply({result:{}});
        const composer=document.getElementById(window.active);
        const chips=composer.querySelector("#chips");
        if(update) chips.querySelectorAll("[data-context]").forEach(item=>item.remove());
        const updateId=crypto.randomUUID();
        for(const block of params.content) {
          if(block._meta?.["openai/title"]) {
            const item=document.createElement("div");
            if(update) {
              item.dataset.context=updateId;
              item.block=block;
            }
            const chip=document.createElement("span");
            chip.textContent=block._meta["openai/title"];
            const remove=document.createElement("button");
            remove.type="button";
            remove.textContent="×";
            remove.setAttribute("aria-label","移除选区");
            remove.onclick=()=>{
              item.remove();
              if(update) {
                const content=Array.from(chips.querySelectorAll("[data-context]"),item=>item.block);
                notify(content.length?{updateId:crypto.randomUUID(),content}:null);
              }
            };
            item.append(chip,remove);
            chips.append(item);
          } else composer.querySelector("textarea").value+=block.text;
        }
        if(update&&window.echo) notify({updateId,content:params.content});
        reply({result:update&&params.content.length?{_meta:{"openai/modelContext":{updateId}}}:{}});
      } else throw Error(`意外调用 ${method}`);
    });
    document.body.append(panel);
  },{opening,mode,sandbox});
  const frame=page.frameLocator("iframe");
  if(slow) {
    try {
      await page.waitForFunction(()=>window.handshakes.includes("ui/notifications/initialized"),null,{timeout:4500});
      await page.waitForTimeout(5200);
      assert.equal(await frame.locator("main canvas").count(),0);
      assert.equal(await page.evaluate(()=>window.messages.length+window.updates.length),0);
    } finally {assets.resolve()}
  }
  if(!opening||opening.isError) {
    await frame.getByText("面板未连接，请在当前会话重新打开画布。",{exact:true}).waitFor({timeout:13500});
    assert.equal(await page.evaluate(()=>window.messages.length),0);
    await page.close();
    return;
  }
  try {await frame.locator("main canvas").first().waitFor()}
  catch(error) {
    console.error(errors,await frame.locator("body").innerText());
    throw error;
  }
  assert.deepEqual(await page.evaluate(()=>window.handshakes),["ui/initialize","ui/notifications/initialized"]);
  if(slow) console.log("PASS single handshake and early tool result with editor assets blocked for over 5 seconds");
  return {page,frame,chat:frame.locator(".selection-chat")};
}

async function checkContext(mode,ids) {
  const opening=tool("canvas_open");
  const {surfaceId}=opening.structuredContent;
  const {page,frame,chat}=await mount(opening,mode);
  await page.evaluate(()=>{window.echo=true});
  const chips=page.locator("#chips span");
  const input=page.locator("#chat textarea");
  const remove=page.getByRole("button",{name:"移除选区"});
  const state=command("read",{surfaceId});
  assert.equal(state.view.surface,"panel");
  assert.equal(state.view.selectionAction,"context");
  assert.equal(state.view.multipleSelections,true);
  assert.equal(state.view.panelVersion,"2.4.10");
  assert.equal(await page.evaluate(()=>window.updates.length),0);
  command("locate",{surfaceId,ids});
  assert.equal(await chat.getAttribute("aria-label"),"加入对话");
  await input.focus();
  await input.evaluate(field=>field.setSelectionRange(field.value.length,field.value.length));
  await chat.dblclick();
  await frame.getByText("已加入当前草稿 · 22 项",{exact:true}).waitFor();
  const updates=await page.evaluate(()=>window.updates);
  assert.equal(updates.length,1);
  assert.equal(updates[0].content.length,1);
  assert.deepEqual(updates[0].content[0].annotations.audience,["user","assistant"]);
  assert.deepEqual(updates[0].content[0]._meta["openai/group"],{title:"选区草稿 · 22 项"});
  assert(!updates[0].content[0]._meta["openai/description"].includes("#"));
  assert.equal(await chips.innerText(),"选区草稿 · 22 项");
  assert.equal(await input.inputValue(),"已经写好的修改要求");
  const selectionRef=updates[0].content[0].text.trim().split("#")[1];
  const scoped=command("read",{selectionRef,surfaceId});
  assert.deepEqual(scoped.selected,[...ids].sort());
  assert.equal(scoped.markedSelection,undefined);
  assert.deepEqual(scoped.view.selectionRequest,{status:"accepted",count:22});
  await input.focus();
  assert(await input.evaluate(field=>field.selectionStart===field.value.length&&field.selectionEnd===field.value.length));
  await page.keyboard.insertText("，只改颜色");
  await remove.click();
  assert.equal(await chips.count(),0);
  await chat.click();
  await chips.waitFor();
  assert.equal(await chips.innerText(),"选区草稿 · 22 项");
  assert.equal(await input.inputValue(),"已经写好的修改要求，只改颜色");
  await chat.click();
  await page.waitForFunction(()=>window.updates.length===3);
  assert.equal(await chips.count(),1);
  command("locate",{surfaceId,ids:["node-22"]});
  assert.equal(await chips.innerText(),"选区草稿 · 22 项");
  assert.equal(await page.evaluate(()=>window.updates.length),3);
  const first=await page.evaluate(()=>window.updates.at(-1).content[0]);
  const firstRef=first.text.trim().split("#")[1];
  assert.deepEqual(command("read",{surfaceId,selectionRef:firstRef}).selected,scoped.selected);
  assert.deepEqual(command("read",{surfaceId}).selected,["node-22"]);
  await chat.click();
  await page.waitForFunction(()=>window.updates.length===4);
  assert.deepEqual(await chips.allTextContents(),["选区草稿 · 22 项","选区草稿 · 1 项"]);
  const pair=await page.evaluate(()=>window.updates.at(-1).content);
  assert.equal(pair.length,2);
  assert.match(firstRef,/^[a-f0-9]{24}$/);
  assert.deepEqual(pair[0],first);
  assert.deepEqual(command("read",{surfaceId,selectionRef:firstRef}).selected,scoped.selected);
  const secondRef=pair[1].text.trim().split("#")[1];
  assert.deepEqual(command("read",{surfaceId,selectionRef:secondRef}).selected,["node-22"]);
  await remove.first().click();
  assert.equal(await chips.innerText(),"选区草稿 · 1 项");
  command("locate",{surfaceId,ids:["node-3"]});
  await chat.click();
  await page.waitForFunction(()=>window.updates.length===5);
  const remaining=await page.evaluate(()=>window.updates.at(-1).content);
  assert.equal(remaining.length,2);
  assert.deepEqual(remaining[0],pair[1]);
  assert.deepEqual(await chips.allTextContents(),["选区草稿 · 1 项","选区草稿 · 1 项 (2)"]);
  assert.deepEqual(command("read",{surfaceId,selectionRef:remaining[1].text.trim().split("#")[1]}).selected,["node-3"]);
  await page.evaluate(()=>window.clearContext());
  await chips.waitFor({state:"detached"});
  await page.evaluate(()=>{window.noReceipt=true});
  await chat.click();
  await frame.getByText("未收到回执，请先检查当前草稿",{exact:true}).waitFor();
  assert.deepEqual(command("read",{surfaceId}).view.selectionRequest,{status:"unknown",count:1});
  assert.equal(await frame.getByText(/已加入当前草稿/).count(),0);
  await page.evaluate(()=>{window.noReceipt=false;window.pause=true});
  await chat.click();
  await page.waitForFunction(()=>window.replies.length===1);
  await page.evaluate(()=>window.clearContext());
  command("locate",{surfaceId,ids:["node-0"]});
  await page.evaluate(()=>{window.pause=false});
  await chat.click();
  await chips.waitFor();
  const current=await page.locator("[data-context]").getAttribute("data-context");
  await page.evaluate(()=>window.replies.pop()({result:{_meta:{"openai/modelContext":{updateId:"old"}}}}));
  await frame.getByText("已加入当前草稿 · 1 项",{exact:true}).waitFor();
  assert.equal(await page.locator("[data-context]").getAttribute("data-context"),current);
  await remove.click();
  const count=await page.evaluate(()=>window.updates.length);
  command("locate",{surfaceId,ids:["node-1"]});
  assert.equal(await page.evaluate(()=>window.updates.length),count);
  assert.equal(await page.evaluate(()=>window.messages.length),0);
  assert.equal(await chips.count(),0);
  assert.equal(await page.locator("#other textarea").inputValue(),"另一条草稿");
  assert.equal(await chat.evaluate(()=>window.copied),undefined);
  await page.close();
  console.log(`PASS ${mode}: full replacement payload, no duplicates, remove one then add, clear pending, ignore late receipts, no send`);
}

async function draftPanel(name,mode="draft") {
  const opening=tool("canvas_open",{board:name});
  const {surfaceId}=opening.structuredContent;
  const {page,frame,chat}=await mount(opening,mode);
  const call=(action,params={})=>command(action,{board:name,surfaceId,...params});
  const attach=async ids=>{
    if(ids) call("locate",{ids});
    const count=await page.evaluate(()=>window.messages.length+window.updates.length);
    await chat.click();
    await page.waitForFunction(length=>window.messages.length+window.updates.length===length,count+1);
    const message=await page.evaluate(()=>window.messages.at(-1)??window.updates.at(-1));
    if(mode==="draft") {
      assert.deepEqual(message._meta["openai/message"],{target:"active",send:false});
      assert.equal(message.content.length,1);
    }
    const text=message.content.at(-1).text;
    const selectionRef=text.trim().split("#")[1];
    assert.match(selectionRef,/^[a-f0-9]{24}$/);
    if(ids) assert.equal(text,`@画布「${name}」· ${ids.length} 项 #${selectionRef} `);
    return selectionRef;
  };
  const readScope=(selectionRef,ids)=>{
    const state=command("read",{board:name,selectionRef,selectedOnly:false});
    assert.equal(state.surfaceId,surfaceId);
    assert.deepEqual(state.selected,[...ids].sort());
    assert.deepEqual(state.elements.map(item=>item.id).sort(),state.selected);
    return {selectionRef,revision:state.revision};
  };
  return {page,frame,chat,call,attach,readScope};
}

function checkIdentities() {
  const box={id:"box",type:"rectangle",seed:103,version:1,versionNonce:402};
  const label={id:"label",type:"text",containerId:"box",seed:105,version:1,versionNonce:404};
  const refs=new DraftReferences();
  const capture=()=>refs.capture(["box"],[box,label],"version",true);
  const scoped=capture();
  const record=attachmentRecord(scoped);
  const reopened=new DraftReferences();
  const recovered=reopened.restore(record,[box,{...label,version:5,locked:true}]);
  assert.deepEqual(selectionStatus(recovered),{originalCount:1,changedIds:["box"],lockedIds:["box"],missingIds:[]});
  const replaced=new DraftReferences().restore(record,[box,{...label,seed:400}]);
  const missing=new DraftReferences().restore(attachmentRecord(replaced),[box,label]);
  assert.deepEqual(selectionStatus(missing).missingIds,["box"]);
  const copy=refs.capture(["box"],[box,label],"version",false);
  refs.refresh([box,{...label,version:2,locked:true}]);
  assert(!refs.has(copy));
  assert.deepEqual(selectionStatus(scoped),{originalCount:1,missingIds:[],changedIds:["box"],lockedIds:["box"]});
  refs.refresh([box,{...label,version:3,locked:false}]);
  assert.deepEqual(selectionStatus(scoped).lockedIds,[]);
  for(const replacement of [[],[box],[box,box,label],[box,label,{...label,id:"other"}],
    [box,{...label,id:"new"}],[box,{...label,seed:202}],[{...box,type:"diamond"},label],[{...box,seed:301},label]]) {
    const original=capture();
    refs.refresh(replacement);
    refs.refresh([box,label]);
    assert.deepEqual(selectionStatus(original).missingIds,["box"]);
    assert.notEqual(capture().selectionRef,original.selectionRef);
  }
  console.log("PASS bound text, lock, unlock, replacement, duplicate IDs, deletion and no stale identity revival");
}

async function checkLiveGroups(mode) {
  const name=`手动续改-${mode}`;
  const {page,frame,call,attach,readScope}=await draftPanel(name,mode);
  const ids=Array.from({length:150},(_,index)=>`box-${100+index}`);
  const first=ids.slice(0,117),second=ids.slice(117,149),target=first[0];
  const ops=ids.map((id,index)=>({op:"add",id,type:"rectangle",x:index%15*240,y:Math.floor(index/15)*130,
    width:180,height:86,...index===0?{text:"初始文字"}:{}}));
  const before=call("apply",{revision:call("read").revision,ops}).elements;
  assert.equal(call("read").view.liveSelections,true);
  const firstRef=await attach(first);
  const secondRef=await attach(second);
  const original=readScope(firstRef,first);
  const previous=readScope(secondRef,second);
  assert.equal(await page.locator("#chips span").count(),2);
  call("locate",{ids:[target]});
  const panel=frame.locator(".studio-panel");
  const button=name=>panel.getByRole("button",{name,exact:true});
  const saved=()=>frame.locator('header.studio-bar[data-status="已保存"]').waitFor();
  await frame.locator(".selection-bar").getByRole("button",{name:"编辑属性",exact:true}).click();
  await button("文字").click();
  await panel.getByLabel("编辑文字",{exact:true}).fill("手动改过标题");
  await button("应用文字").click();
  await frame.getByText("已更新 1 段文字",{exact:true}).waitFor();
  await saved();
  await button("属性").click();
  await panel.getByLabel("Y 坐标",{exact:true}).fill("23");
  await panel.getByLabel("宽度",{exact:true}).fill("202");
  await panel.getByLabel("描边与文字",{exact:true}).fill("#116655");
  await button("应用属性").click();
  await frame.getByText("已更新属性",{exact:true}).waitFor();
  await saved();
  await button("关闭面板").click();
  await frame.locator("main canvas").last().click({position:{x:12,y:18}});
  await frame.locator(".selection-chat").waitFor({state:"detached"});
  assert.deepEqual(call("read").selected,[]);
  const fresh=call("read",{selectionRef:firstRef,fromMessage:true});
  const other=call("read",{selectionRef:secondRef,fromMessage:true});
  assert.equal(fresh.saved,true);
  assert.deepEqual(fresh.selected,first);
  assert.deepEqual(other.selected,second);
  assert.deepEqual(fresh.selectionStatus,{originalCount:117,changedIds:[target],missingIds:[],lockedIds:[]});
  assert.deepEqual(other.selectionStatus,{originalCount:32,changedIds:[],missingIds:[],lockedIds:[]});
  const expected={...before[0],text:"手动改过标题",y:23,width:202,strokeColor:"#116655"};
  assert.deepEqual(fresh.elements,[expected,...before.slice(1,117)]);
  assert.deepEqual(other.elements,before.slice(117,149));
  const disk=JSON.parse(await readFile(join(directory,`${name}.excalidraw`),"utf8"));
  assert.equal(disk.elements.find(item=>item.containerId===target).originalText,expected.text);
  assert.equal(disk.elements.find(item=>item.id===target).y,expected.y);
  const patch={...original,ops:[{op:"update",id:target,opacity:72}]};
  assert.throws(()=>call("apply",patch),/变化|版本/);
  assert.throws(()=>call("apply",{...patch,checkOnly:true}),/变化|版本/);
  assert.throws(()=>call("preview",patch),/变化|版本/);
  assert.throws(()=>call("apply",{...previous,ops:[{op:"update",id:second[0],opacity:50}]}),/变化|版本/);
  assert.throws(()=>call("apply",{...patch,revision:fresh.revision,ops:[{op:"update",id:target,y:0}]}),/手动位置/);
  assert(call("apply",{...patch,revision:fresh.revision}).saved);
  assert.deepEqual(call("read",{selectionRef:firstRef}).elements[0],{...expected,opacity:72});
  assert(call("apply",{...readScope(secondRef,second),ops:[{op:"update",id:second[0],opacity:50}]}).saved);
  const final=call("read");
  assert.deepEqual(final.selected,[]);
  assert.deepEqual(final.elements,before.map(item=>item.id===target?{...expected,opacity:72}:
    item.id===second[0]?{...item,opacity:50}:item));
  assert.throws(()=>call("preview",{revision:final.revision,ops:[{op:"delete",id:target},ops[0]]}),/重复 ID/);
  assert.deepEqual(await page.evaluate(()=>[window.messages.length,window.updates.length]),mode==="draft"?[2,0]:[0,2]);
  assert.equal(await page.locator("#chat textarea").inputValue(),"已经写好的修改要求");
  if(mode==="context") {
    const third=await attach([ids.at(-1)]);
    assert.equal(await page.locator("#chips span").count(),1);
    assert.deepEqual(call("read",{selectionRef:third}).selected,[ids.at(-1)]);
    readScope(firstRef,first);
    readScope(secondRef,second);
  }
  await page.close();
  console.log(`PASS ${mode} 117 + 32: inspector text, color, width, Y, deselect, disk, safe re-read, two follow-up writes, no draft replay`);
}

async function checkContextNotifications() {
  const {page,call,attach,readScope}=await draftPanel("草稿通知","context");
  const ids=["north","south","west","east"];
  const ops=ids.map((id,index)=>({op:"add",id,type:"rectangle",x:index*220,y:0}));
  call("apply",{revision:call("read").revision,ops});
  const refs=async()=>page.evaluate(()=>window.updates.at(-1).content.map(block=>block.text.trim().split("#")[1]));
  const first=await attach([ids[0]]);
  const second=await attach([ids[1]]);
  assert.deepEqual(await refs(),[first,second]);
  const echo=await page.evaluate(()=>{
    const updateId=document.querySelector("[data-context]").dataset.context;
    const content=window.updates.at(-1).content;
    window.notifyContext({updateId,content:content.slice(1)});
    return {updateId,content};
  });
  const third=await attach([ids[2]]);
  assert.deepEqual(await refs(),[second,third]);
  await page.evaluate(echo=>window.notifyContext(echo),echo);
  await page.evaluate(()=>window.notifyContext({content:window.updates.at(-1).content.slice(1)}));
  const fourth=await attach([ids[3]]);
  assert.deepEqual(await refs(),[third,fourth]);
  await page.evaluate(()=>window.clearContext());
  await page.evaluate(()=>{window.pause=true});
  const pending=await attach([ids[1]]);
  assert.notEqual(pending,second);
  call("read",{selectionRef:pending,fromMessage:true});
  await page.evaluate(()=>{
    window.pause=false;
    window.replies.shift()({result:{_meta:{"openai/modelContext":{updateId:"delayed"}}}});
  });
  const final=await attach([ids[2]]);
  assert.deepEqual(await refs(),[final]);
  readScope(pending,[ids[1]]);
  assert.equal(await page.evaluate(()=>window.messages.length),0);
  await page.close();
  console.log("PASS same-ID removal, late echo, removal without update ID and sent reference arriving before host acknowledgment");
}

async function checkDraftGroups() {
  const name="连续附件";
  const {page,frame,chat,call,attach,readScope}=await draftPanel(name);
  const ids=Array.from({length:61},(_,index)=>`shape-${100+index}`);
  const firstIds=ids.slice(0,36),secondIds=ids.slice(36);
  const ops=ids.map((id,index)=>({op:"add",type:"rectangle",id,x:index%8*110,y:Math.floor(index/8)*90,width:80,height:60}));
  const before=call("apply",{revision:call("read").revision,ops}).elements;
  const firstRef=await attach(firstIds);
  const secondRef=await attach(secondIds);
  const route=firstRef.slice(0,12);
  assert.equal(secondRef.slice(0,12),route);
  assert.notEqual(firstRef.slice(12),secondRef.slice(12));
  assert.throws(()=>call("read",{selectionRef:route}),/引用/);
  assert.throws(()=>call("read",{selectionRef:firstRef.slice(12)}),/引用/);
  await frame.locator("main canvas").last().click({position:{x:12,y:260}});
  await chat.waitFor({state:"detached"});
  assert.deepEqual(call("read",{selectedOnly:true}).elements,[]);
  const edit=(ref,group,opacity)=>({...readScope(ref,group),ops:group.map(id=>({op:"update",id,opacity}))});
  const second=edit(secondRef,secondIds,60);
  const first=edit(firstRef,firstIds,35);
  const reads=[firstRef,secondRef].map((selectionRef,id)=>JSON.stringify({jsonrpc:"2.0",id,method:"tools/call",
    params:{name:"canvas_read",arguments:{board:name,selectionRef}}}));
  const replies=execFileSync(process.execPath,[join(plugin,"bridge.mjs")],{env,encoding:"utf8",timeout:20000,
    input:reads.join("\n")+"\n"}).trim().split("\n").map(line=>JSON.parse(line));
  assert.equal(replies.length,2);
  for(const {id,result} of replies) {
    assert(!result.isError,result.content[0].text);
    assert.deepEqual(JSON.parse(result.content[0].text).selected,id===0?firstIds:secondIds);
  }
  assert.deepEqual(call("read").selected,[]);
  assert.throws(()=>call("apply",{...first,selectionRef:route}),/引用/);
  assert.throws(()=>call("apply",{...first,revision:second.revision}),/版本/);
  assert.throws(()=>call("preview",{...second,revision:first.revision}),/版本/);
  assert.throws(()=>call("apply",{...first,selectedOnly:false,ops:second.ops}),/选区/);
  assert.throws(()=>call("preview",{...second,ops:first.ops}),/选区/);
  first.intentId="first-group";
  const written=call("apply",first);
  assert(written.saved);
  assert.deepEqual(written.selected,firstIds);
  assert(call("apply",first).alreadyCommitted);
  assert.deepEqual(call("read",{selectionRef:firstRef}).selectionStatus.changedIds,firstIds);
  assert.throws(()=>call("apply",{...first,intentId:"old-revision"}),/版本|变化/);
  assert.throws(()=>call("apply",second),/版本|变化/);
  const fresh=edit(secondRef,secondIds,60);
  assert.notEqual(fresh.revision,second.revision);
  assert(call("apply",{...fresh,checkOnly:true}).checkOnly);
  assert(call("preview",fresh).preview.pending);
  const expected=before.map(item=>firstIds.includes(item.id)?{...item,opacity:35}:item);
  assert.deepEqual(call("read").elements,expected);
  await frame.getByRole("button",{name:"接受修改",exact:true}).click();
  await frame.getByText("已接受修改",{exact:true}).waitFor();
  await frame.locator('header.studio-bar[data-status="已保存"]').waitFor();
  const final=call("read");
  assert.deepEqual(final.elements,expected.map(item=>secondIds.includes(item.id)?{...item,opacity:60}:item));
  assert.deepEqual(final.selected,[]);
  assert.deepEqual(call("read",{selectionRef:secondRef}).selectionStatus.changedIds,secondIds);
  assert(call("apply",edit(firstRef,firstIds,42)).saved);
  assert(call("read",{selectionRef:firstRef}).elements.every(item=>item.opacity===42));
  assert(call("read",{selectionRef:secondRef}).elements.every(item=>item.opacity===60));
  assert.deepEqual(await page.locator("#chips span").allTextContents(),[`${name} · 36 项`,`${name} · 25 项`]);
  assert.equal(await page.locator("#chat textarea").inputValue(),"已经写好的修改要求");
  assert.equal(await page.locator("#other textarea").inputValue(),"另一条草稿");
  assert.deepEqual(await page.evaluate(()=>[window.messages.length,window.updates.length]),[2,0]);
  await page.close();
  console.log("PASS 36 + 25 draft targets, reverse reads, route and revision guards, independent apply and preview, no send");
}

async function checkDraftReceipts() {
  const {page,frame,call,attach,readScope}=await draftPanel("附件回执");
  const left=["source","shared"],right=["target","shared"];
  const ops=["source","target","shared"].map((id,index)=>({op:"add",type:"rectangle",id,x:index*220,y:0}));
  ops.push({op:"add",type:"arrow",id:"link",from:"source",to:"target"});
  const before=call("apply",{revision:call("read").revision,ops}).elements;
  await page.evaluate(()=>{window.pause=true});
  const leftRef=await attach(left);
  const rightRef=await attach(right);
  assert.deepEqual(await page.evaluate(()=>window.messages.map(request=>request.content[0]._meta["openai/title"])),
    ["附件回执 · 2 项","附件回执 · 2 项 (2)"]);
  await page.evaluate(()=>{
    window.replies.pop()({result:{}});
    window.replies.pop()({result:{}});
  });
  await frame.getByText("已加入当前草稿 · 2 项",{exact:true}).waitFor();
  const first=readScope(leftRef,left);
  const second=readScope(rightRef,right);
  const rejected=await attach(["shared"]);
  const linkRef=await attach(["link"]);
  await page.evaluate(()=>{
    window.replies.pop()({result:{}});
    window.replies.pop()({result:{ok:false}});
  });
  await frame.getByText("已加入当前草稿 · 1 项",{exact:true}).waitFor();
  assert.deepEqual(call("read").view.selectionRequest,{status:"accepted",count:1});
  assert.throws(()=>call("read",{selectionRef:rejected}),/引用/);
  assert.equal(attachmentStore(directory,"附件回执").get(rejected),undefined);
  const link=readScope(linkRef,["link"]);
  const shared={op:"update",id:"shared",opacity:45};
  assert.throws(()=>call("apply",{...first,revision:second.revision,ops:[shared]}),/版本/);
  assert.throws(()=>call("apply",{...first,ops:[{op:"update",id:"target",opacity:35}]}),/选区/);
  assert.throws(()=>call("apply",{...first,ops:[{op:"update",id:"source",y:90}]}),/选区外/);
  assert.throws(()=>call("preview",{...link,ops:[{op:"delete",id:"link"}]}),/选区外/);
  assert.deepEqual(call("read").elements,before);
  assert(call("apply",{...first,ops:[shared]}).saved);
  const updated=call("read",{selectionRef:rightRef});
  assert.deepEqual(updated.selectionStatus.changedIds,["shared"]);
  assert.equal(updated.elements.find(item=>item.id==="shared").opacity,45);
  assert.throws(()=>call("apply",{...second,ops:[shared]}),/版本|变化/);
  assert(call("apply",{...readScope(rightRef,right),ops:[{...shared,opacity:65}]}).saved);
  assert.equal(call("read",{selectionRef:leftRef}).elements.find(item=>item.id==="shared").opacity,65);
  readScope(linkRef,["link"]);
  await page.close();
  console.log("PASS reverse draft receipts, isolated rejection, equal-size overlapping targets and unselected connector bindings");
}

async function checkDraftReconnect() {
  const name="附件重连";
  const {page,frame,call,attach,readScope}=await draftPanel(name);
  const ops=["left","right","elsewhere"].map((id,index)=>({op:"add",id,type:"rectangle",text:id,x:index*220,y:0}));
  assert(call("apply",{revision:call("read").revision,ops}).saved);
  const left=await attach(["left"]),right=await attach(["right"]);
  const old=readScope(left,["left"]);
  await frame.locator("main").evaluate(()=>window.testConnection.close());
  await frame.locator('header[data-status="重连中"]').waitFor();
  await frame.locator('header[data-status="已连接"]').waitFor();
  const restored=readScope(left,["left"]);
  assert.notEqual(restored.revision,old.revision);
  readScope(right,["right"]);
  assert.throws(()=>call("apply",{...old,ops:[{op:"update",id:"left",text:"旧版本"}]}),/版本/);
  const peer=await draftPanel(name);
  const edit=async id=>{
    const previous=peer.call("read");
    assert(peer.call("apply",{revision:previous.revision,ops:[{op:"update",id,text:"新文字"}]}).saved);
    assert.equal(call("read").elements.find(item=>item.id===id).text,"新文字");
  };
  await edit("elsewhere");
  readScope(left,["left"]);
  readScope(right,["right"]);
  await edit("left");
  const updated=call("read",{selectionRef:left});
  assert.equal(updated.elements[0].text,"新文字");
  assert.deepEqual(updated.selectionStatus.changedIds,["left"]);
  assert.throws(()=>call("apply",{...restored,ops:[{op:"update",id:"left",text:"旧文字"}]}),/版本|变化/);
  const remaining=readScope(right,["right"]);
  assert(call("apply",{...remaining,ops:[{op:"update",id:"right",text:"本组文字"}]}).saved);
  assert.deepEqual(call("read").elements.map(item=>item.text),["新文字","本组文字","新文字"]);
  assert.equal(await page.evaluate(()=>window.messages.length),2);
  const pending=await attach(["right"]);
  await page.close();
  assert.deepEqual(peer.call("read",{selectionRef:pending}).selected,["right"]);
  await peer.page.close();
  const reopened=await draftPanel(name);
  const after=reopened.call("read",{selectionRef:pending,surfaceId:undefined});
  assert.deepEqual(after.selected,["right"]);
  assert.equal(after.elements[0].text,"本组文字");
  assert.equal(after.view.restoredSelection,true);
  assert.equal(after.view.persistentSelection,true);
  assert.deepEqual(reopened.call("read").selected,[]);
  assert.deepEqual(await reopened.page.evaluate(()=>[window.messages.length,window.updates.length]),[0,0]);
  await reopened.page.close();
  console.log("PASS reconnect, stale version rejection, unrelated peer edits, new surface recovery without re-append");
}

async function cacheReady(name,ref) {
  const store=attachmentStore(directory,name);
  for(let tick=0;tick<100;tick++) {
    const value=store.get(ref);
    if(value) return value;
    await new Promise(resolve=>setTimeout(resolve,30));
  }
  assert.fail("未保存原生附件");
}

async function checkPersistentGroups(mode) {
  const name=`持久选区-${mode}`;
  const panel=await draftPanel(name,mode);
  const firstIds=["a","b"],secondIds=["c"];
  const ops=["a","b","c","outside"].map((id,index)=>({op:"add",id,type:"rectangle",x:index*210,y:0,
    text:`私有测试文字${id}`}));
  const initial=panel.call("apply",{revision:panel.call("read").revision,ops});
  const raw=()=>readFile(join(directory,`${name}.excalidraw`),"utf8");
  const saved=await raw();
  const first=await panel.attach(firstIds);
  const second=await panel.attach(secondIds);
  const original=await cacheReady(name,first);
  await cacheReady(name,second);
  assert.equal(await raw(),saved);
  const path=join(directory,".attachments",name,`${first}.json`);
  assert(!(await readFile(path,"utf8")).includes("私有测试文字"));
  if(process.platform!=="win32") assert.equal((await stat(path)).mode&0o777,0o600);
  const before=panel.readScope(first,firstIds);
  assert(panel.call("apply",{...before,ops:[{op:"update",id:"a",text:"刷新后的文字"}]}).saved);
  const stale=panel.readScope(first,firstIds);
  const opening={structuredContent:{surfaceId:original.surfaceId,board:name}};
  await panel.page.close();
  const fresh=await mount(opening,mode);
  const call=(action,params)=>command(action,{board:name,...params});
  const userSelection=call("locate",{surfaceId:original.surfaceId,ids:["outside"]});
  const recovered=call("read",{selectionRef:first});
  assert.equal(recovered.surfaceId,original.surfaceId);
  assert.deepEqual(recovered.selected,firstIds);
  assert.equal(recovered.elements[0].text,"刷新后的文字");
  assert.deepEqual(recovered.selectionStatus.changedIds,["a"]);
  assert.equal(recovered.view.restoredSelection,true);
  assert.equal(recovered.attachmentRecord,undefined);
  assert.notEqual(recovered.revision,stale.revision);
  assert.deepEqual(call("read").selected,userSelection.selected);
  assert.deepEqual(call("read",{selectionRef:second}).selected,secondIds);
  const wrong=[{op:"update",id:"outside",opacity:20}];
  assert.throws(()=>call("apply",{...stale,ops:wrong}),/版本|变化/);
  const edit={selectionRef:first,surfaceId:recovered.surfaceId,revision:recovered.revision,
    ops:[{op:"update",id:"b",opacity:35}]};
  assert.throws(()=>call("apply",{...edit,ops:wrong}),/选区/);
  assert.throws(()=>call("read",{selectionRef:first,restoreAttachment:original.record}),/完整/);
  assert.throws(()=>call("read",{selectionRef:first,board:`其他-${mode}`}),/引用|窗口/);
  assert(call("apply",{...edit,checkOnly:true}).checkOnly);
  assert(call("preview",edit).preview.pending);
  await fresh.frame.getByRole("button",{name:"放弃",exact:true}).click();
  assert(call("apply",edit).saved);
  assert.deepEqual(call("read").elements.at(-1),initial.elements.at(-1));
  assert.deepEqual(await fresh.page.evaluate(()=>[window.messages.length,window.updates.length]),[0,0]);
  await fresh.page.close();
  const next=await draftPanel(name,mode);
  const latest=call("read",{selectionRef:first});
  assert.notEqual(latest.surfaceId,original.surfaceId);
  assert.equal(latest.elements[1].opacity,35);
  assert.deepEqual(latest.selectionStatus.changedIds,firstIds);
  const third=await next.attach(["outside"]);
  await cacheReady(name,third);
  next.readScope(second,secondIds);
  next.readScope(first,firstIds);
  next.readScope(third,["outside"]);
  assert.equal(await next.page.locator("#chips span").count(),1);
  assert.deepEqual(next.call("read").selected,["outside"]);
  await next.page.close();
  console.log(`PASS ${mode} persisted on receipt, reload, reopen, scope validation, current data, no text or draft replay`);
  return {name,first,firstIds};
}

async function checkStore() {
  const board="索引边界";
  const store=attachmentStore(directory,board);
  const refs=new DraftReferences();
  const owner={surfaceId:crypto.randomUUID(),route:refs.route};
  const scope=refs.capture(["a"],[{id:"a",type:"rectangle",seed:10,version:1,versionNonce:45}],"rev",true);
  const record=attachmentRecord(scope);
  await store.save(owner,record);
  assert.deepEqual(store.get(scope.selectionRef).record,record);
  const initial=store.get(scope.selectionRef);
  const competing=await Promise.allSettled([new DraftReferences(),new DraftReferences()].map(next=>
    store.save({route:next.route,surfaceId:crypto.randomUUID()},record,initial)));
  assert.equal(competing.filter(result=>result.status==="fulfilled").length,1);
  await store.save(owner,record,store.get(scope.selectionRef));
  assert.throws(()=>store.get("../outside"),/记录/);
  assert.throws(()=>attachmentStore(directory,"../outside"),/记录/);
  await assert.rejects(store.save(owner,{...record,ids:["b"]}),/记录/);
  refs.refresh([]);
  await store.save(owner,attachmentRecord(scope));
  await assert.rejects(store.save(owner,record),/记录/);
  const path=join(directory,".attachments",board,`${scope.selectionRef}.json`);
  await writeFile(path,"{}");
  assert.throws(()=>store.get(scope.selectionRef),/记录/);
  if(process.platform!=="win32") {
    await symlink(directory,join(directory,".attachments","链接"));
    await assert.rejects(attachmentStore(directory,"链接").save(owner,record),/记录/);
  }
  console.log("PASS bounded private selection records, wrong IDs, missing targets, corruption and symlink denial");
}

async function checkLegacyPanel() {
  const name="旧会话恢复";
  const first=await draftPanel(name);
  const ids=["keep","remove"];
  first.call("apply",{revision:first.call("read").revision,ops:ids.map((id,index)=>({
    op:"add",type:"rectangle",id,x:index*220,y:0
  }))});
  const group=await first.attach(["keep"]);
  const other=await first.attach(["remove"]);
  await cacheReady(name,group);
  await cacheReady(name,other);
  const before=first.readScope(group,["keep"]);
  await first.page.close();
  const legacy=await draftPanel(name,"legacy");
  const raw=()=>readFile(join(directory,`${name}.excalidraw`),"utf8");
  const original=await raw();
  const visible=legacy.call("read");
  assert.equal(visible.view.attachmentPersistence,"onRead");
  assert.equal(visible.view.persistentSelections,false);
  assert.equal(visible.view.bridgeVersion,undefined);
  assert.equal(visible.view.visible,true);
  assert(!visible.panelSync);
  assert.throws(()=>legacy.call("read",{panelProbe:"confirm",syncId:crypto.randomUUID()}),/完整/);
  const registered=legacy.call("read",{selectedOnly:true});
  assert.equal(registered.view.persistentSelections,true);
  assert(!registered.panelSync);
  assert.deepEqual(registered.selected,[]);
  const restored=legacy.call("read",{selectionRef:group});
  assert.deepEqual(restored.selected,["keep"]);
  assert.equal(restored.view.restoredSelection,true);
  assert.equal(restored.view.persistentSelection,true);
  assert.equal(await raw(),original);
  assert.throws(()=>legacy.call("apply",{...before,ops:[{op:"update",id:"keep",opacity:20}]}),/版本/);
  assert.deepEqual(await legacy.page.evaluate(()=>[window.messages.length,window.updates.length]),[0,0]);
  const fresh=await legacy.attach(["keep"]);
  await legacy.frame.getByText("已加入草稿，关联暂未保存到本机",{exact:true}).waitFor();
  const current=legacy.call("read",{selectionRef:fresh,fromMessage:true});
  assert.equal(current.view.persistentSelection,true);
  assert(legacy.call("apply",{selectionRef:fresh,revision:current.revision,ops:[{op:"update",id:"keep",opacity:40}]}).saved);
  legacy.call("locate",{ids:["remove"]});
  const editor=legacy.frame.locator("main .excalidraw").first();
  await editor.focus();
  await editor.press("Backspace");
  await legacy.frame.locator('header[data-status="已保存"]').waitFor();
  assert.deepEqual(legacy.call("read").elements.map(item=>item.id),["keep"]);
  await editor.press("Meta+z");
  await legacy.page.waitForTimeout(350);
  assert.deepEqual(legacy.call("read").elements.map(item=>item.id),ids);
  assert(legacy.call("read",{selectedOnly:true}).view.persistentSelections);
  assert.deepEqual(legacy.call("read",{selectionRef:other}).selectionStatus.missingIds,["remove"]);
  assert.equal(await legacy.page.evaluate(()=>window.registrations),1);
  await legacy.page.close();
  const next=await draftPanel(name);
  assert.equal(next.call("read",{selectionRef:fresh}).elements[0].opacity,40);
  assert.deepEqual(next.call("read",{selectionRef:other}).selectionStatus.missingIds,["remove"]);
  await next.page.close();
  console.log("PASS early tool result, legacy receipt denial without retry storm, explicit panel sync and restored attachments");
}

async function checkRecoveryGuards() {
  const name="恢复窗口保护";
  const source=await draftPanel(name);
  const ids=["original","other"];
  const ops=ids.map((id,index)=>({op:"add",id,type:"rectangle",x:index*250,y:0}));
  source.call("apply",{revision:source.call("read").revision,ops});
  const first=await source.attach([ids[0]]);
  const second=await source.attach([ids[1]]);
  await cacheReady(name,first);
  await cacheReady(name,second);
  const original=source.readScope(first,[ids[0]]);
  const peer=await draftPanel(name);
  const another=await draftPanel(name);
  assert.throws(()=>peer.call("read",{selectionRef:first}),/窗口/);
  await source.page.close();
  assert.throws(()=>command("read",{board:name,selectionRef:first}),/多个原生面板/);
  const rebound=peer.call("read",{selectionRef:first});
  assert.deepEqual(rebound.selected,[ids[0]]);
  assert.throws(()=>another.call("read",{selectionRef:first}),/窗口/);
  assert.throws(()=>peer.call("apply",{...original,ops:[{op:"update",id:ids[0],opacity:20}]}),/版本/);
  await another.page.close();
  const selected=peer.call("locate",{ids:[ids[1]]});
  assert.deepEqual(selected.selected,[ids[1]]);
  const canvas=peer.frame.locator("main .excalidraw").first();
  await canvas.focus();
  await canvas.press("Backspace");
  await peer.frame.locator('header[data-status="已保存"]').waitFor();
  assert.deepEqual(peer.call("read").elements.map(item=>item.id),[ids[0]]);
  await canvas.press("Meta+z");
  await peer.page.waitForTimeout(350);
  assert.deepEqual(peer.call("read").elements.map(item=>item.id),ids);
  await peer.page.close();
  const opened=await draftPanel(name);
  const lost=command("read",{board:name,selectionRef:second});
  assert.deepEqual(lost.selectionStatus.missingIds,[ids[1]]);
  assert.deepEqual(lost.elements,[]);
  assert.throws(()=>opened.call("apply",{selectionRef:second,revision:lost.revision,
    ops:[{op:"update",id:ids[1],opacity:10}]}),/删除或被替换/);
  opened.readScope(first,[ids[0]]);
  await opened.page.close();
  console.log("PASS ambiguous panels, explicit read-only rebind, delete and undo before first read, unrelated attachment retained");
}

async function checkBrowserReference() {
  const name="网页关联";
  const {url,surfaceId}=command("open",{board:name});
  const call=(action,params={})=>command(action,{board:name,surfaceId,...params});
  const page=await browser.newPage();
  await page.addInitScript(()=>{document.oai={annotation:{request(){throw Error("不应打开批注")}}}});
  await page.goto(url);
  await page.locator("main canvas").first().waitFor();
  call("apply",{revision:call("read").revision,ops:[{op:"add",id:"box",type:"rectangle"}]});
  call("locate",{ids:["box"]});
  await page.getByRole("button",{name:"关联选区",exact:true}).click();
  const selectionRef=new URLSearchParams(new URL(page.url()).hash.slice(1)).get("selectionRef");
  assert.match(selectionRef,/^[a-f0-9]{12}$/);
  assert.deepEqual(call("read",{selectionRef}).selected,["box"]);
  await page.close();
  console.log("PASS browser selection keeps the 12-digit reference");
}

async function checkPartialBindings() {
  const {page,frame,call,attach}=await draftPanel("缺失连线");
  const cards=Array.from({length:25},(_,index)=>({op:"add",id:`card-${100+index}`,type:"rectangle",
    x:index%5*200,y:Math.floor(index/5)*110,width:125,height:70,text:"同名卡片"}));
  const ids=cards.map(card=>card.id);
  const arrow={op:"add",id:"arrow",type:"arrow",from:ids[0],to:ids[1]};
  call("apply",{revision:call("read").revision,ops:[...cards,arrow]});
  const selectionRef=await attach([...ids,arrow.id]);
  const original=call("read",{selectionRef,fromMessage:true});
  const canvas=frame.locator("main .excalidraw").first();
  call("locate",{ids:[arrow.id]});
  await canvas.press("Backspace");
  await frame.locator('header[data-status="已保存"]').waitFor();
  const partial=call("read",{selectionRef});
  assert.equal(partial.selectionStatus.originalCount,26);
  assert.deepEqual(partial.selectionStatus.missingIds,[arrow.id]);
  assert.deepEqual(partial.selected,ids);
  const ops=ids.map(id=>({op:"update",id,backgroundColor:"#fff1b8"}));
  assert.throws(()=>call("apply",{selectionRef,revision:original.revision,ops}),/变化|版本/);
  const edited=call("apply",{selectionRef,revision:partial.revision,ops});
  assert(edited.saved);
  assert.deepEqual(edited.elements,partial.elements.map(item=>({...item,backgroundColor:"#fff1b8"})));
  for(const expectedCount of [25,26]) {
    await canvas.press("Meta+z");
    await page.waitForTimeout(350);
    assert.equal(call("read").elements.length,expectedCount);
  }
  const restored=call("read",{selectionRef});
  assert.deepEqual(restored.selected,ids);
  const shift={selectionRef,revision:restored.revision,reposition:true,ops:[{op:"update",id:ids[0],y:20}]};
  assert.throws(()=>call("apply",shift),/选区外/);
  assert.throws(()=>call("preview",shift),/选区外/);
  await page.close();
  console.log("PASS 26 to 25: manual arrow deletion, stale revision, surviving cards recolored, restored arrow protected from indirect edits");
}

async function checkAttachmentTargets() {
  const name="附件目标";
  const {page,frame,chat,call,attach}=await draftPanel(name);
  const nodes=Array.from({length:10},(_,index)=>({op:"add",type:"rectangle",id:`shape-${index}`,
    x:index%5*110,y:Math.floor(index/5)*90,width:80,height:60,backgroundColor:"#eeeeee"}));
  const original=nodes.slice(0,5).map(item=>item.id);
  const other=nodes.slice(5).map(item=>item.id);
  call("apply",{revision:call("read").revision,ops:nodes});
  const initial=call("locate",{ids:original});
  await page.evaluate(()=>{window.pause=true});
  const selectionRef=await attach();
  const scoped=call("read",{selectionRef});
  assert.deepEqual(scoped.selected,original);
  assert.equal(scoped.view.selectionRequest.status,"pending");
  await frame.locator("main canvas").last().click({position:{x:12,y:260}});
  await chat.waitFor({state:"detached"});
  assert.deepEqual(call("read",{selectedOnly:true}).elements,[]);
  assert.deepEqual(call("read",{selectionRef}).elements,scoped.elements);
  const switched=call("locate",{ids:other});
  await page.evaluate(()=>{window.pause=false;window.replies.pop()({result:{}})});
  await frame.getByText("已加入当前草稿 · 5 项",{exact:true}).waitFor();
  assert.equal(call("read").view.selectionRequest,undefined);
  const ref={selectionRef,revision:scoped.revision};
  const edit={...ref,ops:[{op:"update",id:original[0],backgroundColor:"#336699"}]};
  const outside={...ref,ops:[{op:"update",id:other[0],opacity:35}]};
  const reread=command("read",{board:name,selectionRef,selectedOnly:true});
  assert.deepEqual(reread.selected,original);
  assert.equal(reread.revision,scoped.revision);
  assert.deepEqual(reread.elements,scoped.elements);
  assert.throws(()=>call("apply",outside),/选区/);
  assert.throws(()=>call("preview",outside),/选区/);
  assert.throws(()=>call("apply",{...outside,checkOnly:true}),/选区/);
  assert.throws(()=>call("apply",{...edit,revision:switched.revision}),/版本/);
  assert.throws(()=>call("apply",{...edit,selectionRef:undefined}),/引用|版本/);
  assert.throws(()=>call("apply",{revision:initial.revision,selectedOnly:true,ops:edit.ops}),/版本|变化/);
  assert(call("apply",{...edit,checkOnly:true}).checkOnly);
  assert(call("preview",edit).preview.pending);
  await frame.getByRole("button",{name:"放弃",exact:true}).click();
  assert.deepEqual(call("read").elements,initial.elements);
  const written=call("apply",edit);
  assert(written.saved);
  assert.deepEqual(written.selected,original);
  assert.deepEqual(written.elements.map(item=>item.id),original);
  assert.equal(written.elements[0].backgroundColor,"#336699");
  const full=call("read");
  assert.deepEqual(full.selected,other);
  assert.deepEqual(full.elements.slice(1),initial.elements.slice(1));
  assert.deepEqual(call("read",{selectionRef}).elements,written.elements);
  const nextRef=await attach();
  const next=call("read",{selectionRef:nextRef});
  assert.deepEqual(next.selected,other);
  await frame.locator("main canvas").last().click({position:{x:12,y:260}});
  await chat.waitFor({state:"detached"});
  const remove={selectionRef:nextRef,revision:next.revision,ops:[{op:"delete",id:other[0]}]};
  assert(call("apply",remove).preview.pending);
  await frame.getByRole("button",{name:"接受修改",exact:true}).click();
  await frame.getByText("已接受修改",{exact:true}).waitFor();
  assert.deepEqual(call("read").elements.map(item=>item.id),[...original,...other.slice(1)]);
  assert.throws(()=>call("apply",remove),/版本|变化/);
  const incomplete=call("read",{selectionRef:nextRef});
  assert.deepEqual(incomplete.selected,other.slice(1));
  assert.deepEqual(incomplete.elements.map(item=>item.id),other.slice(1));
  assert.deepEqual(incomplete.selectionStatus.missingIds,[other[0]]);
  assert.equal(incomplete.selectionStatus.originalCount,5);
  const partial={selectionRef:nextRef,revision:incomplete.revision,ops:[{op:"update",id:other[1],opacity:20}]};
  const mixed={...partial,ops:[...partial.ops,{op:"update",id:other[0],opacity:25}]};
  assert.throws(()=>call("apply",mixed),/删除或被替换/);
  assert.throws(()=>call("apply",{...mixed,checkOnly:true}),/删除或被替换/);
  assert.throws(()=>call("preview",mixed),/删除或被替换/);
  assert(call("apply",{...partial,checkOnly:true}).checkOnly);
  assert(call("preview",partial).preview.pending);
  await frame.getByRole("button",{name:"放弃",exact:true}).click();
  assert.deepEqual(call("read",{selectionRef:nextRef}).elements,incomplete.elements);
  await frame.locator("main .excalidraw").first().focus();
  await page.keyboard.press("Meta+z");
  await page.waitForTimeout(350);
  assert.deepEqual(call("read").elements.map(item=>item.id),[...original,...other]);
  const undone=call("read",{selectionRef:nextRef});
  assert.deepEqual(undone.selectionStatus.missingIds,[other[0]]);
  assert.deepEqual(undone.selected,other.slice(1));
  assert.throws(()=>call("apply",{...mixed,revision:undone.revision}),/删除或被替换/);
  const surviving=call("apply",{...partial,revision:undone.revision});
  assert(surviving.saved);
  assert.deepEqual(surviving.selected,other.slice(1));
  assert.equal(surviving.elements[0].opacity,20);
  assert.equal(call("read").elements.find(item=>item.id===other[0]).opacity,100);
  assert.notEqual(call("read",{selectionRef}).revision,written.revision);
  assert.throws(()=>call("apply",{...edit,revision:written.revision}),/版本|变化/);
  call("locate",{ids:original});
  const manual=await attach();
  await frame.getByRole("button",{name:"锁定选区",exact:true}).click();
  await frame.getByText("已锁定",{exact:false}).first().waitFor();
  const locked=call("read",{selectionRef:manual});
  assert.deepEqual(locked.selectionStatus.lockedIds,original);
  assert.deepEqual(locked.selected,original);
  const blocked={...edit,selectionRef:manual,revision:locked.revision};
  assert.throws(()=>call("apply",blocked),/锁定/);
  assert.throws(()=>call("preview",blocked),/锁定/);
  assert.deepEqual(call("read").elements.filter(item=>item.locked).map(item=>item.id),original);
  await frame.locator('header.studio-bar[data-status="已保存"]').waitFor();
  call("locate",{ids:other});
  const stale=await attach();
  assert.notEqual(stale,nextRef);
  const snapshot=call("read",{selectionRef:stale});
  const peer=tool("canvas_open",{board:name});
  const second=await mount(peer);
  const windowId=peer.structuredContent.surfaceId;
  const foreign=call("read",{surfaceId:windowId});
  assert.throws(()=>call("read",{surfaceId:windowId,selectionRef:stale}),/引用|窗口/);
  const update={selectionRef:stale,revision:snapshot.revision,ops:[{op:"update",id:other[0],opacity:45}]};
  assert(call("preview",update).preview.pending);
  await frame.getByRole("button",{name:"接受修改",exact:true}).waitFor();
  assert(call("apply",{surfaceId:windowId,revision:foreign.revision,ops:[{op:"update",id:other[0],opacity:70}]}).saved);
  await frame.getByRole("button",{name:"接受修改",exact:true}).waitFor({state:"detached"});
  const latest=call("read",{selectionRef:stale});
  assert.equal(latest.elements.find(item=>item.id===other[0]).opacity,70);
  assert.deepEqual(latest.selectionStatus.changedIds,[other[0]]);
  assert.throws(()=>call("apply",update),/变化|版本/);
  assert.equal(call("read").elements.find(item=>item.id===other[0]).opacity,70);
  await second.page.close();
  await page.close();
  const fresh=await draftPanel(name);
  const recovered=ref=>fresh.call("read",{selectionRef:ref,surfaceId:undefined});
  const partialAfterOpen=recovered(nextRef);
  assert.deepEqual(partialAfterOpen.selectionStatus.missingIds,[other[0]]);
  assert.deepEqual(partialAfterOpen.selected,other.slice(1));
  assert.throws(()=>fresh.call("apply",{...mixed,revision:partialAfterOpen.revision}),/删除或被替换/);
  const afterOpen=fresh.call("apply",{selectionRef:nextRef,revision:partialAfterOpen.revision,
    ops:[{op:"update",id:other[1],opacity:50}]});
  assert(afterOpen.saved);
  assert.deepEqual(afterOpen.selectionStatus.missingIds,[other[0]]);
  assert.equal(afterOpen.elements[0].opacity,50);
  assert.equal(fresh.call("read").elements.find(item=>item.id===other[0]).opacity,70);
  const lockedAfterOpen=recovered(manual);
  assert.deepEqual(lockedAfterOpen.selectionStatus.lockedIds,original);
  assert.throws(()=>fresh.call("preview",{...blocked,revision:lockedAfterOpen.revision}),/锁定/);
  await fresh.page.close();
  console.log("PASS 5 pinned targets: pending, deselect, equal-size reselect, scope guards, write receipt, preview, delete, undo, lock and concurrent edit");
}

async function checkShortcut(ids) {
  const makeShortcut=()=>JSON.parse(execFileSync(process.execPath,[join(plugin,"bridge.mjs"),"panel",board],{env,encoding:"utf8"}));
  const shortcut=makeShortcut();
  assert.equal(shortcut.path,join(directory,".local-canvas","panels",`${board}.localcanvas`));
  assert.equal(await readFile(shortcut.path,"utf8"),`本地画布 · ${board}\n`);
  assert.deepEqual(makeShortcut(),shortcut);
  const file={name:`${board}.localcanvas`,resourceUri:"codex-resource://fixture"};
  const fileEntry=(args,path=shortcut.path)=>rpc("tools/call",{name:"canvas_open",arguments:args,
    _meta:{"openai/entrypoint":{type:"file"},"openai/resource":{path}}});
  for(const invalid of [{},{board,file},{file:{name:file.name}},{file:{...file,name:`../${file.name}`}},
    {file:{...file,name:"缺失.localcanvas"}},{file:{...file,name:`${board}.excalidraw`}}]) {
    assert.equal(fileEntry(invalid).isError,true);
  }
  assert.equal(fileEntry({file},join(directory,file.name)).isError,true);
  const opened=rpc("tools/call",{name:"canvas_open",arguments:{file},_meta:{"openai/resource":{path:shortcut.path}}});
  assert.equal(opened.structuredContent.board,board);
  const surfaceId=opened.structuredContent.surfaceId;
  assert.equal(opened.structuredContent.panelSurfaceId,surfaceId);
  const {page,frame,chat}=await mount(opened,"both");
  const state=command("read",{surfaceId});
  assert.equal(state.view.editorVersion,"2.4.10");
  assert.equal(state.view.selectionAction,"draft");
  const selected=ids.slice(0,13);
  command("locate",{surfaceId,ids:selected});
  assert.equal(await chat.getAttribute("aria-label"),"加入对话");
  assert.equal(await chat.innerText(),"加入对话");
  const input=page.locator("#chat textarea");
  await input.focus();
  await input.evaluate(field=>field.setSelectionRange(field.value.length,field.value.length));
  await chat.click();
  const chip=page.locator("#chips span");
  await chip.waitFor();
  assert.equal(await chip.innerText(),`${board} · 13 项`);
  const messages=await page.evaluate(()=>window.messages);
  assert.equal(messages.length,1);
  assert.deepEqual(messages[0]._meta["openai/message"],{target:"active",send:false});
  const selectionRef=messages[0].content[0].text.trim().split("#")[1];
  assert.match(selectionRef,/^[a-f0-9]{24}$/);
  const selectedState=command("read",{surfaceId,selectionRef});
  assert.deepEqual(selectedState.selected,[...selected].sort());
  assert.deepEqual(selectedState.view.selectionRequest,{status:"accepted",count:13});
  assert.equal(command("read",{selectionRef}).view.selectionRequest,undefined);
  assert.equal(await input.inputValue(),"已经写好的修改要求");
  await input.focus();
  assert(await input.evaluate(field=>field.selectionStart===field.value.length&&field.selectionEnd===field.value.length));
  await input.pressSequentially(" +1");
  await page.getByRole("button",{name:"移除选区"}).click();
  assert.equal(await chip.count(),0);
  await chat.click();
  await chip.waitFor();
  assert.equal(await chip.count(),1);
  assert.equal(await input.inputValue(),"已经写好的修改要求 +1");
  assert.equal(await page.evaluate(()=>window.updates.length),0);
  assert.equal(await page.locator("#other textarea").inputValue(),"另一条草稿");
  assert.equal(await frame.getByRole("dialog").count(),0);
  await page.close();
  for(const mode of ["noText","deniedDraft","standard"]) {
    const entry=fileEntry({file});
    const current=await mount(entry,mode);
    command("locate",{surfaceId:entry.structuredContent.surfaceId,ids:["node-0"]});
    const supported=mode==="standard";
    assert.equal(await current.chat.getAttribute("aria-label"),supported?"加入对话":"复制选区引用");
    await current.chat.click();
    if(supported) await current.page.locator("#chips span").waitFor();
    const options=await current.page.evaluate(()=>window.messages.map(message=>message._meta["openai/message"]));
    assert.deepEqual(options,supported?[{target:"active",send:false}]:[]);
    await current.page.close();
  }
  console.log("PASS file entry, 13 selected, explicit draft over context, remove and re-add, no send, reject invalid shortcuts");
}

async function checkResidentBridge(uri) {
  const prior=JSON.parse(await readFile(join(previousDist,"build.json"),"utf8"));
  if(!["2.4.6","2.4.7","2.4.8","2.4.9"].includes(prior.version)) return;
  const installation=join(directory,"resident");
  await cp(resolve(previous),installation,{recursive:true});
  const resident=spawn(process.execPath,[join(installation,"bridge.mjs")],{env,stdio:["pipe","pipe","inherit"]});
  const lines=createInterface({input:resident.stdout})[Symbol.asyncIterator]();
  const timeout=setTimeout(()=>resident.kill(),15000);
  let id=0;
  async function call(method,params={}) {
    resident.stdin.write(JSON.stringify({jsonrpc:"2.0",id:++id,method,params})+"\n");
    const response=JSON.parse((await lines.next()).value);
    assert.equal(response.id,id);
    return response;
  }
  try {
    const init=await call("initialize",{protocolVersion:"2025-11-25"});
    assert.equal(init.result.serverInfo.version,prior.version);
    await cp(plugin,installation,{recursive:true});
    if(prior.version==="2.4.6") {
      const failure=await call("resources/read",{uri:"ui://local-canvas/editor-bcf8da344f36c314b3526cfc.html"});
      assert.equal(failure.error.code,-32002);
    }
    const entry=await call("resources/read",{uri});
    assert.equal(entry.result.contents[0].uri,uri);
    assert(entry.result.contents[0].text.includes(await readFile(join(plugin,"dist/panel.js"),"utf8")));
    console.log(`PASS resident ${prior.version} can serve the new installed panel at the shared entry`);
  } finally {
    clearTimeout(timeout);
    resident.stdin.end();
    if(resident.exitCode===null&&resident.signalCode===null) await once(resident,"exit");
  }
}

try {
  await once(server.stdout,"data");
  assert(rpc("initialize",{protocolVersion:"2025-11-25"}).capabilities.resources);
  const {tools}=rpc("tools/list");
  assert.deepEqual(tools.filter(item=>item._meta?.ui).map(item=>item.name),["canvas_open"]);
  const openTool=tools.find(item=>item.name==="canvas_open");
  const uri=openTool._meta.ui.resourceUri;
  assert.equal(uri,"ui://local-canvas/editor-d0954fbec4361a9b3a163afa.html");
  if(previousDist) await checkResidentBridge(uri);
  assert.equal(openTool.title,"本地画布");
  assert.deepEqual(openTool._meta["openai/ui"].entrypoints,[{type:"thread"},{type:"file",extensions:[".localcanvas"]}]);
  assert.deepEqual(openTool.outputSchema.required,["board","surfaceId","panelSurfaceId"]);
  assert.equal(openTool._meta["openai/ui"].preferredModelDisplayMode,"fullscreen");
  assert.deepEqual(tools.filter(item=>!item.inputSchema.required.includes("board")).map(item=>item.name),["canvas_open"]);
  const entry=()=>rpc("tools/call",{name:"canvas_open",arguments:{},_meta:{"openai/entrypoint":{type:"thread"}}});
  const blank=entry();
  assert.equal(blank.structuredContent.board,"画布");
  assert.deepEqual(JSON.parse(blank.content[0].text).boards,[]);
  assert.equal(rpc("tools/call",{name:"canvas_open",arguments:{board:"../"}}).isError,true);
  assert.equal(rpc("tools/call",{name:"canvas_read",arguments:{}}).isError,true);
  assert.equal(rpc("resources/list").resources[0].uri,uri);
  const opening=tool("canvas_open");
  assert.equal(opening._meta.ui.resourceUri,uri);
  const {surfaceId}=opening.structuredContent;
  const [resource]=rpc("resources/read",{uri}).contents;
  const identity=JSON.parse(await readFile(join(plugin,"dist/build.json"),"utf8"));
  for(const {build} of [identity,...identity.compatibleServers]) {
    const address=`ui://local-canvas/editor-${build}.html`;
    const alias=rpc("resources/read",{uri:address}).contents[0];
    assert.equal(alias.uri,address);
    assert.equal(alias.text,resource.text);
  }
  assert.throws(()=>rpc("resources/read",{uri:"ui://local-canvas/editor-000000000000000000000000.html"}),/未知画布资源/);
  assert.throws(()=>rpc("resources/read",{uri:42}),/无效的画布资源地址/);
  assert.throws(()=>rpc("resources/read",{uri:"canvas://panel/invalid"}),/画布窗口连接失败/);
  assert.throws(()=>rpc("resources/read",{uri:"canvas://selection/invalid"}),/画布附件登记失败/);
  assert.equal(resource.mimeType,"text/html;profile=mcp-app");
  assert.deepEqual(resource._meta.ui.csp.resourceDomains,[base]);
  assert(resource._meta["openai/ui"].permissions.loopbackNetwork);
  assert(!resource.text.includes(directory));
  const bootstrap=await readFile(join(plugin,"dist/panel.js"),"utf8");
  assert(bootstrap.length>0&&Buffer.byteLength(bootstrap)<16384);
  assert(resource.text.includes(bootstrap));
  assert(resource.text.indexOf(bootstrap)<resource.text.indexOf("/dist/editor.css"));
  assert(resource.text.indexOf(bootstrap)<resource.text.indexOf("/dist/editor.js"));
  const {resourceDomains,connectDomains}=resource._meta.ui.csp;
  const sources=resourceDomains.join(" ");
  const policy=`default-src 'none'; script-src ${sources} 'unsafe-inline'; style-src ${sources} 'unsafe-inline'; font-src ${sources} data:; img-src ${sources} data: blob:; connect-src ${connectDomains.join(" ")} data: blob:; worker-src blob:`;
  sandbox=await servePage(resource.text,{"content-security-policy":policy});
  for(const path of ["/","/boards","/health","/command"]) {
    const response=await fetch(base+path,{headers:{Origin:sandbox}});
    assert(!response.headers.has("access-control-allow-origin"));
  }
  const denied=await fetch(`${base}/command`,{method:"POST",headers:{Origin:sandbox,"Content-Type":"application/json","X-Canvas-Client":"bridge"},
    body:JSON.stringify({action:"panel-access",board,surfaceId})});
  assert.equal(denied.status,403);
  const access=JSON.parse(rpc("resources/read",{uri:`canvas://panel/${surfaceId}/${encodeURIComponent(board)}`}).contents[0].text);
  const address=`ws://127.0.0.1:${port}/live?board=${encodeURIComponent(board)}&surface=${surfaceId}&handoff=1&build=${access.build}`;
  const protocols=["canvas-v1",access.ticket];
  await rejectSocket(address);
  await rejectSocket(address.replace(encodeURIComponent(board),"wrong"),protocols);
  await rejectSocket(address.replace(surfaceId,crypto.randomUUID()),protocols);
  const onceOnly=new WebSocket(address,protocols,{origin:sandbox});
  await once(onceOnly,"message");
  onceOnly.close();
  await once(onceOnly,"close");
  await rejectSocket(address,protocols);
  console.log("PASS panel RPC, static asset policy, wrong window, wrong board and replay rejection");
  browser=await chromium.launch({channel:"chrome",headless:true});
  if(previousDist) {
    const desktop=await browser.newPage();
    const linked=command("open",{board:"兼容性"});
    await desktop.goto(linked.url);
    await desktop.locator("main canvas").first().waitFor();
    const linkedView=command("read",{board:linked.board,surfaceId:linked.surfaceId});
    assert.equal(linkedView.view.surface,"browser");
    assert.equal(linkedView.editingLocked,false);
    await desktop.close();
    console.log("PASS compatible prior server, new browser editor and working window binding");
  }
  const {page,frame,chat}=await mount(opening,"draft",true);
  const first=command("read",{surfaceId});
  assert.equal(first.view.surface,"panel");
  assert.equal(first.view.bridgeVersion,"2.4.10");
  assert.equal(first.view.selectionAction,"draft");
  assert.equal(first.view.selectionRequest,undefined);
  const ops=Array.from({length:23},(_,index)=>({op:"add",id:`node-${index}`,type:"rectangle",
    x:index%6*120,y:Math.floor(index/6)*80,width:92,height:58}));
  command("apply",{surfaceId,revision:first.revision,ops});
  const ids=ops.slice(0,22).map(item=>item.id);
  command("locate",{surfaceId,ids});
  const raw=()=>readFile(join(directory,`${board}.excalidraw`),"utf8");
  const before=await raw();
  await chat.dblclick();
  await frame.getByText("已加入当前草稿 · 22 项",{exact:true}).waitFor();
  const messages=await page.evaluate(()=>window.messages);
  assert.deepEqual(command("read",{surfaceId}).view.selectionRequest,{status:"accepted",count:22});
  assert.equal(messages.length,1);
  assert.deepEqual(messages[0]._meta,{"openai/message":{target:"active",send:false}});
  assert.equal(messages[0].role,"user");
  assert.equal(messages[0].content.length,1);
  assert.equal(messages[0].content[0]._meta["openai/group"].title,"选区草稿 · 22 项");
  const text=messages[0].content[0].text;
  assert.match(text,/^@画布「选区草稿」· 22 项 #[a-f0-9]{24} $/);
  assert.equal(await page.locator("#chips span").innerText(),"选区草稿 · 22 项");
  assert.equal(await page.locator("#chat textarea").inputValue(),"已经写好的修改要求");
  await page.getByRole("button",{name:"移除选区"}).click();
  await chat.click();
  await page.locator("#chips span").waitFor();
  assert.equal(await page.evaluate(()=>window.messages.length),2);
  assert.equal(await page.locator("#chat textarea").inputValue(),"已经写好的修改要求");
  assert.equal(await chat.evaluate(()=>window.copied),undefined);
  assert.equal(await raw(),before);
  const selectionRef=text.trim().split("#")[1];
  const scoped=command("read",{selectionRef});
  assert.deepEqual(scoped.selected,[...ids].sort());
  assert.equal(scoped.surfaceId,surfaceId);
  assert.throws(()=>command("apply",{selectionRef,surfaceId,revision:scoped.revision,
    ops:[{op:"update",id:"node-22",opacity:50}]}),/选区/);
  const second=entry();
  assert.equal(second.structuredContent.board,board);
  const other=second.structuredContent.surfaceId;
  assert.notEqual(other,surfaceId);
  const peer=await mount(second,"untracked");
  assert.equal(command("read",{surfaceId:other}).view.selectionAction,"clipboard");
  assert.throws(()=>command("read",{surfaceId:other,selectionRef}),/引用|窗口/);
  command("locate",{surfaceId:other,ids:["node-22"]});
  await peer.chat.click();
  assert.equal(await peer.page.evaluate(()=>window.messages.length),0);
  assert.match(await peer.chat.evaluate(()=>window.copied),/^@画布「选区草稿」· 1 项 #[a-f0-9]{12} $/);
  assert.equal(await peer.page.locator("#chips").innerText(),"");
  await peer.page.close();
  console.log("PASS 22 selected, one active draft attachment, original text intact, no send, no cross-window edits, unsupported draft fallback");
  await checkContext("context",ids);
  await checkShortcut(ids);
  await frame.locator("main canvas").last().click({position:{x:12,y:260}});
  await chat.waitFor({state:"detached"});
  assert.deepEqual(command("read",{surfaceId,selectedOnly:true}).selected,[]);
  assert.equal(command("read",{selectionRef}).revision,scoped.revision);
  assert.equal(await frame.getByText(/原附件已失效/).count(),0);
  assert.equal(await page.locator("#chips span").innerText(),"选区草稿 · 22 项");
  command("locate",{surfaceId,ids:["node-0"]});
  await page.evaluate(()=>{window.active="other"});
  await chat.click();
  await frame.getByText("未能添加，请在当前会话的画布面板重试",{exact:true}).waitFor();
  assert.deepEqual(command("read",{surfaceId}).view.selectionRequest,{status:"rejected",count:1});
  assert.equal(await page.locator("#other textarea").inputValue(),"另一条草稿");
  assert.equal(await page.locator("#other span").count(),0);
  assert.equal(await frame.getByText(/已加入当前草稿/).count(),0);
  assert.equal(await frame.getByRole("dialog").count(),0);
  await page.evaluate(()=>{window.active="chat"});
  command("locate",{surfaceId,ids:["node-3"]});
  await page.evaluate(()=>{window.deny=true});
  await chat.click();
  await page.waitForFunction(()=>window.messages.length===4);
  await frame.getByText("未能添加，请在当前会话的画布面板重试",{exact:true}).waitFor();
  assert.equal(await frame.getByRole("dialog").count(),0);
  await page.evaluate(()=>{window.deny=false;window.pause=true});
  command("locate",{surfaceId,ids:["node-1"]});
  await chat.click();
  await page.waitForFunction(()=>window.replies.length===1);
  assert.equal(await chat.getAttribute("aria-busy"),"true");
  assert.deepEqual(command("read",{surfaceId}).view.selectionRequest,{status:"pending",count:1});
  await chat.evaluate(button=>button.click());
  assert.equal(await page.evaluate(()=>window.messages.length),5);
  await chat.evaluate(()=>window.postMessage({jsonrpc:"2.0",id:"fake",result:{}},"*"));
  command("locate",{surfaceId,ids:["node-2"]});
  await page.evaluate(()=>window.replies.pop()({result:{}}));
  assert.equal(command("read",{surfaceId}).view.selectionRequest,undefined);
  await chat.click();
  await frame.getByText("未收到回执，请先检查当前草稿",{exact:true}).waitFor({timeout:8000});
  assert.deepEqual(command("read",{surfaceId}).view.selectionRequest,{status:"unknown",count:1});
  assert.equal(await page.evaluate(()=>window.messages.length),6);
  assert.equal(await page.locator("#chips span").count(),1);
  assert.equal(await raw(),before);
  await frame.locator("button.board").click();
  await frame.getByRole("textbox",{name:"画布名称"}).fill("画布");
  await frame.getByRole("button",{name:"新建",exact:true}).click();
  await frame.locator("button.board").filter({hasText:"画布"}).waitFor();
  await frame.locator("main canvas").first().waitFor();
  const switched=command("read",{surfaceId});
  assert.equal(switched.board,"画布");
  command("apply",{board:switched.board,surfaceId,revision:switched.revision,ops:[ops[0]]});
  const multiple=entry();
  assert.equal(multiple.structuredContent.board,"画布-2");
  assert.deepEqual(JSON.parse(multiple.content[0].text).boards.sort(),[board,"画布"].sort());
  assert.equal(await raw(),before);
  checkIdentities();
  await checkLegacyPanel();
  await checkLiveGroups("draft");
  await checkLiveGroups("context");
  await checkContextNotifications();
  await checkPartialBindings();
  await checkAttachmentTargets();
  await checkDraftGroups();
  await checkDraftReceipts();
  await checkDraftReconnect();
  await checkBrowserReference();
  await checkStore();
  await checkRecoveryGuards();
  await checkPersistentGroups("context");
  const restart=await checkPersistentGroups("draft");
  await page.close();
  const stopped=once(server,"exit");
  server.kill();
  await stopped;
  server=startServer();
  await once(server.stdout,"data");
  const restarted=await draftPanel(restart.name);
  restarted.readScope(restart.first,restart.firstIds);
  await restarted.page.close();
  console.log("PASS original attachment after a local service restart");
  await Promise.all([mount(null),mount({isError:true})]);
  assert.deepEqual(errors,[]);
  console.log("PASS thread entry with zero, one or multiple boards, no file on open, failed and missing tool result");
  console.log("PASS host rejection, delayed acknowledgment, no retry on timeout, expired selections and in-panel board switch");
} finally {
  await browser?.close();
  for(const item of pages) item.close();
  server.kill();
  await rm(directory,{recursive:true,force:true});
}
