import React,{useEffect,useRef,useState} from "react";
import {createRoot} from "react-dom/client";
import {Excalidraw,CaptureUpdateAction,serializeAsJSON,viewportCoordsToSceneCoords} from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import "./editor.css";
import {describe,applyOps,stamp} from "./scene.js";
import {renderSvg,importSvg} from "./svg.js";
import {fontName,presets,restoreFonts,saveFonts} from "./fonts.js";
import {clipboardSvg,isSvgFile} from "./clipboard.js";

const name=new URL(location.href).searchParams.get("board")||"画布";
document.title=`${name} · 本地画布`;
const frame=()=>new Promise(resolve=>setTimeout(resolve,50));
const icons={
  fit:"M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5M8 9h8v6H8z",
  import:"M12 16V3m-5 5 5-5 5 5M4 14v6h16v-6",
  export:"M12 3v13m-5-5 5 5 5-5M4 15v5h16v-5",
  down:"m6 9 6 6 6-6"
};
function Icon({type}) {
  return <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={icons[type]}/></svg>
}
function fit(api,items=api.getSceneElements()) {
  if(items.length) api.scrollToContent(items,{fitToContent:true,viewportZoomFactor:0.77,maxZoom:1.2,animate:false});
}
function App() {
  const [api,setApi]=useState(null);
  const [boards,setBoards]=useState([]);
  const [initial,setInitial]=useState(null);
  const [writer,setWriter]=useState(false);
  const [status,setStatus]=useState("连接中");
  const [notice,setNotice]=useState("");
  const [menu,setMenu]=useState(false);
  const [dragging,setDragging]=useState(false);
  const [selected,setSelected]=useState(0);
  const [target,setTarget]=useState(null);
  const pointerStart=useRef();
  const input=useRef();
  const socket=useRef();
  const allow=useRef(false);
  const last=useRef("");
  const seq=useRef(0);
  const timer=useRef();
  const pressed=useRef(false);
  const controls=useRef();
  const busy=useRef(false);
  const mounted=useRef(false);
  const toastTimer=useRef();
  const dirty=useRef(false);
  const submitted=useRef("");
  const liveApi=useRef();
  liveApi.current=api;
  function toast(text) {
    clearTimeout(toastTimer.current);
    setNotice(text);
    toastTimer.current=setTimeout(()=>setNotice(""),3600);
  }
  function send(message) {
    if(!allow.current||socket.current?.readyState!==1) throw Error("画布暂不可写");
    const data=JSON.stringify(message);
    if(new Blob([data]).size>=32*1024*1024) throw Error("画布数据超过 32 MB，请通过菜单另存工程");
    socket.current.send(data);
  }
  function save(extra={}) {
    clearTimeout(timer.current);
    const current=liveApi.current;
    const elements=current.getSceneElements();
    const state=current.getAppState();
    const scene=JSON.parse(serializeAsJSON(saveFonts(elements),state,current.getFiles(),"local"));
    last.current=stamp(elements,state);
    submitted.current=last.current;
    dirty.current=true;
    setStatus("保存中");
    send({scene,seq:++seq.current,...extra});
  }
  function change(elements,state) {
    const ids=Object.keys(state.selectedElementIds).filter(id=>state.selectedElementIds[id]);
    setSelected(ids.length);
    const item=ids.length===1&&!state.editingTextElement&&elements.find(element=>element.id===ids[0]);
    setTarget(item&&!item.locked?item:null);
    if(!allow.current || !mounted.current || !liveApi.current) return;
    const key=stamp(elements,state);
    if(last.current===key) return;
    last.current=key;
    dirty.current=true;
    setStatus("保存中");
    clearTimeout(timer.current);
    timer.current=setTimeout(()=>{
      try{save()}catch(error){setStatus("未保存");toast(error.message)}
    },140);
  }
  async function execute(command,id) {
    const current=liveApi.current;
    if(!current||!mounted.current) throw Error("编辑器正在载入，请稍后重试");
    if(busy.current) throw Error("画布正在处理其他操作");
    busy.current=true;
    try {
      const check=()=>{
        if(pressed.current||current.getAppState().editingTextElement) throw Error("正在手动编辑，请完成后再试");
        if(command.revision!==describe(current).revision) throw Error("画布或选区已变化，请重新读取");
      };
      let svg,mode;
      const {action}=command;
      if(["apply","import","split","paste"].includes(action)) {
        check();
        const before=current.getSceneElements().length;
        if(action==="apply") applyOps(current,command.ops);
        else mode=await importSvg(current,command.svg,check,action==="split"?target:null);
        await frame();
        if(action==="paste") {
          current.setActiveTool({type:"selection"});
          fit(current,current.getSceneElements().slice(before));
        } else if(!before||command.fit||action==="import") fit(current);
        toast(mode||(command.manual?"字体已更新":`AI 已更新 ${command.ops.length} 项`));
      }
      if(action==="fit") fit(current);
      if(action==="export") svg=await renderSvg(current);
      const result={...describe(current),mode};
      if(["apply","import","split","paste","export"].includes(action)) save({id,result,svg});
      else send({id,result});
    } finally {busy.current=false}
  }
  controls.current=execute;
  useEffect(()=>{
    let retry;
    function connect() {
      const channel=new WebSocket(`ws://${location.host}/live?board=${encodeURIComponent(name)}`);
      socket.current=channel;
      channel.onclose=()=>{
        setWriter(false);
        allow.current=false;
        setStatus(dirty.current?"未保存":"重连中");
        retry=setTimeout(connect,1400);
      };
      channel.onmessage=async event=>{
        const message=JSON.parse(event.data);
        const current=liveApi.current;
        if(message.type==="init" || message.type==="mirror") {
          if(message.type==="init") {
            setBoards(message.boards);
            if(dirty.current && current) {
              setStatus("未保存");
              setNotice("断线时有本地修改。请从画布菜单另存工程后刷新，以免覆盖其他窗口的修改。");
              return;
            }
            allow.current=message.writer;
            setWriter(message.writer);
            setStatus(message.writer?"已连接":"只读");
          }
          const {scene}=message;
          restoreFonts(scene.elements);
          last.current=stamp(scene.elements,{viewBackgroundColor:scene.appState.viewBackgroundColor||"#ffffff"});
          if(!current) setInitial({...scene,scrollToContent:false,appState:{...scene.appState,currentItemFontFamily:2,currentItemRoughness:0}});
          else {
            current.addFiles(Object.values(scene.files||{}));
            current.updateScene({elements:scene.elements,appState:{viewBackgroundColor:scene.appState.viewBackgroundColor||"#ffffff"},captureUpdate:CaptureUpdateAction.NEVER});
          }
        }
        if(message.type==="saved" && message.seq===seq.current &&
          current && submitted.current===stamp(current.getSceneElements(),current.getAppState())) {
          dirty.current=false;
          setStatus("已保存");
        }
        if(message.type==="exported") toast(`已导出至 drawings/${name}.svg`);
        if(message.type==="error") {setStatus("未保存");setNotice(message.error)}
        if(message.type==="command") {
          try {
            for(let tick=0;!mounted.current && tick<100;tick++) await frame();
            await controls.current(message.command,message.id);
          } catch(error) {channel.send(JSON.stringify({id:message.id,result:{error:error.message}}))}
        }
      };
    }
    connect();
    window.addEventListener("pointerup",()=>pressed.current=false);
    window.addEventListener("pointercancel",()=>pressed.current=false);
    window.addEventListener("pagehide",()=>{
      if(dirty.current && allow.current) save();
    });
    return ()=>clearTimeout(retry);
  },[]);
  useEffect(()=>{
    if(!api) return;
    const delay=setTimeout(()=>{
      fit(api);
      last.current=stamp(api.getSceneElements(),api.getAppState());
      mounted.current=true;
    },140);
    return ()=>clearTimeout(delay);
  },[api]);
  async function local(action,file,ops) {
    try {
      if(!writer||!api) throw Error("请在已连接的可编辑画布中导入");
      if(file?.size>12000000) throw Error("请选择 12 MB 以内的 SVG 文件");
      const revision=describe(api).revision;
      await execute({action,revision,svg:await file?.text(),ops,manual:true});
      if(action!=="export") document.querySelector("main .excalidraw")?.focus({preventScroll:true});
    } catch(error) {toast(error.message)}
  }
  useEffect(()=>{
    function drop(event) {
      setDragging(false);
      const files=Array.from(event.dataTransfer.files);
      if(!files.some(isSvgFile)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if(files.length!==1) return toast("每次请拖入一张 SVG");
      local("import",files[0]);
    }
    function paste(event) {
      if(event.defaultPrevented||!event.clipboardData||api?.getAppState().editingTextElement) return;
      const active=document.activeElement;
      if(active?.isContentEditable||active?.closest("input,textarea,select,[role=textbox],[role=dialog]")) return;
      let file;
      try {
        file=clipboardSvg(event.clipboardData);
        if(!file) return;
      } catch(error) {toast(error.message)}
      event.preventDefault();
      event.stopImmediatePropagation();
      if(file) local("paste",file);
    }
    window.addEventListener("drop",drop,true);
    window.addEventListener("paste",paste,true);
    return ()=>{
      window.removeEventListener("drop",drop,true);
      window.removeEventListener("paste",paste,true);
    };
  },[writer,api]);
  function selectText(event) {
    const start=pointerStart.current;
    if(!writer||!api||!start||event.target.tagName!=="CANVAS"||event.shiftKey||event.metaKey||event.ctrlKey||
       event.altKey||Math.hypot(event.clientX-start.clientX,event.clientY-start.clientY)>3) return;
    const state=api.getAppState();
    if(state.editingTextElement||state.activeTool.type!=="selection"||state.viewModeEnabled) return;
    const point=viewportCoordsToSceneCoords(event,state);
    const text=api.getSceneElements().findLast(item=>{
      if(item.type!=="text"||item.containerId||item.locked||!item.opacity) return false;
      const dx=point.x-item.x-item.width/2,dy=point.y-item.y-item.height/2;
      const cos=Math.cos(item.angle),sin=Math.sin(item.angle);
      return Math.abs(dx*cos+dy*sin)<=item.width/2&&Math.abs(dy*cos-dx*sin)<=item.height/2;
    });
    if(!text||state.selectedElementIds[text.id]&&Object.keys(state.selectedElementIds).length===1) return;
    api.updateScene({appState:{selectedElementIds:{[text.id]:true},selectedGroupIds:{},
      editingGroupId:text.groupIds[0]||null},captureUpdate:CaptureUpdateAction.NEVER});
  }
  async function switchTo(board) {
    if(!board || board===name) return setMenu(false);
    if(!/^[\p{L}\p{N}_-]{1,64}$/u.test(board)) return toast("图名限 1–64 个中英文、数字、下划线或短横线");
    if(dirty.current) {
      save();
      for(let tick=0;dirty.current&&tick<40;tick++) await frame();
      if(dirty.current) return toast("请先确认画布已保存");
    }
    location.assign(`/?board=${encodeURIComponent(board)}`);
  }
  const family=fontName(target?.fontFamily);
  const splitImage=target?.type==="image"&&!target.customData?.svgFragment&&api?.getFiles()[target.fileId]?.mimeType==="image/svg+xml";
  return <>
    <header>
      <div className="mark"><svg viewBox="0 0 32 32" width="28" height="28"><path d="M7 9 17 4 26 9 16 14ZM7 15 16 20 26 15M7 21 16 26 26 21" stroke="white" strokeWidth="2.3" fill="none" strokeLinejoin="round" strokeLinecap="round"/></svg></div>
      <button className="board" title="切换画布" onClick={async()=>{setMenu(!menu);setBoards(await (await fetch("/boards")).json())}}><strong>{name}</strong><Icon type="down"/></button>
      <span className={`state ${writer?"online":""}`} title={status}><i/>{status}</span>
      <div className="grow"/>
      <button title="适应画布" aria-label="适应画布" onClick={()=>fit(api)} disabled={!api}><Icon type="fit"/></button>
      <button title="导入 SVG" aria-label="导入 SVG" disabled={!api||!writer} onClick={()=>input.current.click()}><Icon type="import"/><span>导入</span></button>
      <input hidden type="file" accept="image/svg+xml,.svg" ref={input} onChange={event=>{const file=event.target.files[0];if(file)local("import",file);event.target.value=""}}/>
      <button title="导出 SVG 到本地工程目录" className="primary" disabled={!api||!writer} onClick={()=>local("export")}><Icon type="export"/>导出 SVG</button>
      {menu&&<nav>
        <form onSubmit={event=>{event.preventDefault();switchTo(event.target.elements.board.value.trim())}}>
          <input autoFocus name="board" placeholder="输入新画布名称" maxLength={64}/><button className="primary">新建</button>
        </form>
        {boards.map(board=><button key={board} onClick={()=>switchTo(board)}>{board===name?"✓ ":""}{board}</button>)}
      </nav>}
    </header>
    <main onPointerDownCapture={event=>{pointerStart.current={clientX:event.clientX,clientY:event.clientY};setMenu(false)}}
      onClickCapture={selectText}
      onDragOverCapture={event=>{
        if(!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeaveCapture={event=>{
        if(!event.currentTarget.contains(event.relatedTarget)) setDragging(false);
      }}>
      {initial?<Excalidraw langCode="zh-CN" name={name} theme="light" initialData={initial}
        excalidrawAPI={setApi} onChange={change} onPointerDown={()=>pressed.current=true}
        onPointerUp={()=>pressed.current=false} viewModeEnabled={!writer}
        UIOptions={{canvasActions:{toggleTheme:false}}} />:<div className="loading">正在连接本地画布…</div>}
      {dragging&&<div className="drop-zone">松开导入文件 · SVG 自动拆分</div>}
      {writer&&(family||splitImage)?<div className="text-tools">
        {family?<><span>双击改字</span>
          <select aria-label="本机字体" value={family} onChange={event=>local("apply",null,[{op:"update",id:target.id,fontFamily:event.target.value}])}>
            {!presets.some(([,name])=>name===family)&&<option>{family}</option>}
            {presets.map(([label,name])=><option key={name} value={name} style={{fontFamily:name}}>{label} · {name}</option>)}
          </select></>:<button onClick={()=>local("split")}>拆分 SVG</button>}
      </div>:null}
      {(notice||selected>0&&!family&&!splitImage||status==="只读") && <output>{notice||(status==="只读"?"此图已在另一个窗口打开，关闭原窗口即可接手":target?.customData?.svgFragment?"矢量分片 · 没有可直接编辑的文字":`已选 ${selected} 项 · 可在对话中继续修改`)}</output>}
    </main>
  </>
}
createRoot(document.getElementById("root")).render(<App/>);
