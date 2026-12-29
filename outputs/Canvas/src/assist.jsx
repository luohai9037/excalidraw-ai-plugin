import React,{useEffect,useLayoutEffect,useMemo,useRef,useState} from "react";
import {exportToCanvas,getCommonBounds,sceneCoordsToViewportCoords} from "@excalidraw/excalidraw";
import {Icon,Modal,Tool,colors,layouts} from "./ui.jsx";
import {planOps} from "./scene.js";
import {fontName,presets} from "./fonts.js";
import {indexScene} from "./Inspector.jsx";
import {canvasOrigin} from "./panel.js";

export function difference(before,after) {
  const previous=new Map(before.map(item=>[item.id,item]));
  const current=new Map(after.map(item=>[item.id,item]));
  const added=new Set(),changed=new Set(),removed=new Set();
  for(const item of after) {
    const original=previous.get(item.id);
    const key=item.containerId||item.id;
    if(!previous.has(key)) added.add(key);
    else if(!original||item.versionNonce!==original.versionNonce||item.version!==original.version||item.index!==original.index) changed.add(key);
  }
  for(const original of before) {
    const key=original.containerId||original.id;
    if(!current.has(key)) removed.add(key);
    else if(!current.has(original.id)) changed.add(key);
  }
  return {added:[...added],changed:[...changed],removed:[...removed]};
}

export function Highlights({api,flash}) {
  const layer=useRef();
  useLayoutEffect(()=>{
    const root=layer.current;
    if(!root||!api) return;
    const markers=[...root.children];
    const position=()=>{
      const state=api.getAppState();
      const bounds=root.getBoundingClientRect();
      for(const [index,marker] of markers.entries()) {
        const {item}=flash.items[index];
        const [left,top,right,bottom]=getCommonBounds([item]);
        const start=sceneCoordsToViewportCoords({sceneX:left,sceneY:top},state);
        const end=sceneCoordsToViewportCoords({sceneX:right,sceneY:bottom},state);
        Object.assign(marker.style,{left:`${start.x-bounds.left-6}px`,top:`${start.y-bounds.top-6}px`,
          width:`${end.x-start.x+12}px`,height:`${end.y-start.y+12}px`});
      }
    };
    position();
    const observer=new ResizeObserver(position);
    observer.observe(root);
    const remove=api.onScrollChange(position);
    return ()=>{remove();observer.disconnect()};
  },[api,flash]);
  return <div ref={layer} className="flash-layer" aria-hidden="true">{flash.items.map(({item,kind},index)=>
    <div key={item.id} className={kind}>{!index&&<span>{flash.title}</span>}</div>)}</div>
}

function Picture({elements,files,background,zoom=100}) {
  const surface=useRef();
  const [state,setState]=useState("正在生成预览…");
  useEffect(()=>{
    let active=true;
    const parent=surface.current;
    parent.replaceChildren();
    if(!elements.length) {setState("空白画布");return}
    setState("正在生成预览…");
    const render=async()=>{
      try {
        const canvas=await exportToCanvas({elements:structuredClone(elements),files,
          appState:{viewBackgroundColor:background,exportBackground:true,exportWithDarkMode:false},
          exportPadding:32,maxWidthOrHeight:1500});
        if(!active) return;
        parent.replaceChildren(canvas);
        setState("");
      } catch {if(active) setState("无法生成缩略图，请检查图片或字体。")}
    };
    render();
    return ()=>{active=false};
  },[elements,files,background]);
  return <div className="preview-image">{state&&<small>{state}</small>}<div ref={surface} style={{width:`${zoom}%`,height:`${zoom}%`}}/></div>
}

function operationDetails(operation,items,labels) {
  const target=items.get(operation.id);
  const label=labels.get(operation.id)||target;
  const oldText=label?.originalText??label?.text;
  const display=value=>typeof value==="number"?Number(value.toFixed(2)):String(value);
  const fromTo=(before,after)=>before==null||before===after?display(after):`${display(before)} → ${display(after)}`;
  const fields={text:"文字",fontFamily:"字体",fontSize:"字号",x:"横坐标",y:"纵坐标",width:"宽",height:"高",
    angle:"角度",strokeColor:"描边",backgroundColor:"背景",strokeWidth:"线宽",opacity:"透明度",strokeStyle:"线型",layerName:"图层名"};
  const previous={...target,text:oldText,fontFamily:fontName(label?.fontFamily),fontSize:label?.fontSize,layerName:target?.customData?.layerName};
  const title=target?.customData?.layerName||oldText||operation.text||operation.id;
  const changes=Object.entries(fields).filter(([key])=>operation[key]!==undefined&&operation[key]!==previous[key])
    .map(([key,name])=>`${name} ${fromTo(previous[key],operation[key])}`);
  if(operation.from&&operation.to) changes.push(`${operation.from} → ${operation.to}`);
  return {title,description:changes.join(" · ")||operation.id};
}

export function Proposal({proposal,accept,close,available}) {
  const {base,ops,files,background,scene,title,prepared}=proposal;
  const [excluded,setExcluded]=useState(new Set());
  const [original,setOriginal]=useState(false);
  const [range,setRange]=useState(ops?.length===1);
  const [zoom,setZoom]=useState(100);
  const [error,setError]=useState("");
  const outcome=useMemo(()=>{
    if(!ops||!excluded.size) return {elements:proposal.elements};
    const filtered=ops.filter((_,index)=>!excluded.has(index));
    try {return {elements:filtered.length?planOps(base,filtered):base}}
    catch(problem) {return {error:problem.message,elements:base}}
  },[excluded,proposal]);
  const diff=useMemo(()=>difference(base,outcome.elements),[base,outcome]);
  const details=useMemo(()=>{
    const items=new Map(base.map(item=>[item.id,item]));
    const labels=new Map(base.filter(item=>item.containerId).map(item=>[item.containerId,item]));
    return ops?.map(operation=>operationDetails(operation,items,labels));
  },[base,ops]);
  const permitted=available&&!outcome.error&&(!ops||ops.length>excluded.size);
  return <Modal label={title} close={close} extra="preview-box">
    <div className="preview-head">
      <Icon type={scene?"history":"review"} size={20}/><strong>{title}</strong>
      <Tool icon="close" title="关闭预览" onClick={close}/>
    </div>
    <div className="preview-tabs">
      <button aria-pressed={original} onClick={()=>setOriginal(true)}>原图</button>
      <button aria-pressed={!original} onClick={()=>setOriginal(false)}>修改后</button>
      <button disabled={!base.length&&!outcome.elements.length} onClick={()=>setZoom(zoom===100?200:100)}>{zoom===100?"放大查看":"适应窗口"}</button>
      <span>新增 {diff.added.length} · 修改 {diff.changed.length} · 移除 {diff.removed.length}</span>
    </div>
    <div className="preview-body">
      <Picture elements={original?base:outcome.elements} files={original?files:scene?.files||prepared?.files||files} zoom={zoom}
        background={original?background:scene?.appState?.viewBackgroundColor||background}/>
      {range&&ops&&<div className="preview-ops">
        {ops.map((operation,index)=><label key={`${operation.id}-${index}`}>
          <input type="checkbox" checked={!excluded.has(index)} onChange={()=>{
            const next=new Set(excluded);
            if(!next.delete(index)) next.add(index);
            setExcluded(next);
            setOriginal(false);
            setError("");
          }}/>
          <span title={details[index].description}><strong>{({add:"新增",delete:"删除",update:"修改"})[operation.op]} · {details[index].title}</strong>
            <small>{details[index].description}</small></span></label>)}
      </div>}
    </div>
    {(!available||error||outcome.error)&&<p role="alert">{!available?"画布已断开，请放弃预览后重新连接。":outcome.error||error}</p>}
    <footer>
      {ops?.length>1&&<button onClick={()=>setRange(!range)} aria-expanded={range}>{range?"收起":"挑选改动"} · {ops.length-excluded.size}/{ops.length}</button>}
      <div className="studio-grow"/>
      <button onClick={close}>放弃</button>
      <button className="accent" disabled={!permitted} onClick={()=>{
        try {accept(outcome.elements)}
        catch(problem) {setError(problem.message)}
      }}>{scene?"恢复此版本":"接受修改"}</button>
    </footer>
  </Modal>
}

export function History({entries,writer,run,load}) {
  return <div className="studio-history">
    <button className="soft-button" onClick={()=>run("checkpoint")} disabled={!writer}><Icon type="plus"/>保存一个版本</button>
    <p>最多保留 12 份，共 64 MiB。</p>
    {!writer?<p>请在可编辑的窗口查看历史。</p>:entries===null?<p>正在读取…</p>:entries.length===0?<p>尚无版本。先保存一个版本，再放心尝试不同布局。</p>:
      entries.map(({time,key,size})=><button key={key} onClick={()=>load(key)}><Icon type="history"/>
        <span>{new Date(time).toLocaleString("zh-CN",{hour12:false})}<small>{Math.ceil(size/1024)} KB · 预览或恢复</small></span><Icon type="back"/></button>)}
  </div>
}

export function assistScope(elements,ids) {
  const {rows,byId}=indexScene(elements);
  const targets=ids.length?[...new Set(ids.map(id=>byId.get(id)).filter(Boolean))]:rows;
  const editable=targets.filter(({item,label})=>!item.locked&&!label?.locked);
  const shapes=["text","rectangle","diamond","ellipse"];
  const labels=editable.filter(({item,label})=>label&&shapes.includes(item.type));
  const colorable=editable.filter(({item})=>shapes.includes(item.type)||["arrow","line"].includes(item.type));
  const movable=new Set(editable.filter(({item})=>item.type!=="arrow"||!item.startBinding&&!item.endBinding)
    .map(({item})=>item.groupIds.at(-1)||item.id));
  return {targets,labels,colorable,movable:movable.size,locked:targets.length-editable.length};
}

export function StyleTools({elements,ids,writer,run}) {
  const {labels,colorable,movable,locked}=useMemo(()=>assistScope(elements,ids),[elements,ids]);
  const families=new Set(labels.map(row=>row.family));
  const family=families.size===1?labels[0].family:"";
  const known=presets.some(([,name])=>name===family);
  const hint=labels.length>500||colorable.length>500?"限 500 项":locked?`跳过 ${locked} 个锁定项`:"";
  return <details className="style-tools">
    <summary>样式预览<small>{ids.length?"选区":"整张画布"}{hint&&` · ${hint}`}</small></summary>
    <div className="assist-row">
      <span>布局</span>
      <div className="assist-layout" role="group" aria-label="布局预览">
        {["tidy","row","column","grid"].map(key=><Tool key={key} icon={key} title={`预览${layouts[key]}`}
          disabled={!writer||movable<2} onClick={()=>run("preview-layout",key)}/>)}
      </div>
    </div>
    <div className="assist-row">
      <span>配色</span>
      <div className="assist-swatches" role="group" aria-label="配色预览">
        {colors.map(([name,ink,fill],index)=><button key={name} type="button" title={`预览${name}`} aria-label={`预览${name}`}
          disabled={!writer||!colorable.length||colorable.length>500} onClick={()=>run("palette",index)}>
          <i style={{"--swatch":ink,"--wash":fill}}/>
        </button>)}
      </div>
    </div>
    <label className="assist-row">
      <span>字体</span>
      <span className="assist-select">
        <select aria-label="预览字体" disabled={!writer||!labels.length||labels.length>500} value={known?family:""}
          onChange={event=>run("preview-font",event.target.value)}>
          {!known&&<option disabled value="">{!labels.length?"无可编辑文字":family||"多种字体"}</option>}
          {presets.map(([name,value])=><option key={value} value={value} style={{fontFamily:value}}>{name}</option>)}
        </select>
        {!!labels.length&&<small>{labels.length} 段</small>}<Icon type="down" size={14}/>
      </span>
    </label>
  </details>
}

export function useReference({board,ids,writer,parentOrigin,toast,panel,referenceScope,drafts,retainAttachment}) {
  const [fallback,setFallback]=useState(null);
  const [marked,setMarked]=useState(false);
  const [attaching,setAttaching]=useState(false);
  const marker=useRef("");
  const pending=useRef(null);
  const lastRequest=useRef(null);
  const embedded=parentOrigin&&parent!==window;
  const selectionAction=panel?.selectionAction??(parent===window&&
    typeof document.oai?.annotation?.request==="function"?"window":"clipboard");
  function clearMark() {
    if(!marker.current) return;
    if(location.hash===marker.current) {
      try {history.replaceState(history.state,"",location.pathname+location.search)} catch {}
    }
    marker.current="";
    setMarked(false);
  }
  useEffect(()=>{
    setFallback(null);
    const receive=event=>{
      if(event.source!==parent||event.origin!==parentOrigin||event.data?.type!=="canvas:draft-result"||
        !pending.current?.id||event.data.id!==pending.current.id) return;
      clearTimeout(pending.current.timer);
      if(event.data.ok) toast("已填入对话草稿");
      else setFallback(pending.current);
      pending.current=null;
    };
    window.addEventListener("message",receive);
    return ()=>{window.removeEventListener("message",receive);clearTimeout(pending.current?.timer);pending.current=null};
  },[board,parentOrigin,ids,writer]);
  async function deliver(text,label,draft=false) {
    clearTimeout(pending.current?.timer);
    const request={text,label};
    pending.current=request;
    if(draft&&embedded) {
      request.id=crypto.randomUUID();
      request.timer=setTimeout(()=>{
        pending.current=null;
        setFallback(request);
      },2400);
      parent.postMessage({type:"canvas:draft",id:request.id,text},parentOrigin);
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      if(pending.current===request) toast(label==="选区引用"?`已复制选区 · 在输入框按 ${/Mac/.test(navigator.platform)?"⌘V":"Ctrl+V"}`:`已复制${label}`);
    } catch {
      if(pending.current===request) setFallback(request);
    } finally {if(pending.current===request) pending.current=null}
  }
  function copy(link=false) {
    if(link) return deliver(`${canvasOrigin}/?board=${encodeURIComponent(board)}`,"本机链接");
    const scope=ids.length?`仅改选区 ${JSON.stringify(ids)}，读取和修改均用 selectedOnly=true，选区不一致请停止。`:"保留原有图形。";
    return deliver(`在本地画布「${board}」上，先读取最新画布。${scope}\n`,"画布引用",true);
  }
  function discuss(scope,{target,transfer,annotate,copyOnly}={}) {
    const {selectionRef,count}=scope;
    const text=`@画布「${board}」· ${count} 项 #${selectionRef} `;
    if(transfer) {
      transfer.effectAllowed="copy";
      transfer.setData("text/plain",text);
      transfer.setData("application/x-canvas-selection",selectionRef);
      return true;
    }
    if(copyOnly||selectionAction==="clipboard") return deliver(text,"选区引用");
    if(selectionAction==="window"&&!annotate) {
      const url=new URL(location.href);
      if(url.hash&&!url.hash.startsWith("#selectionRef=")) return deliver(text,"选区引用");
      url.hash=`selectionRef=${selectionRef}&count=${count}`;
      try {history.replaceState(history.state,"",url)}
      catch {return deliver(text,"选区引用")}
      marker.current=url.hash;
      scope.marked=true;
      setMarked(true);
      return toast(`已关联 ${count} 项 · 网页无法插入草稿`);
    }
    const previous=lastRequest.current;
    if(scope.requestStatus==="pending"||previous?.scope===scope&&(previous.waiting||annotate&&performance.now()-previous.time<800)) return;
    const request={scope,ids,time:performance.now()};
    lastRequest.current=request;
    if(selectionAction==="draft"||selectionAction==="context") {
      const attached=scope.attachment;
      const title=`${board} · ${count} 项`+(scope.ordinal>1?` (${scope.ordinal})`:"");
      request.waiting=true;
      scope.attachment=true;
      scope.requestStatus="pending";
      setAttaching(true);
      const current=()=>scope.versions?drafts.has(scope):lastRequest.current===request&&referenceScope.current===scope;
      return panel.append(text,title,selectionRef,key=>drafts.entries.has(key)).then(async result=>{
        if(current()) {
          scope.requestStatus="accepted";
          scope.retained=true;
          scope.persistable=true;
          const persisted=await retainAttachment(scope);
          if(!current()) return;
          if(!persisted&&lastRequest.current===request) return toast("已加入草稿，关联暂未保存到本机");
          if(lastRequest.current===request&&scope.missing?.size) {
            const remaining=count-scope.missing.size;
            return toast(remaining?`原选区有 ${scope.missing.size} 项已删除或被替换，保留其余 ${remaining} 项`:"原选区图形全部已删除或被替换，请重新加入");
          }
          if(lastRequest.current===request) toast(selectionAction==="context"&&result?.groups>1?
            `已加入当前草稿 · ${result.groups} 组`:`已加入当前草稿 · ${count} 项`);
        } else if(lastRequest.current===request) toast("选区已变化，请重新加入");
      },error=>{
        if(!current()) return;
        if(error.name==="AbortError") {
          scope.retained=true;
          scope.requestStatus=undefined;
          return;
        }
        const unknown=["TimeoutError","DataError"].includes(error.name);
        if(unknown) scope.retained=true;
        else if(scope.versions&&!scope.retained) {
          drafts.entries.delete(selectionRef);
          scope.attachment=false;
        } else scope.attachment=attached;
        scope.requestStatus=unknown?"unknown":"rejected";
        if(lastRequest.current===request) toast(unknown?"未收到回执，请先检查当前草稿":"未能添加，请在当前会话的画布面板重试");
      }).finally(()=>{
        request.waiting=false;
        if(lastRequest.current===request) setAttaching(false);
      });
    }
    if(annotate&&target) {
      try {
        const result=document.oai.annotation.request(target,{
          initialComment:text,omitScreenshot:true,
          metadata:{board,selectionRef,count,selectedOnly:true}
        });
        if(result?.accepted===true) return;
      } catch {}
      lastRequest.current=null;
    }
    return deliver(text,"选区引用");
  }
  const close=()=>setFallback(null);
  const dialog=fallback&&<Modal label={`复制${fallback.label}`} close={close} extra="reference-box">
    <div className="preview-head"><strong>手动复制{fallback.label}</strong><Tool icon="close" title="关闭" onClick={close}/></div>
    <textarea aria-label={fallback.label} readOnly autoFocus value={fallback.text} onFocus={event=>event.target.select()}/>
  </Modal>;
  return {copy,discuss,selectionAction,embedded,dialog,marked,clearMark,
    attaching:attaching&&lastRequest.current?.scope===referenceScope.current&&lastRequest.current.ids===ids};
}
