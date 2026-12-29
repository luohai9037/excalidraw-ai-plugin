import {chromium} from "../outputs/Canvas/node_modules/playwright-core/index.mjs";
import {spawn,execFileSync} from "node:child_process";
import {resolve} from "node:path";
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import assert from "node:assert/strict";
import {once} from "node:events";
const folder=mkdtempSync(resolve("work/tmp-"));
const port=47639;
const url=`http://127.0.0.1:${port}`;
const env={...process.env,CANVAS_PORT:port,CANVAS_DIR:folder};
const server=spawn(process.execPath,["outputs/Canvas/plugin/dist/server.cjs"],{env,stdio:["ignore","pipe","inherit"]});
await once(server.stdout,"data");
const rpc=(name,args)=>JSON.parse(JSON.parse(execFileSync(process.execPath,["outputs/Canvas/plugin/bridge.mjs"],{
  input:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}})+"\n",env,encoding:"utf8"
})).result.content[0].text);
const browser=await chromium.launch({channel:"chrome",headless:true});
try {
  const health=await (await fetch(`${url}/health`)).json();
  assert.equal(health.host,"codex");
  assert.equal(health.version,"2.4.10");
  const page=await browser.newPage({viewport:{width:690,height:800}});
  const waitWritable=async(scope,status)=>{
    const bar=scope.locator(`header.studio-bar[data-status="${status}"]`);
    await bar.waitFor({timeout:4000});
    assert(!await bar.locator('button[aria-label="导入 SVG"]').isDisabled());
  };
  const errors=[];
  page.on("pageerror",error=>{errors.push(error); console.error(error)});
  page.on("console",message=>{if(["warning","error"].includes(message.type()) && errors.length<6) console.error(message.text().slice(0,280))});
  page.on("response",response=>{if(response.status()>=400) console.log(response.status(),response.url().slice(0,130))});
  let board="验证";
  const endpoint=rpc("canvas_open",{board}).url;
  const command=async(action,extra={})=>(await fetch(`${url}/command`,{method:"POST",headers:{"content-type":"application/json","x-canvas-client":"bridge"},body:JSON.stringify({board,action,...extra})})).json();
  const savedScene=()=>JSON.parse(readFileSync(resolve(folder,`${board}.excalidraw`),"utf8"));
  let state;
  const review=async(result,accept)=>{
    assert(result.preview?.pending&&result.preview.requiresUserConfirmation);
    assert.equal(result.revision,state.revision);
    const pending=await command("read");
    assert(pending.preview?.pending);
    assert.equal(pending.revision,state.revision);
    assert.deepEqual(pending.elements,state.elements);
    await page.locator(".preview-image canvas").waitFor({timeout:8000});
    await page.getByRole("button",{name:accept?"接受修改":"放弃",exact:true}).click();
    await page.locator(".preview-box").waitFor({state:"detached",timeout:4000});
    if(accept) {
      await page.waitForTimeout(260);
      await waitWritable(page,"已保存");
    }
    const after=await command("read");
    assert(!after.preview);
    if(accept) assert.notEqual(after.revision,state.revision);
    else {
      assert.equal(after.revision,state.revision);
      assert.deepEqual(after.elements,state.elements);
    }
    return after;
  };
  const run=async(action,extra={})=>{
    const result=await command(action,{revision:state?.revision,...extra});
    if(result.error) throw Error(result.error);
    const preview=action==="preview"||extra.previewOnly===true;
    if(preview||action==="apply"&&extra.ops.some(operation=>operation.op==="delete")) {
      state=await review(result,!preview);
    } else {
      assert(!result.preview);
      if(["apply","insert","import"].includes(action)) {
        const saved=await command("read");
        assert(saved.saved&&!saved.preview);
        assert.equal(saved.revision,result.revision);
        assert.equal(await page.locator(".preview-box").count(),0);
      }
      state=result;
    }
    console.log(action,state.elements.length,state.selected,state.mode||"");
    return state;
  };
  const wait=()=>page.waitForTimeout(400);
  await page.goto(endpoint);
  await page.waitForSelector(".excalidraw canvas",{timeout:6000});
  await wait();
  state=rpc("canvas_read",{board});
  const ops=[
    {op:"add",type:"rectangle",id:"box1",text:"控制面",x:0,y:0,width:140,height:72,backgroundColor:"#e4edff"},
    {op:"add",type:"ellipse",id:"box2",text:"测试",x:250,y:0,width:140,height:72},
    {op:"add",type:"arrow",id:"edge",from:"box1",to:"box2"}
  ];
  state=rpc("canvas_apply",{board,revision:state.revision,ops});
  assert(!state.preview);
  console.log(state);
  assert.equal(state.elements.length,3);
  assert.equal(state.elements[2].from,"box1");
  await wait();
  const coords=await page.evaluate(()=>{
    const canvas=document.querySelector("canvas.excalidraw__canvas.static")||document.querySelector("canvas");
    const context=canvas.getContext("2d");
    const pixels=context.getImageData(0,0,canvas.width,canvas.height).data;
    let left=Infinity,right=0,top=Infinity,bottom=0;
    for(let offset=0;offset<pixels.length;offset+=4) {
      if(pixels[offset]===228&&pixels[offset+1]===237&&pixels[offset+2]===255) {
        const col=offset/4%canvas.width,row=Math.floor(offset/4/canvas.width);
        left=Math.min(col,left);right=Math.max(col,right);top=Math.min(row,top);bottom=Math.max(row,bottom);
      }
    }
    const bounds=canvas.getBoundingClientRect();
    return [bounds.left+(left+right)/2/devicePixelRatio,bounds.top+(top+bottom)/2/devicePixelRatio];
  });
  console.log("drag",coords);
  await page.mouse.move(...coords);
  await page.mouse.down();
  await page.mouse.move(coords[0]+18,coords[1]+75,{steps:10});
  await page.mouse.up();
  await wait();
  const old=state;
  state=rpc("canvas_read",{board});
  assert(state.selected.includes("box1"));
  const box=()=>state.elements.find(item=>item.id==="box1");
  assert(box().y>20);
  assert((await command("apply",{revision:old.revision,ops:[{op:"delete",id:"box1"}]})).error);
  const moved=box().y;
  await waitWritable(page,"已保存");
  const title=await page.locator("header.studio-bar > .studio-anchor").boundingBox();
  await page.mouse.click(title.x+title.width+13,title.y+title.height/2);
  const afterClick=rpc("canvas_read",{board});
  assert.deepEqual(afterClick.selected,state.selected);
  assert.equal(afterClick.revision,state.revision);
  state=rpc("canvas_apply",{board,revision:state.revision,selectedOnly:true,
    ops:[{op:"update",id:"box1",text:"控制节点",backgroundColor:"#aaffff"}]});
  assert(!state.preview);
  assert.equal(await page.locator(".preview-box").count(),0);
  assert.equal(box().text,"控制节点");
  assert.equal(box().y,moved);
  assert.equal(rpc("canvas_read",{board}).revision,state.revision);
  console.log("PASS browser drag and selection → MCP read → direct selected-only update without moving the node");
  await page.keyboard.press("Meta+z");
  await wait();
  await run("read");
  assert.equal(box().text,"控制面");
  await run("apply",{reposition:true,ops:[{op:"update",id:"box1",x:60,text:"一号"}]});
  await wait();
  await page.reload();
  await wait();
  await run("read");
  assert.equal(box().text,"一号");
  assert.equal(box().x,60);
  const mirror=await browser.newPage();
  await mirror.goto(endpoint);
  await waitWritable(mirror,"已连接");
  assert.equal(await mirror.locator("header.studio-bar > .studio-anchor + .studio-grow:empty").count(),1);
  assert.equal(await mirror.locator(".editing-status,.state,#editing-hint,.studio-toast").count(),0);
  const mirrored=await command("read");
  assert.equal(mirrored.connectedWindows,2);
  assert.equal(mirrored.revision,state.revision);
  assert.notEqual(new URL(page.url()).searchParams.get("surface"),new URL(mirror.url()).searchParams.get("surface"));
  await mirror.close();
  const batch=[{op:"update",id:"box1",text:"主节点"},{op:"update",id:"box2",text:"工作节点"}];
  const append='<svg xmlns="http://www.w3.org/2000/svg"><rect x="3" width="30" height="70"/><text x="8" y="40">Hi</text></svg>';
  await run("preview",{ops:batch});
  await run("apply",{ops:batch,previewOnly:true});
  await run("apply",{ops:batch});
  assert.deepEqual(state.elements.slice(0,2).map(item=>item.text),["主节点","工作节点"]);
  await run("import",{svg:append,previewOnly:true});
  await run("insert",{key:"server",previewOnly:true});
  await run("export");
  const svg=readFileSync(state.svg,"utf8");
  assert(svg.includes("payload-start"));
  await run("import",{svg});
  assert.equal(state.elements.length,6);
  await run("import",{svg:append});
  assert.equal(state.elements.length,8);
  await run("import",{svg:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><path d="M0 0 L80 50 L100 0Z"/></svg>'});
  assert.equal(state.elements.at(-1).type,"line");
  await run("import",{svg:`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">
    <defs><linearGradient id="mix"><stop stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient></defs>
    <g transform="translate(10,20) scale(2)" style="fill:#336699">
      <rect x="5" y="3" width="25" height="20"/><circle cx="30" cy="20" r="8" fill="url(#mix)"/>
      <path d="M30 5 Q35 10 45 10" stroke="#113355" fill="none"/>
    </g><text x="100" y="80">独立文字</text></svg>`});
  const mixed=state.elements.slice(-4);
  assert.deepEqual(mixed.map(item=>item.type),["rectangle","image","line","text"]);
  assert.equal(mixed[0].width,50);
  assert.equal(mixed[0].backgroundColor,"#336699");
  assert(mixed[0].groupIds.length && mixed[0].groupIds[0]===mixed[2].groupIds[0]);
  assert(!mixed[3].groupIds);
  await run("export");
  assert(readFileSync(state.svg,"utf8").includes("data:image/svg+xml"));
  await run("apply",{ops:[{op:"update",id:"box2",text:"保留节点"},{op:"delete",id:"box1"}]});
  assert(!state.elements.some(item=>item.id==="edge"||item.id==="box1"));
  assert.equal(state.elements.find(item=>item.id==="box2").text,"保留节点");
  const beforeInsert=state.elements.length;
  await run("insert",{key:"server"});
  assert(state.elements.length>beforeInsert);
  console.log("PASS direct Codex batch, SVG append and insert, explicit previews and mixed deletion");
  const original=process.argv[2];
  if(original) {
    const source=readFileSync(original,"utf8");
    const before=state.elements.length;
    const transfer=await page.evaluateHandle(svg=>{
      const data=new DataTransfer();
      data.items.add(new File([svg],"import.svg",{type:"image/svg+xml"}));
      return data;
    },source);
    await page.locator("main canvas").last().dispatchEvent("dragover",{dataTransfer:transfer});
    await page.locator("main canvas").last().dispatchEvent("drop",{dataTransfer:transfer});
    await wait();
    await run("read");
    const imported=state.elements.slice(before);
    console.log("dragged",Object.fromEntries([...new Set(imported.map(item=>item.type))].map(type=>[type,imported.filter(item=>item.type===type).length])));
    assert.equal(imported.filter(item=>item.type==="text").length,26);
    assert.equal(imported.filter(item=>item.type==="rectangle").length,26);
    assert.equal(imported.filter(item=>item.type==="image").length,0);
    assert.equal(imported.filter(item=>item.type==="arrow").length,(source.match(/marker-end=/g)||[]).length);
    assert.equal(imported.length,80);
    assert(imported.some(item=>item.strokeStyle==="dashed"&&item.strokeColor==="#64748b"));
    const label=imported.find(item=>item.type==="text"&&item.groupIds?.length);
    assert(label);
    await run("apply",{ops:[{op:"update",id:label.id,text:"测试改字"}]});
    assert.equal(state.elements.find(item=>item.id===label.id).text,"测试改字");
    await run("export");
    const exported=readFileSync(state.svg,"utf8");
    const total=state.elements.length;
    await run("import",{svg:exported});
    assert.equal(state.elements.length,2*total);
    assert(state.elements.slice(total).some(item=>item.text==="测试改字"&&item.groupIds?.length));
    await page.reload();
    await wait();
    await run("read");
    assert.equal(state.elements.length,2*total);
  }
  await page.setViewportSize({width:375,height:700});
  await wait();
  assert(await page.evaluate(()=>document.querySelector("header").scrollWidth<=innerWidth));
  board="字体";
  const specimen=readFileSync("outputs/山海字谱-多字体拖拽测试.svg","utf8");
  await page.addInitScript(()=>{
    window.drawnFonts=[];
    const draw=CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText=function(text,...args) {
      if(text.startsWith("春风")||text.startsWith("Spring Tide")) window.drawnFonts.push(this.font);
      return draw.call(this,text,...args);
    };
  });
  await page.setViewportSize({width:1180,height:1670});
  await page.goto(rpc("canvas_open",{board}).url);
  await wait();
  const transfer=await page.evaluateHandle(svg=>{
    const data=new DataTransfer();
    data.items.add(new File([svg],"test.svg",{type:"image/svg+xml"}));
    return data;
  },specimen);
  await page.locator("main canvas").last().dispatchEvent("drop",{dataTransfer:transfer});
  await wait();
  await run("read");
  assert.equal(state.elements.length,222);
  const samples=state.elements.filter(item=>item.fontSize>=54);
  assert.equal(new Set(samples.map(item=>item.fontFamily)).size,20);
  assert.equal(state.elements.filter(item=>item.type==="text").length,95);
  assert.equal(state.elements.filter(item=>item.locked).length,0,"拖入字谱时应可编辑整页底色和所有横条");
  assert(!savedScene().elements.some(item=>item.locked));
  const drawn=await page.evaluate(()=>[...new Set(window.drawnFonts)]);
  console.log("Rendered fonts",drawn);
  for(const item of samples) assert(drawn.some(font=>font.includes(item.fontFamily)),item.fontFamily);
  const second=samples[1];
  const distinct=await page.evaluate(families=>{
    const canvas=document.createElement("canvas");
    canvas.width=600;
    canvas.height=100;
    const context=canvas.getContext("2d");
    return new Set(families.map((family,index)=>{
      context.clearRect(0,0,600,100);
      context.font=`60px "${family}"`;
      context.fillText(index<16?"春风入画，山海有声":"Spring Tide 08",0,72);
      return canvas.toDataURL();
    })).size;
  },samples.map(item=>item.fontFamily));
  console.log("Distinct glyph samples",distinct);
  assert.equal(distinct,20);
  const locate=()=>page.evaluate(()=>{
    const canvas=document.querySelector("canvas.excalidraw__canvas.static");
    const pixels=canvas.getContext("2d").getImageData(0,0,canvas.width,canvas.height).data;
    let left=Infinity,right=0,top=Infinity;
    for(let offset=0;offset<pixels.length;offset+=4) {
      if(pixels[offset]===250&&pixels[offset+1]===247&&pixels[offset+2]===236) {
        const col=offset/4%canvas.width,row=Math.floor(offset/4/canvas.width);
        left=Math.min(col,left);right=Math.max(col,right);top=Math.min(row,top);
      }
    }
    const bounds=canvas.getBoundingClientRect();
    const scale=(right-left+1)/2060;
    return {left:bounds.left+left/devicePixelRatio,top:bounds.top+top/devicePixelRatio,scale:scale/devicePixelRatio};
  });
  let point=await locate();
  const center=item=>[point.left+(item.x+item.width/2)*point.scale,point.top+(item.y+item.height/2)*point.scale];
  console.log("text point",point,center(second));
  const input=page.locator("textarea[data-type=wysiwyg]");
  const picker=page.getByLabel("本机字体");
  await page.mouse.click(...center(second));
  await wait();
  await run("read");
  assert.deepEqual(state.selected,[second.id]);
  assert.equal(await picker.inputValue({timeout:1500}),"STFangsong");
  await page.mouse.dblclick(...center(second));
  await input.waitFor({timeout:2000});
  assert.match(await input.evaluate(element=>getComputedStyle(element).fontFamily),/STFangsong/);
  await input.press("Meta+a");
  await page.keyboard.insertText("仿宋行改字验证");
  await input.press("Escape");
  await wait();
  await run("read");
  const edited=()=>state.elements.find(item=>item.id===second.id);
  assert.equal(edited().text,"仿宋行改字验证");
  for(const key of ["fontFamily","fontSize","strokeColor","svgAnchor","svgWeight"]) assert.equal(edited()[key],second[key],key);
  const anchorPosition=item=>item.x+item.width*({start:0,middle:0.5,end:1}[item.svgAnchor]??0);
  assert(Math.abs(anchorPosition(edited())-anchorPosition(second))<0.01);
  assert(Math.abs(edited().y+edited().height/2-second.y-second.height/2)<0.01);
  await page.mouse.click(...center(edited()));
  await picker.selectOption("Kaiti SC",{timeout:2000});
  await wait();
  await run("read");
  assert.equal(edited().fontFamily,"Kaiti SC");
  const grouped=state.elements.find(item=>item.text==="仿宋");
  await page.mouse.dblclick(...center(grouped));
  await input.waitFor({timeout:2000});
  assert.equal(await input.inputValue(),"仿宋");
  await input.press("Escape");
  await wait();
  await page.reload();
  await wait();
  await run("read");
  assert.equal(edited().text,"仿宋行改字验证");
  assert.equal(edited().fontFamily,"Kaiti SC");
  await page.setViewportSize({width:420,height:800});
  await page.getByLabel("适应画布").click();
  await wait();
  point=await locate();
  await page.mouse.dblclick(...center(edited()));
  await input.waitFor({timeout:2000});
  assert.equal(await input.inputValue(),"仿宋行改字验证");
  await input.press("Escape");
  await wait();
  await page.mouse.click(...center(edited()));
  const bounds=await picker.boundingBox({timeout:1800});
  assert(bounds.x>=0&&bounds.x+bounds.width<=420);
  await page.setViewportSize({width:1180,height:1670});
  await wait();
  await run("read");
  await run("apply",{ops:[{op:"update",id:second.id,fontFamily:"仿宋",text:"插件改字"}]});
  assert.equal(edited().fontFamily,"STFangsong");
  await run("export");
  const output=readFileSync(state.svg,"utf8");
  assert.match(output,/font-family="STFangsong/);
  await run("import",{svg:output});
  assert.equal(state.elements.filter(item=>item.text==="插件改字"&&item.fontFamily==="STFangsong").length,2);
  const saved=savedScene();
  const image=saved.elements.find(item=>item.type==="image");
  board="旧图";
  const file={...saved.files[image.fileId],dataURL:`data:image/svg+xml;base64,${Buffer.from(specimen).toString("base64")}`};
  const oldImage={...image,x:17,y:93,width:515,height:705,customData:undefined,groupIds:[]};
  writeFileSync(resolve(folder,`${board}.excalidraw`),JSON.stringify({...saved,elements:[oldImage],files:{[image.fileId]:file}}));
  await page.goto(rpc("canvas_open",{board}).url);
  await wait();
  await page.mouse.click(590,850);
  await page.getByText("拆分 SVG",{exact:true}).click({timeout:2500});
  await wait();
  await run("read");
  assert.equal(state.elements.length,222);
  assert.equal(state.elements[0].x,17);
  assert.equal(state.elements[0].width,515);
  assert(!state.elements.some(item=>item.locked),"拆分 SVG 不应自动锁定背景");
  await page.keyboard.press("Meta+z");
  await wait();
  await run("read");
  assert.equal(state.elements.length,1);
  assert.equal(state.elements[0].id,oldImage.id);
  await run("apply",{ops:[{op:"add",id:"custom",type:"text",text:"自选字体",fontFamily:"Georgia"}]});
  await page.reload();
  await wait();
  await run("read");
  assert.equal(state.elements.find(item=>item.id==="custom").fontFamily,"Georgia");
  board="粘贴";
  await page.goto(rpc("canvas_open",{board}).url);
  await wait();
  await page.mouse.click(590,850);
  const paste=async payload=>{
    const intercepted=await page.evaluate(({plain,html,svg,files=[]})=>{
      const data=new DataTransfer();
      if(plain) data.setData("text/plain",plain);
      if(html) data.setData("text/html",html);
      if(svg) data.setData("image/svg+xml",svg);
      for(const file of files) data.items.add(new File([file.source],file.name,{type:file.type}));
      const event=new ClipboardEvent("paste",{clipboardData:data,bubbles:true,cancelable:true});
      document.activeElement.dispatchEvent(event);
      return event.defaultPrevented;
    },payload);
    await wait();
    return intercepted;
  };
  const simple='<svg xmlns="http://www.w3.org/2000/svg" width="300" height="140"><rect width="300" height="140" fill="#ffefdd"/><text x="20" y="44" font-family="Songti SC">山海</text></svg>';
  const svgFile={name:"一张.svg",type:"image/svg+xml",source:specimen};
  assert(await paste({files:[svgFile],plain:specimen}));
  await run("read");
  assert.equal(state.elements.length,222);
  assert.equal(state.elements.filter(item=>item.type==="text").length,95);
  assert(!state.elements.some(item=>item.locked),"粘贴字谱时底色和横条应全部解锁");
  assert.equal(new Set(state.elements.map(item=>item.fontFamily).filter(Boolean)).size,20);
  point=await locate();
  const pasted=state.elements.find(item=>item.fontFamily==="STFangsong");
  await page.mouse.dblclick(...center(pasted));
  await input.waitFor({timeout:2000});
  assert.equal(await input.inputValue(),pasted.text);
  await paste({plain:simple});
  assert.equal(await input.count(),1);
  await input.fill("粘贴后编辑成功");
  await input.press("Escape");
  await wait();
  await page.reload();
  await wait();
  await run("read");
  assert.equal(state.elements.length,222);
  assert.equal(state.elements.find(item=>item.id===pasted.id).text,"粘贴后编辑成功");
  assert(!state.elements.some(item=>item.locked),"重开工程后不应重新上锁");
  await page.mouse.click(100,500);
  const dataUrl=`data:image/svg+xml;base64,${Buffer.from(simple).toString("base64")}`;
  for(const payload of [
    {plain:`<?xml version="1.0"?>\n<!-- SVG -->\n${simple}`},
    {svg:simple},
    {plain:"```svg\n"+simple+"\n```"},
    {plain:`data:image/svg+xml,${encodeURIComponent(simple)}`},
    {html:`<div>${simple}</div>`},
    {html:`<img src="${dataUrl}">`},
    {files:[{name:"preview.png",source:"preview",type:"image/png"},{name:"file.svg",source:simple,type:""}]}
  ]) {
    assert(await paste(payload));
    await run("read");
    assert.equal(state.elements.length,224);
    assert(!state.elements.at(-2).locked,"粘贴完整 SVG 底色应解锁");
    assert.equal(state.elements.at(-1).fontFamily,"Songti SC");
    assert.equal(state.elements.at(-1).text,"山海");
    await page.keyboard.press("Meta+z");
    await wait();
    await run("read");
    assert.equal(state.elements.length,222);
  }
  const unchanged=state.revision;
  assert(await paste({files:[svgFile,svgFile]}));
  assert(await paste({plain:"<svg><broken></svg>"}));
  await run("read");
  assert.equal(state.elements.length,222);
  assert.equal(state.revision,unchanged);
  await page.evaluate(source=>{
    Object.defineProperty(navigator,"clipboard",{configurable:true,value:{
      read:async()=>[new ClipboardItem({"text/plain":new Blob([source],{type:"text/plain"})})]
    }});
  },simple);
  await page.mouse.click(90,380,{button:"right"});
  await page.locator(".context-menu-item__label").filter({hasText:/^粘贴$/}).click({timeout:2000});
  await wait();
  await run("read");
  assert.equal(state.elements.length,224);
  assert(!state.elements.at(-2).locked,"右键粘贴的底色应解锁");
  assert.equal(state.elements.at(-1).fontFamily,"Songti SC");
  await page.mouse.click(590,850);
  await paste({plain:"普通文字"});
  await run("read");
  assert.equal(state.elements.at(-1).text,"普通文字");
  const copy=savedScene().elements.at(-1);
  await paste({plain:JSON.stringify({type:"excalidraw/clipboard",elements:[{...copy,locked:true}],files:{}})});
  await run("read");
  assert.equal(state.elements.filter(item=>item.text==="普通文字").length,2);
  assert(!state.elements.at(-1).locked,"原生剪贴板中的锁定元素粘贴成可编辑副本");
  assert.notEqual(state.elements.at(-1).id,copy.id);
  await page.evaluate(async()=>{
    const canvas=document.createElement("canvas");
    const blob=await new Promise(resolve=>canvas.toBlob(resolve));
    const data=new DataTransfer();
    data.items.add(new File([blob],"截图.png",{type:"image/png"}));
    document.activeElement.dispatchEvent(new ClipboardEvent("paste",{clipboardData:data,bubbles:true,cancelable:true}));
  });
  await wait();
  await run("read");
  assert.equal(state.elements.at(-1).type,"image");
  const pastedCount=state.elements.length;
  await page.locator("header .board").click();
  await page.locator("header input[name=board]").focus();
  assert.equal(await paste({plain:simple}),false);
  await run("read");
  assert.equal(state.elements.length,pastedCount);
  console.log("SVG clipboard PASS");
  board="样式";
  await page.goto(rpc("canvas_open",{board}).url);
  await page.waitForSelector("main canvas");
  await wait();
  await run("read");
  await run("preview",{ops:[{op:"add",type:"text",id:"draft",text:"仅预览"}]});
  await run("import",{svg:simple,previewOnly:true});
  await run("insert",{key:"server",previewOnly:true});
  assert.equal(state.elements.length,0);
  const requests=[];
  await page.route("**/blocked-svg/**",route=>{
    requests.push(route.request().url());
    return route.abort();
  });
  const html=String.raw`<div><style>.caption {display:none!important}</style>
    <svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="620" height="480">
      <style>
        @import url("/blocked-svg/global.css");
        @font-face {font-family:Injected;src:url("/blocked-svg/font.woff2")}
        :host {display:none!important}
        .caption {font-family:"Songti SC";font-size:23px;font-weight:bold;fill:#205080}
        .center {text-anchor:middle;fill:url(#flat);font-weight:500}
        .right {text-anchor:end;fill:url(#mono)}
        .unsafe {filter:url("/blocked-svg/filter.svg#bad");mask-image:image-set("/blocked-svg/mask.png" 1x);
          background-image:url("/blocked-svg/bg.png");--remote:url("/blocked-svg/paint");stroke:var(--remote)}
      </style>
      <defs>
        <clipPath id="room"><rect x="0" y="0" width="600" height="190"/></clipPath>
        <clipPath id="cut"><rect width="35" height="475"/></clipPath>
        <linearGradient id="flat"><stop stop-color="#346789"/><stop offset="1" stop-color="rgb(52,103,137)"/></linearGradient>
        <radialGradient id="mono"><stop stop-color="#763238"/></radialGradient>
        <linearGradient id="multi"><stop stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient>
        <linearGradient id="fade"><stop stop-color="red"/><stop offset="1" stop-color="red" stop-opacity=".2"/></linearGradient>
        <filter id="soft"><feGaussianBlur stdDeviation="1"/></filter>
      </defs>
      <rect width="6" height="6"/>
      <g transform="translate(10 0)" clip-path="url(#room)">
        <text x="20" y="45" class="caption">左侧</text>
        <text x="300" y="100" class="caption center">居中</text>
        <text x="570" y="155" class="caption right"><tspan font-weight="600">右侧</tspan></text>
      </g>
      <text x="20" y="215" class="unsafe" style="font-family:Georgia;fill:#345678;stroke:u\72l(/blocked-svg/line);
        cursor:url(/blocked-svg/cursor),auto" onclick="alert(1)">Safe</text>
      <image href="/blocked-svg/external.png" width="60" height="40"/>
      <use xlink:href="/blocked-svg/external.svg#part"/>
      <text x="310" y="270" text-anchor="middle" fill="url(#multi)" style="cursor:url(/blocked-svg/pointer),auto">多色渐变</text>
      <text x="20" y="315" fill="url(#fade)" stroke="url(/blocked-svg/stroke)"><tspan>透明度渐变</tspan></text>
      <text x="20" y="360" clip-path="url(#cut)">真实裁剪</text>
      <g filter="url(#soft)"><text x="20" y="405">模糊效果</text></g>
      <text x="20" y="450" fill="url(#multi)"><tspan>多段</tspan><tspan dx="5">文字</tspan></text>
      <text x="20" y="445" fill="none">无填充</text>
      <text opacity="0">隐藏文字</text>
    </svg></div>`;
  assert(await paste({html}));
  await waitWritable(page,"已保存");
  await run("read");
  const snapshot=savedScene();
  const labels=state.elements.filter(item=>item.type==="text");
  assert.deepEqual(labels.map(item=>item.text),["左侧","居中","右侧","Safe"]);
  assert(labels.every(item=>item.opacity>0&&item.strokeColor!=="transparent"));
  assert.equal(labels[3].strokeColor,"#345678");
  assert.equal(labels[3].fontFamily,"Georgia");
  const fragmentXml=(scene,item)=>Buffer.from(scene.files[item.fileId].dataURL.split(",")[1],"base64").toString("utf8");
  const fragments=snapshot.elements.filter(item=>item.type==="image").map(item=>{
    assert(item.customData?.svgFragment);
    return fragmentXml(snapshot,item);
  });
  assert.equal(fragments.length,5);
  for(const [index,[text,effect]] of [["多色渐变","multi"],["透明度渐变","fade"],["真实裁剪","cut"],["模糊效果","soft"],["多段","multi"]].entries()) {
    assert(fragments[index].includes(text)&&fragments[index].includes(`url(#${effect})`));
    assert.doesNotMatch(fragments[index],/blocked-svg|@import|@font-face|:host|onclick|--remote|javascript:/i);
  }
  assert.deepEqual(state.elements.filter(item=>item.type==="image").map(item=>item.svgSourceText),
    ["多色渐变","透明度渐变",undefined,"模糊效果",undefined]);
  const anchors=[
    ["start","left",30,"700","#205080"],["middle","center",310,"500","#346789"],["end","right",580,"600","#763238"]
  ];
  const checkAnchors=(items,scene,family)=>{
    const reference=scene.elements.find(item=>item.type==="rectangle").x;
    for(const [index,[anchor,align,position,weight,color]] of anchors.entries()) {
      const label=items.find(item=>item.id===labels[index].id);
      const stored=scene.elements.find(item=>item.id===label.id);
      assert.equal(label.fontFamily,family);
      assert.equal(label.strokeColor,color);
      assert.equal(label.svgAnchor,anchor);
      assert.equal(label.svgWeight,weight);
      assert.equal(stored.textAlign,align);
      assert.equal(stored.customData.svgWeight,weight);
      assert.equal(stored.customData.svgAnchor,anchor);
      const actual=label.x+label.width*index/2-reference;
      assert(Math.abs(actual-position)<0.01,`${anchor} 锚点应为 ${position}，实际为 ${actual}`);
    }
  };
  checkAnchors(labels,snapshot,"Songti SC");
  assert(labels.slice(0,3).every(item=>item.fontSize===23));
  const longer=labels.slice(0,3).map(item=>({op:"update",id:item.id,text:`${item.text}改成更长的文字验证定位`,fontFamily:"仿宋",fontSize:25}));
  await run("apply",{ops:longer});
  await page.reload();
  await wait();
  await run("read");
  checkAnchors(state.elements,savedScene(),"STFangsong");
  for(const [index,change] of longer.entries()) {
    const changed=state.elements.find(item=>item.id===change.id);
    assert.equal(changed.text,change.text);
    assert(changed.width>labels[index].width);
  }
  const sourceImage=state.elements.find(item=>item.svgSourceText==="多色渐变");
  const sourceStored=snapshot.elements.find(item=>item.id===sourceImage.id);
  const others=items=>items.filter(item=>item.id!==sourceImage.id);
  const untouched=others(state.elements);
  const replacement="居中的多色渐变文字 & <第二版>";
  const updateSource={op:"update",id:sourceImage.id,text:replacement};
  state=rpc("canvas_apply",{board,revision:state.revision,ops:[updateSource]});
  assert(!state.preview&&!state.error);
  const checkSource=()=>{
    const changed=state.elements.find(item=>item.id===sourceImage.id);
    assert.equal(changed.type,"image");
    assert.equal(changed.svgSourceText,replacement);
    assert(changed.width>sourceImage.width);
    assert(Math.abs(changed.x+changed.width/2-sourceImage.x-sourceImage.width/2)<1);
    assert.equal(state.elements.length,untouched.length+1);
    assert.equal(state.elements.filter(item=>item.type==="text").length,labels.length);
    assert.deepEqual(others(state.elements),untouched);
    const scene=savedScene();
    const stored=scene.elements.find(item=>item.id===sourceImage.id);
    assert.notEqual(stored.fileId,sourceStored.fileId);
    assert.equal(stored.customData.svgSourceText,replacement);
    assert.equal(scene.files[stored.fileId].id,stored.fileId);
    const xml=fragmentXml(scene,stored);
    assert.match(xml,/<linearGradient[^>]*id="multi"/);
    assert.match(xml,/fill="url\(#multi\)"/);
    assert.match(xml,/居中的多色渐变文字 &amp; &lt;第二版/);
    assert.doesNotMatch(xml,/blocked-svg|@import|@font-face|:host|onclick|--remote|javascript:/i);
  };
  checkSource();
  await wait();
  await page.keyboard.press("Meta+z");
  await wait();
  await run("read");
  assert.deepEqual(state.elements.find(item=>item.id===sourceImage.id),sourceImage);
  assert.equal(savedScene().elements.find(item=>item.id===sourceImage.id).fileId,sourceStored.fileId);
  await page.keyboard.press("Meta+Shift+z");
  await wait();
  await page.reload();
  await wait();
  await run("read");
  checkSource();
  const rejectSource=async(id,text)=>{
    const rejected=await command("apply",{revision:state.revision,ops:[{op:"update",id,text}]});
    assert(rejected.error);
    const after=await command("read");
    assert.equal(after.revision,state.revision);
    assert.deepEqual(after.elements,state.elements);
  };
  const images=state.elements.filter(item=>item.type==="image");
  await rejectSource(images[2].id,"不可抹去裁剪");
  await rejectSource(images[4].id,"不可合并多段");
  await rejectSource(sourceImage.id,"不是\n单行");
  const forged=structuredClone(snapshot);
  const forgedImages=forged.elements.filter(item=>item.type==="image");
  forgedImages[0].customData.svgSourceText="伪造原文";
  forgedImages[2].customData.svgSourceText="真实裁剪";
  forgedImages[4].customData.svgSourceText="多段文字";
  board="伪造分片";
  writeFileSync(resolve(folder,`${board}.excalidraw`),JSON.stringify(forged));
  await page.goto(rpc("canvas_open",{board}).url);
  await page.waitForSelector("main canvas");
  await wait();
  await run("read");
  for(const index of [0,2,4]) {
    const image=forgedImages[index];
    assert.equal(state.elements.find(item=>item.id===image.id).svgSourceText,image.customData.svgSourceText);
    await rejectSource(image.id,"拒绝伪造的可编辑标记");
    assert.equal(savedScene().elements.find(item=>item.id===image.id).fileId,image.fileId);
  }
  assert.deepEqual(requests,[]);
  console.log("PASS HTML SVG styles, fonts, anchors, editable gradient image, undo, redo, reload and rejected forged metadata");
  assert.equal((await fetch(`${url}/command`,{method:"POST",headers:{origin:"https://example.org"}})).status,403);
  assert.equal(errors.length,0);
  console.log("PASS");
} finally {
  await browser.close();
  server.kill();
  rmSync(folder,{recursive:true,force:true});
}
