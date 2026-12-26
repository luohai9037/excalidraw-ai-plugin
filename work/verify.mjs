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
  const page=await browser.newPage({viewport:{width:690,height:800}});
  const errors=[];
  page.on("pageerror",error=>{errors.push(error); console.error(error)});
  page.on("console",message=>{if(["warning","error"].includes(message.type()) && errors.length<6) console.error(message.text().slice(0,280))});
  page.on("response",response=>{if(response.status()>=400) console.log(response.status(),response.url().slice(0,130))});
  let board="验证";
  const endpoint=rpc("canvas_open",{board}).url;
  const command=async(action,extra={})=>(await fetch(`${url}/command`,{method:"POST",headers:{"content-type":"application/json","x-canvas-client":"bridge"},body:JSON.stringify({board,action,...extra})})).json();
  let state;
  const run=async(action,extra={})=>{
    const result=await command(action,{revision:state?.revision,...extra});
    if(result.error) throw Error(result.error);
    state=result;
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
  await run("read");
  assert(state.selected.includes("box1"));
  const box=()=>state.elements.find(item=>item.id==="box1");
  assert(box().y>20);
  assert((await command("apply",{revision:old.revision,ops:[{op:"delete",id:"box1"}]})).error);
  const moved=box().y;
  await run("apply",{ops:[{op:"update",id:"box1",text:"控制节点",backgroundColor:"#aaffff"}]});
  assert.equal(box().text,"控制节点");
  assert.equal(box().y,moved);
  await page.keyboard.press("Meta+z");
  await wait();
  await run("read");
  assert.equal(box().text,"控制面");
  await run("apply",{ops:[{op:"update",id:"box1",x:60,text:"一号"}]});
  await wait();
  await page.reload();
  await wait();
  await run("read");
  assert.equal(box().text,"一号");
  assert.equal(box().x,60);
  const mirror=await browser.newPage();
  await mirror.goto(endpoint);
  await mirror.getByText("只读",{exact:true}).waitFor({timeout:4000});
  await mirror.close();
  await run("export");
  const svg=readFileSync(state.svg,"utf8");
  assert(svg.includes("payload-start"));
  await run("import",{svg});
  assert.equal(state.elements.length,6);
  await run("import",{svg:'<svg xmlns="http://www.w3.org/2000/svg"><rect x="3" width="30" height="70"/><text x="8" y="40">Hi</text></svg>'});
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
  await run("apply",{ops:[{op:"delete",id:"box1"}]});
  assert(!state.elements.some(item=>item.id==="edge"));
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
  assert.equal(state.elements.filter(item=>item.locked).length,13);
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
  for(const key of ["fontFamily","fontSize","strokeColor","x","y"]) assert.equal(edited()[key],second[key],key);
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
  const saved=JSON.parse(readFileSync(resolve(folder,`${board}.excalidraw`)));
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
  const simple='<svg xmlns="http://www.w3.org/2000/svg" width="300" height="140"><rect width="230" height="100" fill="#ffefdd"/><text x="20" y="44" font-family="Songti SC">山海</text></svg>';
  const svgFile={name:"一张.svg",type:"image/svg+xml",source:specimen};
  assert(await paste({files:[svgFile],plain:specimen}));
  await run("read");
  assert.equal(state.elements.length,222);
  assert.equal(state.elements.filter(item=>item.type==="text").length,95);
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
  const unchanged=state.revision;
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
    assert.equal(state.elements.at(-1).fontFamily,"Songti SC");
    assert.equal(state.elements.at(-1).text,"山海");
    await page.keyboard.press("Meta+z");
    await wait();
    await run("read");
    assert.equal(state.elements.length,222);
  }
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
  assert.equal(state.elements.at(-1).fontFamily,"Songti SC");
  await page.mouse.click(590,850);
  await paste({plain:"普通文字"});
  await run("read");
  assert.equal(state.elements.at(-1).text,"普通文字");
  const copy=JSON.parse(readFileSync(resolve(folder,`${board}.excalidraw`))).elements.at(-1);
  await paste({plain:JSON.stringify({type:"excalidraw/clipboard",elements:[copy],files:{}})});
  await run("read");
  assert.equal(state.elements.filter(item=>item.text==="普通文字").length,2);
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
  assert.equal((await fetch(`${url}/command`,{method:"POST",headers:{origin:"https://example.org"}})).status,403);
  assert.equal(errors.length,0);
  console.log("PASS");
} finally {
  await browser.close();
  server.kill();
  rmSync(folder,{recursive:true,force:true});
}
