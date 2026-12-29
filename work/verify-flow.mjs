import {chromium} from "../outputs/Canvas/node_modules/playwright-core/index.mjs";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {createServer} from "node:net";
import {tmpdir} from "node:os";
import {isAbsolute,join} from "node:path";
import {fileURLToPath} from "node:url";

const current=fileURLToPath(new URL("../outputs/Canvas/plugin",import.meta.url));
const baseline=process.argv[2]?.match(/^--baseline=(.+)$/)?.[1];
assert(process.argv.length===2||process.argv.length===3&&baseline&&isAbsolute(baseline),
  "用法：node work/verify-flow.mjs [--baseline=/绝对路径/旧版plugin]");
const variants=[
  ["订单","创建","发货","#087c69"],["文稿","撰写","发布","#413db4"],["行程","出发","抵达","#b04c19"],
  ["产品","设计","上线","#1c6bac"],["数据","采集","存储","#a63864"]
];

function verifyDisk(raw,elements) {
  const scene=JSON.parse(raw);
  assert.equal(scene.type,"excalidraw");
  const visible=scene.elements.filter(item=>!item.isDeleted);
  const labels=new Map(visible.filter(item=>item.containerId).map(item=>[item.containerId,item]));
  const keys=["id","type","x","y","width","height","text","strokeColor","backgroundColor","opacity","from","to","points"];
  const fields=item=>Object.fromEntries(keys.map(key=>[key,item[key]]));
  const shapes=visible.filter(item=>!item.containerId).map(item=>{
    const label=labels.get(item.id)??item;
    return fields({...item,text:label.originalText??label.text,from:item.startBinding?.elementId,to:item.endBinding?.elementId});
  });
  assert.deepEqual(shapes,elements.map(fields));
  assert.equal(new Set(visible.map(item=>item.id)).size,visible.length);
}

function verifyOps(before,after,ops) {
  const targets=new Set(ops.map(change=>change.id));
  const outside=item=>!targets.has(item.id);
  assert.deepEqual(after.elements.filter(outside),before.elements.filter(outside));
  assert.equal(after.elements.length,before.elements.length+ops.filter(change=>change.op==="add").length);
  for(const {op,id,...properties} of ops) {
    const actual=after.elements.find(item=>item.id===id);
    assert(actual,`${op} ${id}`);
    for(const [key,value] of Object.entries(properties)) assert.deepEqual(actual[key],value,`${id}.${key}`);
  }
}

async function exercise(page,root,folder,version) {
  const legacy=version==="2.1.0";
  const delivery={},protection={changedTarget:0,discardClicks:0,concurrentAndStale:0};
  const locate={samples:0,fullBytes:0,selectedOnlyBytes:0};
  const errors=[];
  let board,path,socket,surfaceId;
  page.setDefaultTimeout(6000);
  page.on("pageerror",error=>errors.push(error.message));
  page.on("websocket",connection=>{socket=connection});
  await page.route("**/*",route=>route.request().url().startsWith(root+"/")?route.continue():route.abort());
  const button=name=>page.getByRole("button",{name,exact:true});
  async function clickAndSave(control) {
    await Promise.all([
      socket.waitForEvent("framereceived",frame=>JSON.parse(frame.payload).type==="saved"),
      control.click()
    ]);
    const saved=page.locator(legacy?'.state.online[data-status="已保存"]':'header.studio-bar[data-status="已保存"]');
    await saved.waitFor();
    if(!legacy) assert(!await saved.locator('button[aria-label="导入 SVG"]').isDisabled());
  }
  async function command(action,params={}) {
    const response=await fetch(`${root}/command`,{method:"POST",redirect:"error",signal:AbortSignal.timeout(12000),
      headers:{"Content-Type":"application/json","X-Canvas-Client":"bridge"},body:JSON.stringify({board,action,surfaceId,...params})});
    const result=await response.json();
    if(result.error) throw Error(result.error);
    assert(response.ok,`${board} ${action} HTTP ${response.status}`);
    if(surfaceId) {
      assert.equal(result.board,board);
      assert.equal(result.surfaceId,surfaceId);
    }
    return result;
  }
  async function select(ids,before) {
    const {revision,selected,elements}=await command("locate",{ids});
    assert.deepEqual(selected,ids);
    assert.deepEqual(elements,before.elements);
    return {revision,selected,elements,raw:before.raw};
  }
  async function snapshot({pending=false,moved}={}) {
    const {revision,selected,elements,preview,view,saved,recentManual}=await command("read");
    assert(view.visible);
    if(!legacy) {
      assert.equal(saved,true);
      if(moved) assert(recentManual.some(item=>item.id===moved&&item.fields.includes("position")));
    }
    assert.equal(!!preview?.pending,pending);
    assert.equal(await page.locator(".preview-box").count(),Number(pending));
    const raw=await readFile(path,"utf8");
    verifyDisk(raw,elements);
    return {revision,selected,elements,raw};
  }
  async function checkPreview(result,before) {
    assert(result.preview?.pending&&result.preview.requiresUserConfirmation);
    assert.equal(result.revision,before.revision);
    await page.locator(".preview-image canvas").waitFor();
    assert.deepEqual(await snapshot({pending:true}),before);
  }
  async function deliver(name,before,action,params,review=false) {
    const totals=delivery[name]??={verified:0,forcedConfirmations:0};
    const result=await command(action,{revision:before.revision,...params});
    assert.equal(!!result.preview,review,`${version} ${board} ${name} 默认预览`);
    if(result.preview) {
      await checkPreview(result,before);
      await clickAndSave(button("接受修改"));
      totals.forcedConfirmations++;
    }
    const after=await snapshot();
    assert.notEqual(after.revision,before.revision);
    if(!result.preview) {
      assert.equal(result.revision,after.revision);
      assert.deepEqual(result.elements,after.elements.filter(item=>!params.selectedOnly||before.selected.includes(item.id)));
    }
    if(params.ops) verifyOps(before,after,params.ops);
    totals.verified++;
    return after;
  }
  for(const [index,[topic,start,end,color]] of variants.entries()) {
    board=`flow-${index+1}`;
    path=join(folder,`${board}.excalidraw`);
    surfaceId=undefined;
    const opened=await command("open");
    assert.equal(opened.path,path);
    surfaceId=opened.surfaceId;
    const url=new URL(opened.url);
    assert.equal(url.origin,root);
    assert.equal(url.searchParams.get("board"),board);
    if(!legacy) {
      assert(surfaceId);
      assert.equal(url.searchParams.get("surface"),surfaceId);
    }
    await page.goto(opened.url);
    await page.locator("main canvas").first().waitFor();
    const blank=await command("read");
    assert.deepEqual(blank.elements,[]);
    await assert.rejects(readFile(path),{code:"ENOENT"});
    const first=await deliver("空白首图",blank,"apply",{ops:[
      {op:"add",id:"title",type:"rectangle",text:topic,x:20,y:0,width:180,height:72},
      {op:"add",id:"source",type:"rectangle",text:start,x:20,y:160,width:180,height:100},
      {op:"add",id:"target",type:index%2?"ellipse":"rectangle",text:end,x:340+index*20,y:160,width:180,height:100},
      {op:"add",id:"edge",type:"arrow",from:"source",to:"target"}
    ]});
    assert((await command("read")).view.contentInView);
    const full=await command("locate",{ids:["title"]});
    const scoped=await command("locate",{ids:["title"],selectedOnly:true});
    assert.deepEqual(full.elements,first.elements);
    assert.deepEqual(scoped.selected,["title"]);
    assert.deepEqual(scoped.elements,full.elements.filter(item=>item.id==="title"));
    assert.equal(scoped.revision,full.revision);
    locate.samples++;
    locate.fullBytes+=Buffer.byteLength(JSON.stringify(full));
    locate.selectedOnlyBytes+=Buffer.byteLength(JSON.stringify(scoped));

    const position=12+index*5;
    await button("编辑属性").click();
    await page.getByLabel("Y 坐标",{exact:true}).fill(String(position));
    await clickAndSave(page.locator('[data-action="apply-properties"]'));
    await button("关闭面板").click();
    const manual=await snapshot({moved:"title"});
    assert.deepEqual(manual.selected,["title"]);
    assert.notEqual(manual.revision,scoped.revision);
    verifyOps(first,manual,[{op:"update",id:"title",y:position}]);
    const single=await deliver("选择后修改",manual,"apply",{selectedOnly:true,ops:[
      {op:"update",id:"title",text:`${topic}流程`,strokeColor:color}
    ]});
    assert.equal(single.elements.find(item=>item.id==="title").y,position);

    const ids=["source","target"];
    const selected=await select(ids,single);
    const batch=await deliver("已有画布批量调整",selected,"apply",{selectedOnly:true,
      ops:ids.map((id,offset)=>({op:"update",id,strokeColor:color,opacity:90-index*5-offset*10}))},legacy);
    if(!legacy) {
      await assert.rejects(command("apply",{revision:batch.revision,ops:[{op:"update",id:"title",y:0}]}),/手动位置/);
      assert.deepEqual(await snapshot({moved:"title"}),batch);
    }
    const width=140+index*10;
    const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="220" height="100">
      <rect width="${width}" height="70" fill="${color}" stroke="#334155"/>
      <text x="12" y="40" font-size="18" fill="#ffffff">${topic}附图</text></svg>`;
    const appended=await deliver("追加外部SVG",batch,"import",{svg},legacy);
    assert.deepEqual(appended.elements.slice(0,batch.elements.length),batch.elements);
    const added=appended.elements.slice(batch.elements.length);
    assert.equal(added.length,2);
    assert(added.some(item=>item.type==="rectangle"&&item.width===width&&item.backgroundColor===color));
    assert(added.some(item=>item.type==="text"&&item.text===`${topic}附图`&&!item.locked));

    const previous=await select(["title"],appended);
    const proposal={revision:previous.revision,selectedOnly:true,ops:[{op:"update",id:"title",text:`取消${topic}`}]};
    await checkPreview(await command("preview",proposal),previous);
    await button("放弃").click();
    protection.discardClicks++;
    await page.locator(".preview-box").waitFor({state:"detached"});
    assert.deepEqual(await snapshot(),previous);
    const target=index%2?"target":"source";
    const changed=await select([target],previous);
    assert.notEqual(changed.revision,previous.revision);
    await assert.rejects(command("apply",proposal),/已变化|版本过期/);
    await assert.rejects(command("apply",{...proposal,revision:changed.revision}),/超出.*选区/);
    assert.deepEqual(await snapshot(),changed);
    protection.changedTarget++;

    const [field,...choices]=[
      ["text",`${topic}甲`,`${topic}乙`],["strokeColor","#782450","#3917ac"],["opacity",44,51],
      ["backgroundColor","#c9e6ff","#fdecbb"],["strokeStyle","dotted","dashed"]
    ][index];
    const attempts=choices.map(value=>({revision:changed.revision,selectedOnly:true,
      ops:[{op:"update",id:target,[field]:value}]}));
    const results=await Promise.allSettled(attempts.map(params=>command("apply",params)));
    const winner=results.findIndex(result=>result.status==="fulfilled");
    assert(winner>=0,`${board} 并发写入均失败`);
    const loser=1-winner;
    assert.equal(results[loser].status,"rejected");
    assert.match(results[loser].reason.message,/尚未结束|正在处理其他操作|已变化|版本过期/);
    const saved=await snapshot();
    assert.equal(saved.revision,results[winner].value.revision);
    assert.notEqual(saved.revision,changed.revision);
    verifyOps(changed,saved,attempts[winner].ops);
    await assert.rejects(command("apply",attempts[loser]),/已变化|版本过期/);
    assert.deepEqual(await snapshot(),saved);
    protection.concurrentAndStale++;
    assert.deepEqual(errors,[]);
  }
  const groups=Object.values(delivery);
  const verified=groups.reduce((sum,group)=>sum+group.verified,0);
  const forcedConfirmations=groups.reduce((sum,group)=>sum+group.forcedConfirmations,0);
  const protectedCases=protection.changedTarget+protection.concurrentAndStale;
  assert.deepEqual([verified,protectedCases,forcedConfirmations,protection.discardClicks],[20,10,legacy?10:0,5]);
  return {version,trials:verified+protectedCases,manualPreviewClicks:forcedConfirmations+protection.discardClicks,
    delivery:{verified,direct:verified-forcedConfirmations,forcedConfirmations,groups:delivery},
    protection:{verified:protectedCases,...protection},locate};
}

async function run(plugin,version) {
  const listener=createServer().listen(0,"127.0.0.1");
  await once(listener,"listening");
  const {port}=listener.address();
  listener.close();
  await once(listener,"close");
  const root=`http://127.0.0.1:${port}`;
  const folder=await mkdtemp(join(tmpdir(),"canvas-flow-"));
  let server,browser;
  try {
    server=spawn(process.execPath,[join(plugin,"dist/server.cjs")],{cwd:folder,stdio:["ignore","pipe","inherit"],
      env:{HOME:folder,CANVAS_DIR:folder,CANVAS_PORT:String(port)}});
    await Promise.race([once(server.stdout,"data",{signal:AbortSignal.timeout(6000)}),
      once(server,"exit").then(()=>{throw Error(`${version} 测试服务启动失败`)})]);
    const health=await fetch(`${root}/health`,{redirect:"error",signal:AbortSignal.timeout(3000)});
    const status=await health.json();
    assert(health.ok&&status.service==="local-canvas"&&status.host==="codex");
    assert.equal(status.version,version);
    assert.equal(status.folder,folder);
    browser=await chromium.launch({channel:"chrome",headless:true,args:["--no-proxy-server"]});
    const page=await browser.newPage({viewport:{width:1180,height:820},locale:"zh-CN",serviceWorkers:"block"});
    return await exercise(page,root,folder,version);
  } finally {
    try {
      if(server?.pid&&server.exitCode===null&&!server.signalCode) {
        server.kill();
        await once(server,"exit");
      }
      await browser?.close();
    } finally {
      await rm(folder,{recursive:true,force:true});
    }
  }
}

console.log("本地 Chrome + /command，无模型。交付中的自动接受按人工确认计，主动预览的放弃点击单列。保护用例不计交付。");
if(baseline) console.log(JSON.stringify(await run(baseline,"2.1.0")));
console.log(JSON.stringify(await run(current,"2.4.10")));
