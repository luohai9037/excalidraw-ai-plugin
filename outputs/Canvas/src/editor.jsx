import React,{useEffect,useRef,useState} from "react";
import {createRoot} from "react-dom/client";
import {Excalidraw,CaptureUpdateAction,serializeAsJSON,viewportCoordsToSceneCoords,sceneCoordsToViewportCoords,newElementWith,getCommonBounds,zoomToFitBounds} from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import "./editor.css";
import {describe,planOps,restore,stamp,selectionOf,revisionOf} from "./scene.js";
import {reviewLayout} from "./quality.js";
import {renderSvg,prepareSvg} from "./svg.js";
import {replaceFragmentText} from "./svg-elements.js";
import {presets,restoreFonts,saveFonts} from "./fonts.js";
import {clipboardSvg,isSvgFile} from "./clipboard.js";
import {layoutOps} from "./layout.js";
import {Inspector} from "./Inspector.jsx";
import {Library} from "./Library.jsx";
import {catalog,makeComponent} from "./components.js";
import {Header,Modal,Palette,SelectionBar,Tool,tabs,layouts,colors} from "./ui.jsx";
import {StyleTools,History,Highlights,Proposal,assistScope,difference,useReference} from "./assist.jsx";
import {browserConnection,canvasOrigin,connectPanel} from "./panel.js";
import {DraftReferences,selectionStatus,attachmentRecord} from "./references.js";

const lockMessage="本窗口已锁定，请点击图名旁的锁解锁";
const frame=()=>new Promise(resolve=>setTimeout(resolve,50));
function preference(key,initial) {
  try {return localStorage.getItem(`canvas.${key}`)??initial}
  catch {return initial}
}
function remember(key,value) {
  try {localStorage.setItem(`canvas.${key}`,value)} catch {}
}
function focusCanvas() {
  document.querySelector("main .excalidraw")?.focus({preventScroll:true});
}
function unlockCopies(next,previous) {
  if(!next.some(item=>item.locked&&!item.isDeleted)) return;
  const existing=new Set(previous.map(item=>item.id));
  return next.map(item=>item.locked&&!item.isDeleted&&!existing.has(item.id)?newElementWith(item,{locked:false}):item);
}
function prepareOps(current,ops) {
  let files;
  const elements=planOps(current.getSceneElements(),ops,(item,text)=>{
    files??={...current.getFiles()};
    const next=replaceFragmentText(item,files[item.fileId],text);
    files[next.file.id]=next.file;
    return next.item;
  });
  return {elements,files};
}
function liveIds(scope) {
  if(!scope?.missing?.size) return scope?.ids;
  return scope.ids.filter(id=>!scope.missing.has(id));
}
function checkChanges(scope,before,after) {
  if(!scope) return;
  const allowed=new Set(liveIds(scope));
  const changes=difference(before,after);
  if(Object.values(changes).some(keys=>keys.some(key=>!allowed.has(key))))
    throw Error("修改会影响选区外的图形或绑定关系，请一并选中");
}
function snapshot(elements) {
  return new Map(elements.map(item=>[item.id,{
    id:item.containerId||item.id,type:item.type,x:item.x,y:item.y,width:item.width,height:item.height,
    angle:item.angle,text:item.originalText??item.text??item.customData?.svgSourceText,font:item.fontFamily,size:item.fontSize,
    stroke:item.strokeColor,fill:item.backgroundColor,locked:item.locked,
    attached:!!(item.startBinding||item.endBinding),nonce:item.versionNonce
  }]));
}
function manualChanges(previous,next,selected,changes) {
  const record=(id,field)=>{
    const fields=changes.get(id)??new Set();
    fields.add(field);
    changes.delete(id);
    changes.set(id,fields);
    if(changes.size>32) changes.delete(changes.keys().next().value);
  };
  for(const [key,item] of next) {
    const old=previous.get(key);
    if(!old) {record(item.id,"added");continue}
    if(old.nonce===item.nonce) continue;
    if(old.text!==item.text) record(item.id,"text");
    if(old.font!==item.font||old.size!==item.size||old.fill!==item.fill||old.stroke!==item.stroke) record(item.id,"style");
    if(old.locked!==item.locked) record(item.id,"locked");
    if(key!==item.id||item.attached&&!selected.has(key)) continue;
    if(old.text===item.text&&(old.x!==item.x||old.y!==item.y)) record(key,"position");
    if(old.width!==item.width||old.height!==item.height||old.angle!==item.angle) record(key,"geometry");
    if(item.type==="arrow"&&selected.has(key)) record(key,"points");
  }
  for(const [key,item] of previous) if(!next.has(key)) record(item.id,"removed");
}
function inView(current,items) {
  if(!items.length) return false;
  const state=current.getAppState();
  const [left,top,right,bottom]=getCommonBounds(items);
  const start=sceneCoordsToViewportCoords({sceneX:left,sceneY:top},state);
  const end=sceneCoordsToViewportCoords({sceneX:right,sceneY:bottom},state);
  return start.x>=state.offsetLeft&&start.y>=state.offsetTop&&
    end.x<=state.offsetLeft+state.width&&end.y<=state.offsetTop+state.height;
}
function placeNearCenter(added,existing) {
  if(!existing.length) return added;
  const [left,top,right,bottom]=getCommonBounds(added);
  const stepX=right-left+32,stepY=bottom-top+32;
  const occupied=existing.filter(item=>!item.containerId&&item.opacity>0).map(item=>getCommonBounds([item]));
  const free=(dx,dy)=>occupied.every(([minX,minY,maxX,maxY])=>
    right+dx+16<=minX||bottom+dy+16<=minY||left+dx-16>=maxX||top+dy-16>=maxY);
  if(free(0,0)) return added;
  const translate=(dx,dy)=>added.map(item=>({...item,x:item.x+dx,y:item.y+dy}));
  for(let ring=1;ring<=5;ring++) {
    for(let offset=0;offset<=ring;offset++) {
      for(const cross of offset?[offset,-offset]:[0]) {
        for(const [column,row] of [[ring,cross],[-ring,cross],[cross,ring],[cross,-ring]]) {
          if(free(column*stepX,row*stepY)) return translate(column*stepX,row*stepY);
        }
      }
    }
  }
  return translate(getCommonBounds(existing)[2]+32-left,0);
}
function App({name,panel,openBoard}) {
  const [api,setApi]=useState(null);
  const [boards,setBoards]=useState([]);
  const [initial,setInitial]=useState(null);
  const [owner,setOwner]=useState(false);
  const [parentOrigin,setParentOrigin]=useState(null);
  const [pluginInfo,setPluginInfo]=useState(null);
  const codex=parentOrigin===null;
  const [dshLocked,setDshLocked]=useState(false);
  const locked=!codex&&dshLocked;
  const [viewGrid,setViewGrid]=useState(true);
  const writer=owner&&!locked;
  const [status,setStatus]=useState("连接中");
  const [notice,setNotice]=useState("");
  const [conflictCopy,setConflictCopy]=useState("");
  const [dragging,setDragging]=useState(false);
  const [tab,setTab]=useState("");
  const [palette,setPalette]=useState(false);
  const [theme,setTheme]=useState(()=>preference("theme","light"));
  const [follow,setFollow]=useState(true);
  const [reviewChoice,setReview]=useState(null);
  const [requesting,setRequesting]=useState(false);
  const [ids,setIds]=useState([]);
  const [elements,setElements]=useState([]);
  const [editing,setEditing]=useState(false);
  const [flash,setFlash]=useState(null);
  const [proposal,setProposal]=useState(null);
  const [sourceEdit,setSourceEdit]=useState(null);
  const [entries,setEntries]=useState(null);
  const review=reviewChoice??(codex?preference("review","off")==="on":true);
  const [phase,setPhase]=useState("");
  const [drawing,setDrawing]=useState(false);
  const historyRequest=useRef();
  const requestTimer=useRef();
  const preview=useRef();
  const visibleStamp=useRef("");
  const sceneGeneration=useRef(0);
  const selection=useRef("");
  const referenceScope=useRef(null);
  const [drafts]=useState(()=>new DraftReferences());
  const flashTimer=useRef();
  const members=new Set(ids);
  const items=elements.filter(item=>members.has(item.id));
  const target=items.length===1&&!editing?items[0]:null;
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
  const fitted=useRef(null);
  const toastTimer=useRef();
  const dirty=useRef(false);
  const submitted=useRef("");
  const baseline=useRef(null);
  const recent=useRef(new Map());
  const knownDisk=useRef(null);
  const incoming=useRef(null);
  const awaitingMerge=useRef(false);
  const lastWrite=useRef(null);
  const pendingSave=useRef(null);
  const compatible=useRef(false);
  const recovery=useRef(null);
  const writeError=useRef("");
  const switching=useRef(false);
  const liveApi=useRef();
  liveApi.current=api;
  const persistent=useRef(false);
  const bridgeVersion=useRef();
  const onDemand=useRef(false);
  const registering=useRef(null);
  const receipts=useRef(new Set());
  const reference=useReference({board:name,ids,writer,parentOrigin,toast,panel,referenceScope,drafts,retainAttachment});
  const multiple=panel?.selectionAction==="draft"||!!panel?.groups;
  function receipt(key) {
    const pending=panel.receipt(name,surfaceId,key).catch(()=>false).finally(()=>receipts.current.delete(pending));
    receipts.current.add(pending);
    return pending;
  }
  function retainAttachment(scope) {
    return multiple&&panel.receipt&&scope.persistable&&!onDemand.current&&receipt(scope.selectionRef);
  }
  function finishRegistration(request,ok) {
    if(registering.current!==request) return;
    registering.current=null;
    persistent.current=ok;
    if(!ok) {
      onDemand.current=true;
      return;
    }
    drafts.removed.splice(0,request.removed.length);
    if(request.reset===drafts.reset) drafts.reset=0;
    if(drafts.removed.length||drafts.reset) registerPanel();
  }
  function registerPanel() {
    if(!multiple||!panel.receipt||!allow.current) return;
    if(onDemand.current) {
      persistent.current=false;
      return;
    }
    if(registering.current) return;
    const request={removed:drafts.removed.slice(),reset:drafts.reset};
    registering.current=request;
    receipt(drafts.route).then(ok=>finishRegistration(request,ok));
  }
  function scopedRevision(current,scope) {
    const revision=revisionOf(current,scope?.attachment?liveIds(scope):undefined);
    return scope?.versions?`draft-${scope.selectionRef}:${scope.instance?scope.instance+":":""}${sceneGeneration.current}:${scope.generation}:${revision}`:revision;
  }
  function dropReference(scope) {
    if(scope?.versions) {
      drafts.entries.delete(scope.selectionRef);
      panel?.groups?.forget(scope.selectionRef);
    }
    if(!scope||scope!==referenceScope.current) return;
    referenceScope.current=null;
    reference.clearMark();
  }
  function clearReference(invalidate=false) {
    panel?.groups?.reset();
    drafts.entries.clear();
    dropReference(referenceScope.current);
    if(invalidate&&multiple) {
      drafts.reset++;
      registerPanel();
    }
  }
  function refreshReferences(elements) {
    if(multiple&&panel.receipt&&allow.current) {
      drafts.observe(elements);
      if(drafts.removed.length) registerPanel();
    } else drafts.refresh(elements);
    for(const scope of drafts.entries.values()) if(!scope.attachment) dropReference(scope);
    const scope=referenceScope.current;
    if(!scope?.versions||!drafts.has(scope)) dropReference(scope);
  }
  function resumeReferences(reconnect=false) {
    if(!allow.current) return;
    if(multiple||drafts.entries.size) send({type:"reference",selectionRef:drafts.route});
    if(reconnect) registerPanel();
  }
  useEffect(()=>{
    document.documentElement.dataset.theme=theme;
    remember("theme",theme);
  },[theme]);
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
  function track(current,manual) {
    const next=snapshot(current.getSceneElements());
    if(manual&&baseline.current) manualChanges(baseline.current,next,new Set(selectionOf(current)),recent.current);
    baseline.current=next;
  }
  function affected(current) {
    const changes=new Map();
    if(baseline.current) manualChanges(baseline.current,snapshot(current.getSceneElements()),new Set(selectionOf(current)),changes);
    return ()=>{
      for(const [key,fields] of changes) {
        const manual=recent.current.get(key);
        if(!manual) continue;
        for(const field of fields) manual.delete(field);
        if(fields.has("removed")||!manual.size) recent.current.delete(key);
      }
    };
  }
  function save(extra={},onSaved) {
    if(pendingSave.current) throw Error("正在保存对话修改");
    if(locked) throw Error(lockMessage);
    if(compatible.current&&lastWrite.current) {
      if(extra.id||extra.checkpoint) throw Error("正在保存，请稍候");
      return;
    }
    clearTimeout(timer.current);
    const current=liveApi.current;
    track(current,!extra.id);
    const elements=current.getSceneElements();
    const state=current.getAppState();
    const scene=JSON.parse(serializeAsJSON(saveFonts(elements),state,current.getFiles(),"local"));
    last.current=stamp(elements,state);
    submitted.current=last.current;
    dirty.current=true;
    setStatus("保存中");
    const writeId=crypto.randomUUID();
    writeError.current="";
    send({scene,seq:++seq.current,writeId,baseDisk:knownDisk.current,...extra});
    lastWrite.current={writeId,onSaved,concurrent:!!incoming.current||awaitingMerge.current};
  }
  function scheduleSave() {
    clearTimeout(timer.current);
    timer.current=setTimeout(()=>{
      if(!allow.current||!dirty.current||pendingSave.current||lastWrite.current) return;
      const state=liveApi.current.getAppState();
      if(compatible.current&&(pressed.current||state.editingTextElement||state.multiElement)) return scheduleSave();
      try {save()} catch(error) {setStatus("未保存");toast(error.message)}
    },140);
  }
  async function persistManual(check) {
    if(!dirty.current) return;
    if(writeError.current) throw Error(writeError.current);
    if(!lastWrite.current||submitted.current!==stamp(liveApi.current.getSceneElements(),liveApi.current.getAppState())) save();
    for(let tick=0;dirty.current&&tick<60;tick++) {
      await frame();
      if(writeError.current) throw Error(writeError.current);
      check();
    }
    if(dirty.current) throw Error("手动修改仍在保存，尚未应用此次改动");
  }
  function fit(current,items) {
    const targets=items??current.getSceneElements();
    if(!targets.length) {fitted.current=null;return}
    const state=current.getAppState();
    const {width,height}=state;
    const margin=Math.min(72,height*0.2);
    const {scrollX,scrollY,zoom}=zoomToFitBounds({
      bounds:getCommonBounds(targets),appState:state,fitToViewport:false,viewportZoomFactor:0.94,
      canvasOffsets:{top:margin,bottom:margin,left:12,right:12}
    }).appState;
    fitted.current={width,height,scrollX,scrollY,zoom:zoom.value,ids:items&&new Set(items.map(item=>item.id))};
    current.updateScene({appState:{scrollX,scrollY,zoom},captureUpdate:CaptureUpdateAction.NEVER});
  }
  function change(allElements,state) {
    const elements=liveApi.current?.getSceneElements()??allElements.filter(item=>!item.isDeleted);
    const view=fitted.current;
    if(view&&(view.scrollX!==state.scrollX||view.scrollY!==state.scrollY||view.zoom!==state.zoom.value)) fitted.current=null;
    else if(view&&(view.width!==state.width||view.height!==state.height)) {
      requestAnimationFrame(()=>{
        const current=liveApi.current;
        if(!current||fitted.current!==view||pressed.current||current.getAppState().editingTextElement) return;
        fit(current,view.ids&&current.getSceneElements().filter(item=>view.ids.has(item.id)));
      });
    }
    const ids=Object.keys(state.selectedElementIds).filter(id=>state.selectedElementIds[id]);
    const selected=ids.join("\n");
    if(selected!==selection.current) {
      if(!referenceScope.current?.attachment) dropReference(referenceScope.current);
      for(const scope of drafts.entries.values()) if(!scope.attachment) dropReference(scope);
      selection.current=selected;
      setIds(ids);
    }
    setEditing(!!state.editingTextElement||state.activeTool.type!=="selection");
    const key=stamp(elements,state);
    if(key!==visibleStamp.current) {
      sceneGeneration.current++;
      refreshReferences(elements);
      visibleStamp.current=key;
      setElements([...elements]);
    }
    if(!mounted.current&&!state.isLoading) {
      mounted.current=true;
      last.current=key;
      baseline.current=snapshot(elements);
      requestAnimationFrame(()=>{
        if(liveApi.current&&!dirty.current&&key===last.current) fit(liveApi.current);
      });
    }
    if(!allow.current || locked || pendingSave.current || !mounted.current || !liveApi.current) return;
    if(last.current===key) return;
    setViewGrid(state.gridModeEnabled);
    last.current=key;
    dirty.current=true;
    setStatus("保存中");
    scheduleSave();
  }
  function assertWritable(revision,scope) {
    if(locked) throw Error(lockMessage);
    if(switching.current||!allow.current||!liveApi.current||socket.current?.readyState!==1) throw Error("请在可编辑的窗口操作");
    if(pressed.current||sourceEdit||liveApi.current.getAppState().editingTextElement) throw Error("正在手动编辑，请完成后再试");
    if(!scope&&revision===undefined) return;
    if(scope?.versions) drafts.refresh(liveApi.current.getSceneElements());
    const actual=scopedRevision(liveApi.current,scope);
    if(scope&&(incoming.current||!scope.ids.length||(scope.versions?!drafts.has(scope):
        referenceScope.current!==scope||scope.revision!==actual)))
      throw Error("选区引用已失效，请重新选中并加入对话");
    if(revision!==undefined&&revision!==actual) throw Error("画布或选区已变化，请重新读取");
    if(revision!==undefined&&scope?.versions&&scope.attachment) {
      if(scope.missing.size===scope.ids.length) throw Error("原选区图形全部已删除或被替换，请重新选择后加入对话");
      if(scope.versions.some(target=>target?.locked)) throw Error("原选区包含锁定项，请先解锁再读取");
    }
  }
  function shareSelection(options) {
    assertWritable();
    if(!codex||!compatible.current||preview.current||busy.current||incoming.current) throw Error("请稍后再引用选区");
    const current=liveApi.current;
    const selected=selectionOf(current);
    const revision=revisionOf(current,selected);
    if(!selected.length||items.length!==selected.length||selected.some(key=>!members.has(key))||
      visibleStamp.current!==stamp(current.getSceneElements(),current.getAppState())) throw Error("选区已变化，请重新点击");
    if(options?.unmark) {
      clearReference();
      send({type:"reference",selectionRef:null});
      return toast("已取消关联");
    }
    if(panel?.selectionAction==="context"&&!multiple&&!options?.copyOnly&&!options?.transfer)
      throw Error("面板入口仍是旧版，请重新打开画布后再加入对话");
    if(multiple) {
      const scope=drafts.capture(selected,current.getSceneElements(),revision,!options?.copyOnly&&!options?.transfer,panel.groups?.has);
      referenceScope.current=scope;
      resumeReferences();
      return reference.discuss(scope,options);
    }
    const previous=referenceScope.current;
    if(previous?.revision!==revision||previous.count!==selected.length||selected.some((key,index)=>previous.ids[index]!==key)) {
      referenceScope.current={selectionRef:crypto.randomUUID().replaceAll("-","").slice(0,12),
        ids:Object.freeze(selected),count:selected.length,revision};
    }
    send({type:"reference",selectionRef:referenceScope.current.selectionRef});
    return reference.discuss(referenceScope.current,options);
  }
  function checkReference(command) {
    if(command.selectionRef===undefined&&command.draftRef===undefined) return;
    if((multiple?drafts.route!==command.selectionRef:command.draftRef!==undefined||referenceScope.current?.selectionRef!==command.selectionRef)||
      !["read","apply","preview"].includes(command.action)||
      (command.surfaceId!==undefined&&command.surfaceId!==surfaceId)||
      command.board!==name||command.selectedOnly!==true) throw Error("选区引用已失效，请重新选中并加入对话");
    let scope=multiple?drafts.entries.get(command.draftRef):referenceScope.current;
    if(command.restoreAttachment) {
      if(!multiple||command.action!=="read"||command.restoreAttachment.selectionRef!==command.draftRef||
         !scope&&(!persistent.current||incoming.current||writeError.current||awaitingMerge.current||drafts.reset||drafts.removed.length))
        throw Error("原选区尚未同步，请在原画布保存完成后重读");
      scope=drafts.restore(command.restoreAttachment,liveApi.current.getSceneElements(),panel.groups?.has);
    }
    if(!scope) throw Error("选区引用已失效，请重新选中并加入对话");
    assertWritable(undefined,scope);
    return scope;
  }
  function readyToSwitch() {
    const current=liveApi.current;
    const state=current?.getAppState();
    return !!state&&allow.current&&mounted.current&&!busy.current&&!pressed.current&&!dirty.current&&
      !preview.current&&!historyRequest.current&&!state.editingTextElement&&!state.multiElement&&!state.editingLinearElement&&
      !document.querySelector("dialog[open]")&&!document.activeElement?.closest("input,textarea,[contenteditable=true]")&&
      last.current===stamp(current.getSceneElements(),state);
  }
  function spotlight(list,title) {
    if(!list.length) return;
    clearTimeout(flashTimer.current);
    setFlash({items:list.slice(0,32),title});
    flashTimer.current=setTimeout(()=>setFlash(null),2000);
  }
  function paint(before,after,title,move=false) {
    const diff=difference(before,after);
    const index=new Map([...before,...after].map(item=>[item.id,item]));
    const updates=Object.entries(diff).flatMap(([kind,keys])=>keys.map(key=>({item:index.get(key),kind})))
      .filter(({item})=>item&&!item.containerId);
    spotlight(updates,title);
    const active=updates.filter(change=>change.kind!=="removed").map(change=>change.item);
    if(move&&active.length&&(!codex||!inView(liveApi.current,active))) fit(liveApi.current,active);
  }
  function serialize(elements,appState={},files) {
    const current=liveApi.current;
    const source=files||current.getFiles();
    const data=serializeAsJSON(saveFonts(elements),{...current.getAppState(),...appState},source,"local");
    if(new Blob([data]).size>24*1024*1024) throw Error("工程超过 24 MiB，请拆分画布");
    return data;
  }
  function update(elements,appState={},files,validated=false) {
    const current=liveApi.current;
    if(!validated) serialize(elements,appState,files);
    if(files) current.addFiles(Object.values(files));
    current.updateScene({elements,appState,captureUpdate:CaptureUpdateAction.IMMEDIATELY});
  }
  async function applySaved(id,{elements,appState,files}) {
    const scene=JSON.parse(serialize(elements,appState,files));
    const writeId=crypto.randomUUID();
    const root=document.getElementById("root");
    const current=liveApi.current;
    clearTimeout(timer.current);
    root.inert=true;
    setStatus("保存中");
    let timeout;
    try {
      await new Promise((resolve,reject)=>{
        pendingSave.current={writeId,resolve,reject};
        timeout=setTimeout(()=>socket.current?.close(),21000);
        send({type:"stage",id,writeId,scene,baseDisk:knownDisk.current,checkpoint:"before"});
      });
      update(elements,appState,files,true);
      await frame();
      affected(current)();
      track(current,false);
      last.current=stamp(current.getSceneElements(),current.getAppState());
      writeError.current="";
      setStatus("已保存");
    } catch(error) {
      if(allow.current) setStatus(writeError.current?"未保存":"已连接");
      throw error;
    } finally {
      clearTimeout(timeout);
      pendingSave.current=null;
      root.inert=false;
    }
  }
  function commit(ops,title="已修改选区") {
    try {
      assertWritable();
      if(busy.current||preview.current) throw Error("请先完成当前操作");
      if(!ops.length) throw Error("当前没有需要调整的图形");
      const before=api.getSceneElements();
      const next=planOps(before,ops);
      update(next);
      focusCanvas();
      toast(title);
      return true;
    } catch(error) {toast(error.message);return false}
  }
  function select(keys,focus=true) {
    if(!api||!Array.isArray(keys)) return;
    const selected=new Set(keys);
    const found=api.getSceneElements().filter(item=>selected.has(item.id));
    if(keys.length&&!found.length) throw Error("未找到要定位的图形");
    if(writer) {
      api.setActiveTool({type:"selection"});
      api.updateScene({appState:{selectedElementIds:Object.fromEntries(found.map(item=>[item.id,true])),selectedGroupIds:{},editingGroupId:null},captureUpdate:CaptureUpdateAction.NEVER});
    }
    if(focus&&found.length) {
      fit(api,found);
      spotlight(found.map(item=>({item,kind:"changed"})),"定位");
    }
  }
  function suggest({ops,scene,prepared,title,revision,scope,remote=false,fitAll=false}) {
    if(preview.current) throw Error("请先处理已有预览");
    assertWritable(revision,scope);
    const current=liveApi.current;
    const base=structuredClone(current.getSceneElements());
    const proposed=prepared?.elements??(scene?restore(restoreFonts(scene.elements.filter(item=>!item.isDeleted))):planOps(base,ops));
    checkChanges(scope,base,proposed);
    const candidate={title,base,ops,scene,prepared,remote,fitAll,elements:proposed,files:current.getFiles(),background:current.getAppState().viewBackgroundColor,
      scope,revision:scopedRevision(current,scope)};
    preview.current=candidate;
    setProposal(candidate);
    setPalette(false);
    return {pending:true,title,operations:ops?.length,requiresUserConfirmation:true};
  }
  function dismiss() {
    preview.current=null;
    setProposal(null);
    requestAnimationFrame(focusCanvas);
  }
  function accept(next) {
    const proposal=preview.current;
    if(!proposal||incoming.current) throw Error("其他窗口已修改画布，请重新预览");
    if(busy.current) throw Error("正在保存，请稍候");
    assertWritable(proposal.revision,proposal.scope);
    const {scene,base,prepared,remote,fitAll}=proposal;
    checkChanges(proposal.scope,base,next);
    if(dirty.current) {
      busy.current=true;
      persistManual(()=>assertWritable(proposal.revision,proposal.scope)).then(()=>{
        busy.current=false;
        if(preview.current===proposal) accept(next);
      }).catch(error=>{busy.current=false;toast(error.message)});
      return;
    }
    if(scene) {
      const elements=next.map(item=>newElementWith(item,{},true));
      update(elements,{viewBackgroundColor:scene.appState?.viewBackgroundColor||"#ffffff",selectedElementIds:{},selectedGroupIds:{}},scene.files);
      clearReference(true);
    } else {
      update(next,prepared?.appState,prepared?.files);
      if(proposal.scope&&!proposal.scope.attachment) dropReference(proposal.scope);
      if(prepared) api.setActiveTool({type:"selection"});
    }
    dismiss();
    requestAnimationFrame(()=>{
      try {
        const current=api.getSceneElements();
        const onSaved=remote?affected(api):undefined;
        if(remote) track(api,false);
        if(scene||fitAll||!base.length) fit(api);
        if(!scene) paint(base,current,"已接受",remote&&follow&&!fitAll&&!!base.length);
        save({checkpoint:"before"},onSaved);
        toast(scene?"已恢复历史版本":"已接受修改");
      } catch(error) {toast(error.message)}
    });
  }
  function prepareComponent(key,point) {
    assertWritable();
    const state=api.getAppState();
    const center=point??viewportCoordsToSceneCoords({clientX:state.offsetLeft+state.width/2,clientY:state.offsetTop+state.height/2},state);
    if(![center.x,center.y].every(value=>Number.isFinite(value)&&Math.abs(value)<1e6)) throw Error("组件中心坐标无效");
    const existing=structuredClone(api.getSceneElements());
    const generated=makeComponent(key,center);
    if(!generated.length) throw Error("组件中没有图形");
    const added=point?generated:placeNearCenter(generated,existing);
    const combined=restore([...existing,...added]);
    const template=key.startsWith("template-");
    const selected=template?[]:added.filter(item=>!item.containerId);
    const groups=selected.map(item=>item.groupIds?.at(-1)).filter(Boolean);
    const appState={selectedElementIds:Object.fromEntries(selected.map(item=>[item.id,true])),
      selectedGroupIds:Object.fromEntries(groups.map(group=>[group,true])),editingGroupId:null};
    let reveal=!existing.length;
    if(!point) {
      const [left,top,right,bottom]=getCommonBounds(added);
      const halfWidth=state.width/state.zoom.value/2,halfHeight=state.height/state.zoom.value/2;
      reveal=reveal||template||left<center.x-halfWidth+32||right>center.x+halfWidth-32||
        top<center.y-halfHeight+64||bottom>center.y+halfHeight-64;
    }
    return {elements:combined,appState,added,reveal};
  }
  function insert(key,point) {
    try {
      if(preview.current||busy.current) throw Error("请先完成当前操作");
      const {elements,appState,added,reveal}=prepareComponent(key,point);
      update(elements,appState);
      api.setActiveTool({type:"selection"});
      if(!point&&reveal) fit(api,added);
      if(innerWidth<900) setTab("");
      focusCanvas();
      toast(`已插入 ${added.length} 个可编辑图元`);
      return true;
    } catch(error) {toast(error.message);return false}
  }
  async function execute(command,id) {
    const current=liveApi.current;
    if(!current||!mounted.current) throw Error("编辑器正在载入，请稍后重试");
    if(busy.current) throw Error("画布正在处理其他操作");
    busy.current=true;
    try {
      const attached=checkReference(command);
      const check=()=>{
        if(typeof command.revision!=="string") throw Error("请先获取画布版本");
        assertWritable(command.revision,attached);
      };
      let svg,mode,layout,planned;
      const {action}=command;
      const remote=!!id;
      const staged=remote&&codex&&compatible.current&&["apply","import","insert"].includes(action);
      if(locked&&!["read","library","fit"].includes(action)) throw Error(lockMessage);
      if(preview.current&&!["read","library"].includes(action)) throw Error("画布有待确认的预览，请先接受或放弃");
      if(action==="library") return send({id,result:{components:catalog.map(({key,name})=>({key,name}))}});
      if(remote&&["apply","preview","insert","import"].includes(action)) setPhase("正在处理…");
      const needsPreview=()=>{
        if(action==="preview") return true;
        if(!remote) return false;
        if(command.previewOnly===true) return true;
        if(!codex) return review;
        if(action==="apply"&&command.ops.some(operation=>operation.op==="delete")) return true;
        if(!compatible.current&&current.getSceneElements().length&&(action!=="apply"||command.ops.length>1)) return true;
        return review;
      };
      const propose=changes=>{
        const preview=suggest({...changes,revision:command.revision,scope:attached,remote,fitAll:command.fit===true});
        send({id,result:{preview,revision:command.revision}});
      };
      if(action==="locate") {
        assertWritable();
        if(!Array.isArray(command.ids)||!command.ids.length||command.ids.length>500) throw Error("请提供 1–500 个图形 ID");
        select(command.ids);
        await frame();
      }
      if(action==="apply"||action==="preview") {
        check();
        const scope=new Set(liveIds(attached)??selectionOf(current));
        if(!Array.isArray(command.ops)) throw Error("需要操作列表");
        if(remote&&command.ops.some(op=>op.locked!==undefined)) throw Error("请在图层面板手动调整锁定状态");
        if(command.selectedOnly) {
          if(!scope.size||command.ops.some(op=>op.op==="add"||!scope.has(op.id))) throw Error("修改超出了当前选区");
          const removed=new Set(command.ops.filter(op=>op.op==="delete").map(op=>op.id));
          if(removed.size&&current.getSceneElements().some(item=>!scope.has(item.id)&&
            [item.startBinding?.elementId,item.endBinding?.elementId,item.frameId].some(id=>removed.has(id)))) {
            throw Error("删除会影响选区外的连线或画框内容，请先一并选中");
          }
        }
        if(codex&&remote) {
          if(command.ops.some(op=>op.op==="add")) {
            const reserved=new Set(current.getSceneElements().map(item=>item.id));
            for(const op of command.ops) if(op.op==="add") {
              if(reserved.has(op.id)) throw Error(`重复 ID ${op.id}，新增图形请使用新 ID`);
              reserved.add(op.id);
            }
          }
          if(dirty.current) track(current,true);
          if(!command.reposition) {
            const moved=new Map(current.getSceneElements().filter(item=>recent.current.get(item.id)?.has("position")).map(item=>[item.id,item]));
            for(const op of command.ops) {
              const original=moved.get(op.id);
              if(original&&["x","y"].some(axis=>op[axis]!==undefined&&op[axis]!==original[axis]))
                throw Error(`保留了手动位置 ${op.id}，请省略坐标。明确要求移动时传 reposition=true。`);
            }
          }
          planned=prepareOps(current,command.ops);
          checkChanges(attached,current.getSceneElements(),planned.elements);
        }
        if(codex&&remote&&action==="apply"&&command.checkOnly===true) {
          const previous=current.getSceneElements();
          const {issues,repairs,elements}=reviewLayout(previous,planned.elements,command.ops);
          checkChanges(attached,previous,elements);
          return send({id,result:{revision:command.revision,checkOnly:true,layout:{issues,repairs}}});
        }
        if(needsPreview()) return propose(planned?.files?{prepared:planned,title:"SVG 文字预览"}:{ops:command.ops,title:"修改预览"});
      }
      if(action==="insert") {
        check();
        if(!catalog.some(item=>item.key===command.key)) throw Error("请从 canvas_library 选择组件");
        const prepared=prepareComponent(command.key,command.x===undefined&&command.y===undefined?undefined:{x:command.x,y:command.y});
        if(needsPreview()) return propose({prepared,title:"插入预览"});
        if(remote) await persistManual(check);
        check();
        if(staged) await applySaved(id,prepared);
        else update(prepared.elements,prepared.appState);
        current.setActiveTool({type:"selection"});
        await frame();
        if(follow||prepared.elements.length===prepared.added.length) fit(current,prepared.added);
        if(!codex||prepared.elements.length!==prepared.added.length) spotlight(prepared.added.map(item=>({item,kind:"added"})),"已插入");
      }
      if(["apply","import","split","paste"].includes(action)) {
        check();
        const previous=current.getSceneElements();
        const before=previous.length;
        const prepared=action==="apply"?planned??prepareOps(current,command.ops):
          await prepareSvg(current,command.svg,check,action==="split"?target:null);
        if(action==="import"&&needsPreview()) return propose({prepared,title:"导入 SVG 预览"});
        if(remote) {
          await persistManual(check);
          check();
        }
        if(remote&&codex&&action==="apply") {
          const checked=reviewLayout(previous,prepared.elements,command.ops);
          prepared.elements=checked.elements;
          checkChanges(attached,previous,prepared.elements);
          if(checked.issues.length||checked.repairs.length) layout={issues:checked.issues,repairs:checked.repairs};
        }
        mode=prepared.mode;
        if(staged) await applySaved(id,prepared);
        else update(prepared.elements,prepared.appState,prepared.files);
        if(attached&&!attached.attachment) dropReference(attached);
        if(remote&&codex&&!before) current.setActiveTool({type:"selection"});
        await frame();
        if(action==="paste") {
          current.setActiveTool({type:"selection"});
          fit(current,current.getSceneElements().slice(before));
        } else if(!before||command.fit||!remote&&action==="import") fit(current);
        if(remote&&(before||!codex)) paint(previous,current.getSceneElements(),"已更新",follow&&!command.fit&&!!before);
        toast(mode||`已更新 ${command.ops?.length||1} 项`);
      }
      if(action==="fit") fit(current);
      if(action==="export") svg=await renderSvg(current);
      if(attached?.versions&&action!=="read") drafts.refresh(current.getSceneElements());
      const result=command.attachmentReceipt?{selected:[]}:{...describe(current,command.selectedOnly===true,liveIds(attached)),mode,layout};
      if(attached?.versions) result.revision=scopedRevision(current,attached);
      if(attached?.versions&&attached.attachment) result.selectionStatus=selectionStatus(attached);
      if(action==="read") {
        result.editingLocked=locked;
        if(codex) {
          if(dirty.current&&!pressed.current&&!current.getAppState().editingTextElement) track(current,true);
          const scope=command.selectedOnly?new Set(result.selected):null;
          result.recentManual=[...recent.current].filter(([key])=>!scope||scope.has(key))
            .map(([id,fields])=>({id,fields:[...fields]}));
          result.saved=!dirty.current&&!writeError.current&&!incoming.current;
          result.editing=pressed.current||!!sourceEdit||!!current.getAppState().editingTextElement;
          const {width,height}=current.getAppState();
          result.view={editorVersion:__CANVAS_VERSION__,visible:!document.hidden&&width>0&&height>0,width,height,contentInView:inView(current,current.getSceneElements()),
            surface:panel?"panel":"browser",selectionAction:compatible.current?reference.selectionAction:undefined};
          if(panel) {
            result.view.panelVersion=panel.panelVersion??"legacy";
            result.view.multipleSelections=compatible.current&&multiple;
            result.view.liveSelections=compatible.current&&multiple;
            result.view.persistentSelections=persistent.current;
            result.view.bridgeVersion=bridgeVersion.current;
            if(onDemand.current) {
              result.view.attachmentPersistence="onRead";
              if(command.requestPanelSync&&command.surfaceId===surfaceId&&command.board===name&&
                  command.selectedOnly===true&&!attached&&!persistent.current&&allow.current&&compatible.current) {
                registering.current??={syncId:crypto.randomUUID(),removed:drafts.removed.slice(),reset:drafts.reset};
                result.panelSync={route:drafts.route,syncId:registering.current.syncId};
              }
            }
            if(command.fromMessage===true&&attached?.attachment) {
              attached.retained=true;
              attached.persistable=true;
              panel.groups?.forget(attached.selectionRef);
            }
            if(attached?.attachment&&(attached.persistable||attached.restored)) {
              result.attachmentRecord=attachmentRecord(attached);
              result.view.restoredSelection=!!attached.restored;
            }
          }
          const mark=referenceScope.current;
          if(command.surfaceId===surfaceId&&mark&&(!attached||attached===mark)&&mark.revision===revisionOf(current)) {
            if(mark.marked) result.markedSelection={selectionRef:mark.selectionRef,count:mark.count};
            if(mark.requestStatus) result.view.selectionRequest={status:mark.requestStatus,count:mark.count};
          }
        }
        if(preview.current) result.preview={pending:true,title:preview.current.title};
      }
      if(["apply","import","insert","split","paste","export"].includes(action)) {
        if(staged) send({id,result:{...result,saved:true}});
        else save({id,result:id?result:undefined,svg,checkpoint:remote&&action!=="export"?"before":undefined});
        if(remote&&action!=="export") {
          if(codex&&!document.activeElement?.closest("input,textarea,select,[contenteditable=true],dialog")) focusCanvas();
        }
      }
      else send({id,result});
    } finally {busy.current=false;setPhase("")}
  }
  controls.current=execute;
  useEffect(()=>{
    let retry;
    let releasing;
    let syncTimer;
    function drain() {
      clearTimeout(syncTimer);
      const message=incoming.current;
      if(!message||!allow.current) return;
      const current=liveApi.current;
      const state=current?.getAppState();
      if(preview.current&&!busy.current) {
        dismiss();
        toast("其他窗口已修改画布，旧预览已取消");
      }
      if(dirty.current||writeError.current) return;
      if(!mounted.current||!state||busy.current||pressed.current||pendingSave.current||
        state.editingTextElement||state.editingLinearElement||state.multiElement||
        document.querySelector("dialog[open]")||document.activeElement?.closest("input,textarea,[contenteditable=true]")) {
        syncTimer=setTimeout(drain,100);
        return;
      }
      const {scene,disk}=message;
      const elements=restoreFonts(scene.elements.filter(item=>!item.isDeleted));
      const ids=new Set(elements.map(item=>item.id));
      const selected=selectionOf(current).filter(key=>ids.has(key));
      const groups=new Set(elements.filter(item=>state.selectedElementIds[item.id]).flatMap(item=>item.groupIds??[]));
      const appState={
        viewBackgroundColor:scene.appState?.viewBackgroundColor||"#ffffff",
        gridModeEnabled:scene.appState?.gridModeEnabled??true,
        selectedElementIds:Object.fromEntries(selected.map(key=>[key,true])),
        selectedGroupIds:Object.fromEntries(Object.keys(state.selectedGroupIds??{}).filter(key=>groups.has(key)).map(key=>[key,true])),
        editingGroupId:groups.has(state.editingGroupId)?state.editingGroupId:null
      };
      const wasEmpty=!current.getSceneElements().length;
      if(scene.files&&Object.keys(scene.files).length) current.addFiles(Object.values(scene.files));
      const next=snapshot(elements);
      if(baseline.current) manualChanges(baseline.current,next,new Set(selected),recent.current);
      baseline.current=next;
      last.current=stamp(elements,appState);
      refreshReferences(elements);
      setViewGrid(appState.gridModeEnabled);
      current.history.clear();
      current.updateScene({elements,appState,captureUpdate:CaptureUpdateAction.NEVER});
      knownDisk.current=disk;
      awaitingMerge.current=false;
      incoming.current=null;
      if(message.type!=="init") send({type:"synced",disk});
      resumeReferences();
      setStatus("已保存");
      if(wasEmpty&&elements.length) requestAnimationFrame(()=>{if(!pressed.current) fit(current)});
    }
    function finishRequest() {
      clearTimeout(requestTimer.current);
      setRequesting(false);
    }
    let disposed=false;
    async function connect() {
      let channel,build;
      try {
        const connection=panel?await panel.access(name,surfaceId):await browserConnection();
        if(disposed) return;
        build=connection.build;
        bridgeVersion.current=connection.bridgeVersion;
        onDemand.current=false;
        const address=`${canvasOrigin.replace("http:","ws:")}/live?board=${encodeURIComponent(name)}&handoff=1&surface=${surfaceId}&build=${build}`;
        channel=new WebSocket(address,connection.protocols);
      } catch {
        if(disposed) return;
        setStatus(dirty.current?"未保存":"重连中");
        setNotice("无法连接本机画布，请检查面板访问权限");
        retry=setTimeout(connect,5000);
        return;
      }
      socket.current=channel;
      channel.onclose=()=>{
        registering.current=null;
        persistent.current=false;
        if(dirty.current||pendingSave.current||writeError.current||incoming.current||busy.current) clearReference();
        else refreshReferences(liveApi.current?.getSceneElements()??[]);
        clearTimeout(syncTimer);
        incoming.current=null;
        finishRequest();
        releasing=null;
        clearTimeout(timer.current);
        clearTimeout(recovery.current);
        recovery.current=null;
        pendingSave.current?.reject(Error("连接已断开，请先读取画布核对保存状态"));
        setOwner(false);
        allow.current=false;
        dismiss();
        if(compatible.current&&!writeError.current) {
          clearTimeout(toastTimer.current);
          setNotice("");
        }
        setStatus(dirty.current?"未保存":"重连中");
        retry=setTimeout(connect,1400);
      };
      channel.onmessage=async event=>{
        const message=JSON.parse(event.data);
        const current=liveApi.current;
        if(message.type==="boards") return setBoards(message.boards);
        if(compatible.current&&(message.type==="mirror"||message.type==="conflict")) {
          if(message.type==="conflict"||!drafts.entries.size) clearReference(message.type==="conflict");
          if(lastWrite.current) lastWrite.current.concurrent=true;
          incoming.current=message;
          if(message.type==="conflict") {
            setConflictCopy(message.copy);
            if(message.writeId===lastWrite.current?.writeId) {
              lastWrite.current=null;
              dirty.current=submitted.current!==stamp(current.getSceneElements(),current.getAppState());
              if(dirty.current) scheduleSave();
            }
          }
          drain();
          return;
        }
        if(message.type==="transfer") {
          const ready=readyToSwitch();
          if(ready) {
            clearReference();
            releasing=message.key;
            allow.current=false;
            setOwner(false);
            setStatus("切换中");
          }
          channel.send(JSON.stringify({type:"transfer",key:message.key,ready}));
          return;
        }
        if(message.type==="transfer-error") {
          finishRequest();
          toast(message.error);
          return;
        }
        if((message.type==="released"||message.type==="retain")&&releasing===message.key) {
          releasing=null;
          const retained=message.type==="retain";
          allow.current=retained;
          setOwner(retained);
          setStatus(retained?"已连接":"只读");
          if(!retained) {
            setDshLocked(false);
            setTab("");
            setEntries(null);
            current.history.clear();
          }
          return;
        }
        if(message.type==="init" || message.type==="mirror") {
          let mismatch=false;
          if(message.type==="init"&&!message.parentOrigin) {
            compatible.current=message.build===build&&!!message.surfaceId;
            mismatch=message.build!==undefined&&!compatible.current;
            if(mismatch) message.writer=false;
            if(compatible.current) {
              if(message.surfaceId!==surfaceId) {
                clearReference();
                drafts.newRoute();
              }
              surfaceId=message.surfaceId;
              if(!panel) {
                const url=new URL(location.href);
                url.searchParams.set("surface",surfaceId);
                if(url.hash.startsWith("#selectionRef=")) url.hash="";
                history.replaceState(history.state,"",url);
              }
            }
          }
          if(dirty.current&&current) {
            if(message.type==="init"&&message.writer&&!message.parentOrigin) {
              const submittedWrite=lastWrite.current;
              const acknowledged=submittedWrite&&message.scene.canvasWrite===submittedWrite.writeId;
              if(acknowledged) {
                lastWrite.current.onSaved?.();
                lastWrite.current=null;
              }
              if(acknowledged&&submitted.current===stamp(current.getSceneElements(),current.getAppState())) {
                knownDisk.current=message.disk;
                dirty.current=false;
                writeError.current="";
                allow.current=true;
                setOwner(true);
                resumeReferences(true);
                setNotice("");
                setStatus("已保存");
                if(submittedWrite.concurrent) {
                  incoming.current=message;
                  drain();
                }
                return;
              }
              if(compatible.current&&!awaitingMerge.current&&(acknowledged?!submittedWrite.concurrent:message.disk===knownDisk.current)&&!recovery.current) {
                knownDisk.current=message.disk;
                lastWrite.current=null;
                allow.current=true;
                setOwner(true);
                resumeReferences(true);
                setNotice("");
                recovery.current=setTimeout(()=>{
                  if(!dirty.current) return;
                  setStatus("未保存");
                  setNotice("断线时有本地修改。请从画布菜单另存工程后刷新，以免覆盖其他窗口的修改。");
                },1300);
                try {save()} catch(error) {setStatus("未保存");setNotice(error.message)}
                return;
              }
            }
            setStatus("未保存");
            setNotice("断线时有本地修改。请从画布菜单另存工程后刷新，以免覆盖其他窗口的修改。");
            return;
          }
          if(message.type==="init") {
            if(!current||!message.writer||!compatible.current||knownDisk.current!==message.disk) clearReference();
            else refreshReferences(message.scene.elements);
            awaitingMerge.current=false;
            finishRequest();
            if(message.disk!==knownDisk.current||!current||!message.writer) recent.current.clear();
            knownDisk.current=message.disk;
            lastWrite.current=null;
            writeError.current="";
            setBoards(message.boards);
            setParentOrigin(message.parentOrigin);
            setPluginInfo(message.pluginInfo??null);
            if(message.parentOrigin&&window.parent!==window) window.parent.postMessage({type:"canvas:board",board:name},message.parentOrigin);
            allow.current=message.writer;
            resumeReferences(true);
            setOwner(message.writer);
            if(!message.writer||!message.parentOrigin) setDshLocked(false);
            setStatus(message.writer?"已连接":"只读");
            setNotice(mismatch?"画布版本已更新，请重新打开本机画布":"");
            setTab("");
            setEntries(null);
          }
          const {scene}=message;
          const appState={viewBackgroundColor:scene.appState?.viewBackgroundColor||"#ffffff",
            gridModeEnabled:scene.appState?.gridModeEnabled??true};
          setViewGrid(appState.gridModeEnabled);
          restoreFonts(scene.elements);
          baseline.current=snapshot(scene.elements);
          setElements(scene.elements.filter(item=>!item.isDeleted));
          last.current=stamp(scene.elements,appState);
          if(!current) setInitial({...scene,scrollToContent:false,appState:{...scene.appState,...appState,currentItemFontFamily:2,currentItemRoughness:0}});
          else {
            const fitMirror=message.type==="mirror"&&(!current.getSceneElements().length||fitted.current);
            if(message.type==="init") {
              current.history.clear();
              Object.assign(appState,{selectedElementIds:{},selectedGroupIds:{},editingGroupId:null});
            }
            current.addFiles(Object.values(scene.files||{}));
            current.updateScene({elements:scene.elements,appState,captureUpdate:CaptureUpdateAction.NEVER});
            if(fitMirror) requestAnimationFrame(()=>{if(!allow.current) fit(current)});
          }
        }
        if(message.type==="versions") {
          setEntries(message.entries);
          if(message.manual) toast("已保存一个版本");
        }
        if(message.type==="history-error") {historyRequest.current=null;setEntries([]);toast(message.error)}
        if(message.type==="revision"&&historyRequest.current?.key===message.key) {
          try {suggest({scene:message.scene,title:"恢复版本预览",revision:historyRequest.current.revision})}
          catch(error) {toast(error.message)}
          historyRequest.current=null;
        }
        if(message.type==="saved") {
          knownDisk.current=message.disk;
          awaitingMerge.current=!!message.merged;
          incoming.current=null;
          if(pendingSave.current&&message.writeId===pendingSave.current.writeId) {
            pendingSave.current.resolve();
            return;
          }
          if(message.seq===seq.current) {
            lastWrite.current?.onSaved?.();
            lastWrite.current=null;
            if(current&&submitted.current!==stamp(current.getSceneElements(),current.getAppState())) scheduleSave();
          }
        }
        if(message.type==="saved" && message.seq===seq.current &&
          current && submitted.current===stamp(current.getSceneElements(),current.getAppState())) {
          clearTimeout(recovery.current);
          recovery.current=null;
          writeError.current="";
          dirty.current=false;
          setStatus("已保存");
        }
        if(message.type==="exported") toast(`已导出至 drawings/${name}.svg`);
        if(message.type==="error") {
          if(pendingSave.current&&message.writeId===pendingSave.current.writeId) {
            if(message.error.includes("磁盘")) writeError.current=message.error;
            pendingSave.current.reject(Error(message.error));
            toast(message.error);
            return;
          }
          if(message.writeId===lastWrite.current?.writeId) lastWrite.current=null;
          writeError.current=message.error;
          setStatus("未保存");
          setNotice(message.error);
        }
        if(message.type==="command") {
          const command=message.command;
          if(command.panelProbe) {
            const valid=allow.current&&multiple&&compatible.current&&command.action==="read"&&command.board===name&&
              command.surfaceId===surfaceId&&command.selectionRef===drafts.route&&command.selectedOnly===true;
            const changes=command.panelProbe==="register"?registering.current:null;
            const result=valid?{route:drafts.route,...changes}:{error:"选区引用已失效或窗口不符"};
            if(valid&&command.panelProbe==="confirm"&&onDemand.current&&command.syncId&&
                registering.current?.syncId===command.syncId) {
              finishRegistration(registering.current,true);
              result.confirmed=persistent.current;
            }
            if(channel.readyState===1) channel.send(JSON.stringify({id:message.id,result}));
            return;
          }
          try {
            for(let tick=0;!mounted.current && tick<100;tick++) await frame();
            await controls.current(message.command,message.id);
          } catch(error) {if(channel.readyState===1) channel.send(JSON.stringify({id:message.id,result:{error:error.message}}))}
        }
      };
    }
    connect();
    const release=()=>{pressed.current=false;setDrawing(false)};
    const flush=()=>{if(dirty.current&&allow.current&&!pendingSave.current&&!writeError.current) save()};
    const protect=event=>{
      if(!dirty.current&&!pendingSave.current&&!receipts.current.size) return;
      event.preventDefault();
      event.returnValue=true;
    };
    window.addEventListener("beforeunload",protect);
    window.addEventListener("pointerup",release,true);
    window.addEventListener("pointercancel",release,true);
    window.addEventListener("pagehide",flush);
    return ()=>{
      disposed=true;
      registering.current=null;
      panel?.groups?.reset();
      drafts.entries.clear();
      referenceScope.current=null;
      clearTimeout(retry);
      clearTimeout(syncTimer);
      clearTimeout(timer.current);
      clearTimeout(toastTimer.current);
      clearTimeout(flashTimer.current);
      clearTimeout(requestTimer.current);
      clearTimeout(recovery.current);
      window.removeEventListener("pointerup",release,true);
      window.removeEventListener("pointercancel",release,true);
      window.removeEventListener("pagehide",flush);
      window.removeEventListener("beforeunload",protect);
      if(socket.current) {
        socket.current.onmessage=null;
        socket.current.onclose=null;
        socket.current.close();
      }
    };
  },[]);
  async function local(action,file,ops) {
    try {
      if(!writer||!api) throw Error("请在已连接的可编辑画布中导入");
      if(file?.size>12000000) throw Error("请选择 12 MB 以内的 SVG 文件");
      const revision=revisionOf(api);
      const svg=await file?.text();
      await controls.current({action,revision,svg,ops,manual:true});
      if(action!=="export") focusCanvas();
    } catch(error) {toast(error.message)}
  }
  useEffect(()=>{
    function drop(event) {
      setDragging(false);
      if(preview.current||!writer||event.dataTransfer.types.includes("application/x-canvas-selection")) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      const key=event.dataTransfer.getData("application/x-canvas-component");
      if(key&&api&&event.target.closest("main")) {
        event.preventDefault();
        event.stopImmediatePropagation();
        insert(key,viewportCoordsToSceneCoords(event,api.getAppState()));
        return;
      }
      const files=Array.from(event.dataTransfer.files);
      if(!files.some(isSvgFile)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if(files.length!==1) return toast("每次请拖入一张 SVG");
      local("import",files[0]);
    }
    function paste(event) {
      if(preview.current||event.defaultPrevented||!event.clipboardData||api?.getAppState().editingTextElement) return;
      const active=document.activeElement;
      if(active?.isContentEditable||active?.closest("input,textarea,select,[role=textbox],[role=dialog]")) return;
      if(!writer) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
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
  function editSource(event) {
    if(!codex||!writer||!api||busy.current||preview.current||event.target.tagName!=="CANVAS") return;
    const state=api.getAppState();
    if(state.activeTool.type!=="selection"||state.editingTextElement) return;
    const point=viewportCoordsToSceneCoords(event,state);
    const item=api.getSceneElements().findLast(element=>element.type==="image"&&element.customData?.svgFragment&&
      typeof element.customData.svgSourceText==="string"&&!element.locked&&element.opacity&&!element.crop&&!element.angle&&
      point.x>=element.x&&point.x<=element.x+element.width&&point.y>=element.y&&point.y<=element.y+element.height);
    if(!item||!state.selectedElementIds[item.id]) return;
    event.preventDefault();
    event.stopPropagation();
    setSourceEdit({id:item.id,text:item.customData.svgSourceText,revision:revisionOf(api)});
  }
  function closeSource() {
    setSourceEdit(null);
    requestAnimationFrame(focusCanvas);
  }
  function commitSource() {
    try {
      if(!writer||!allow.current||socket.current?.readyState!==1||busy.current||preview.current||
        revisionOf(api)!==sourceEdit.revision) throw Error("画布已变化，未覆盖原图");
      const prepared=prepareOps(api,[{op:"update",id:sourceEdit.id,text:sourceEdit.text}]);
      update(prepared.elements,{},prepared.files);
      closeSource();
    } catch(error) {setSourceEdit({...sourceEdit,error:error.message})}
  }
  async function switchTo(board) {
    if(!board || board===name) return;
    if(!/^[\p{L}\p{N}_-]{1,64}$/u.test(board)) return toast("图名限 1–64 个中英文、数字、下划线或短横线");
    if(busy.current||preview.current||pressed.current||api?.getAppState().editingTextElement) return toast("请先完成当前编辑");
    if(receipts.current.size) await Promise.all([...receipts.current]);
    if(busy.current||preview.current||pressed.current||api?.getAppState().editingTextElement) return toast("请先完成当前编辑");
    clearReference();
    switching.current=true;
    if(dirty.current) {
      save();
      for(let tick=0;dirty.current&&tick<40;tick++) await frame();
      if(dirty.current) {switching.current=false;return toast("请先确认画布已保存")}
    }
    if(panel) return openBoard(board);
    location.assign(`/?board=${encodeURIComponent(board)}${codex?`&surface=${surfaceId}`:""}`);
  }
  function pauseFollow() {
    if(follow) setFollow(false);
  }
  function colorOps(scope,stroke,fill) {
    return scope.filter(item=>!item.locked&&!item.containerId&&["text","rectangle","diamond","ellipse","arrow","line"].includes(item.type)).map(item=>({
      op:"update",id:item.id,strokeColor:stroke,
      ...["rectangle","diamond","ellipse"].includes(item.type)?{backgroundColor:fill}:{}
    }));
  }
  function localPreview(current,key,value) {
    const scope=assistScope(current,ids);
    let ops,title;
    if(key==="palette") {
      const [name,stroke,fill]=colors[value??0];
      ops=colorOps(scope.colorable.map(row=>row.item),stroke,fill);
      title=`配色预览 · ${name}`;
    } else if(key==="preview-font") {
      ops=scope.labels.filter(row=>row.family!==value).map(({item})=>({op:"update",id:item.id,fontFamily:value}));
      title=`字体预览 · ${presets.find(([,family])=>family===value)?.[0]??value}`;
    } else {
      const action=value??"tidy";
      const targets=new Set(scope.targets.map(row=>row.item.id));
      ops=layoutOps(current,[...targets],action);
      if(ids.length&&ops.some(op=>!targets.has(op.id))) throw Error("请选中完整分组后再排版");
      title=`${layouts[action]}预览`;
    }
    if(!ops.length) throw Error("当前内容无需调整");
    if(ops.length>500) throw Error("单次最多修改 500 项，请缩小选区");
    return suggest({ops,title});
  }
  function run(key,value) {
    try {
      if(key==="commands") return setPalette(true);
      if(key==="theme") return setTheme(theme==="dark"?"light":"dark");
      if(key==="link") return reference.copy(true);
      if(key==="discuss") return shareSelection(value);
      if(key==="copy"&&codex&&compatible.current&&ids.length) return shareSelection({copyOnly:true});
      if(key==="copy") return reference.copy();
      if(key==="review") {
        setReview(!review);
        if(codex) remember("review",review?"off":"on");
        return;
      }
      if(key==="follow") return setFollow(!follow);
      if(key==="toggle-editing") {
        if(codex||!owner||!allow.current||socket.current?.readyState!==1) return;
        if(!locked&&!readyToSwitch()) return toast("请先完成编辑、保存或预览");
        setTab("");
        setDshLocked(!locked);
        return;
      }
      if(key==="takeover") {
        if(codex||status!=="只读"||requesting||socket.current?.readyState!==1) return;
        socket.current.send(JSON.stringify({type:"takeover"}));
        setRequesting(true);
        requestTimer.current=setTimeout(()=>{
          setRequesting(false);
          toast("请在原窗口保存并关闭后再试");
        },5500);
        return;
      }
      if(!api) throw Error("正在连接画布");
      if(Object.hasOwn(tabs,key)) {
        setTab(tab===key?"":key);
        if(key==="history"&&writer) send({history:"list"});
        return;
      }
      if(key==="fit") return fit(api);
      if(key==="fit-scope") return fit(api,ids.length?items:undefined);
      assertWritable();
      if(key==="checkpoint") return save({checkpoint:"now"});
      if(key==="import") return input.current.click();
      if(key==="export"||key==="split") return local(key);
      if(key==="lock"||key==="unlock") {
        const locked=key==="lock";
        return commit(items.filter(item=>item.locked!==locked).map(item=>({op:"update",id:item.id,locked})),locked?"已锁定选区":"已解锁选区");
      }
      const current=api.getSceneElements();
      if(["preview-layout","palette","preview-font"].includes(key)) return localPreview(current,key,value);
      if(Object.hasOwn(layouts,key)) commit(layoutOps(current,ids,key),layouts[key]);
    } catch(error) {toast(error.message)}
  }
  useEffect(()=>{
    function keyboard(event) {
      if(event.isComposing||preview.current||palette) return;
      if(event.key==="Escape"&&tab&&!editing&&!event.target.closest("input,textarea,select,[contenteditable=true]")) {
        setTab("");
        event.stopPropagation();
      }
      if((event.metaKey||event.ctrlKey)&&event.shiftKey&&event.code==="KeyK"&&!editing&&!event.target.closest("input,textarea,select,[contenteditable=true]")) {
        event.preventDefault();
        event.stopPropagation();
        setPalette(true);
      }
    }
    window.addEventListener("keydown",keyboard,true);
    return ()=>window.removeEventListener("keydown",keyboard,true);
  },[tab,editing,palette]);
  const splitImage=target?.type==="image"&&!target.customData?.svgFragment&&api?.getFiles()[target.fileId]?.mimeType==="image/svg+xml";
  const showSelection=writer&&items.length>0&&!editing&&!drawing&&!tab&&!proposal&&!palette;
  const syncWarning=codex&&({"重连中":"正在重连…","未保存":"修改未保存，请勿关闭画布","只读":"画布只读，请重新打开"})[status];
  const message=phase||notice||syncWarning||(target?.customData?.svgFragment&&
    (codex&&target.customData.svgSourceText?"双击编辑 SVG 文字":"矢量分片 · 没有可直接编辑的文字"));
  const shared={api,elements,ids,writer,toast};
  return <>
    <Header {...{name,status,writer,tab,boards,switchTo,run,requesting,codex,pluginInfo}} locked={owner&&locked} refresh={async()=>{
      try {
        if(panel) return send({type:"boards"});
        setBoards(await (await fetch("/boards")).json());
      } catch {toast("无法读取画布列表")}
    }}/>
    <input hidden type="file" accept="image/svg+xml,.svg" ref={input} onChange={event=>{const file=event.target.files[0];if(file)local("import",file);event.target.value=""}}/>
    <div className="studio-workspace">
    <main className={tab&&!editing?"panel-active":""} onPointerDownCapture={event=>{
        pointerStart.current={clientX:event.clientX,clientY:event.clientY};
        if(event.target.tagName==="CANVAS"&&tab&&innerWidth<900) setTab("");
      }}
      onWheelCapture={event=>{if(event.target.tagName==="CANVAS") pauseFollow()}}
      onClickCapture={selectText}
      onDoubleClickCapture={editSource}
      onDragOverCapture={event=>{
        if(!writer) {
          event.preventDefault();
          event.dataTransfer.dropEffect="none";
          return;
        }
        if(event.dataTransfer.types.includes("application/x-canvas-component")) {
          event.preventDefault();
          event.dataTransfer.dropEffect="copy";
          return;
        }
        if(!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeaveCapture={event=>{
        if(!event.currentTarget.contains(event.relatedTarget)) setDragging(false);
      }}>
      {initial?<Excalidraw langCode="zh-CN" name={name} theme={theme} initialData={initial}
        excalidrawAPI={setApi} onChange={change} onDuplicate={unlockCopies} onPointerDown={()=>{pressed.current=true;setDrawing(true)}}
        onScrollChange={()=>{if(pressed.current) pauseFollow()}}
        onPointerUp={()=>pressed.current=false} viewModeEnabled={!writer} gridModeEnabled={writer?undefined:viewGrid}
        UIOptions={{canvasActions:{toggleTheme:false,gridMode:writer}}} />:<div className="loading">正在连接本地画布…</div>}
      {dragging&&<div className="drop-zone">松开导入文件 · SVG 自动拆分</div>}
      {showSelection&&<SelectionBar {...{api,items,run,commit}} split={splitImage}
        selectionAction={codex&&compatible.current&&reference.selectionAction}
        marked={reference.marked} attaching={reference.attaching}
        styleSelection={(stroke,fill)=>commit(colorOps(items,stroke,fill),"已更新配色")}/>}
      {flash&&<Highlights flash={flash} api={api}/>}
      {conflictCopy&&<div className="studio-pop sync-conflict" role="status">
        <span>同一处有改动，已另存为「{conflictCopy}」</span>
        <button className="accent" onClick={()=>switchTo(conflictCopy)}>查看副本</button>
        <Tool title="关闭副本提示" icon="close" onClick={()=>setConflictCopy("")}/>
      </div>}
      {message&&<output className="studio-toast" role="status">{message}</output>}
    </main>
    {tab&&api&&<aside className="studio-panel" aria-label={tabs[tab]}>
      <div className="studio-tabs">
        {Object.entries(tabs).map(([key,title])=><Tool key={key} title={title} icon={key} aria-pressed={tab===key} onClick={()=>run(key)}/>)}
        <div className="studio-grow"/><Tool title="关闭面板" icon="close" onClick={()=>setTab("")}/>
      </div>
      <div className="studio-section panel-title">{tabs[tab]}{ids.length>0&&<small>已选 {ids.length} 项</small>}</div>
      <div className="studio-panel-body">
        {tab==="properties"&&writer&&!!elements.length&&<StyleTools {...{elements,ids,writer,run}}/>}
        {tab==="history"?<History {...{entries,writer,run}} load={key=>{
            historyRequest.current={key,revision:revisionOf(api)};
            send({history:"load",key});
          }}/>:
          tab==="library"?<Library {...shared} insert={insert}/>:<Inspector {...shared} {...{select,commit,tab}}/>}
      </div>
    </aside>}
    </div>
    {palette&&<Palette {...{run,writer,follow,review,ids}} embedded={reference.embedded} close={()=>setPalette(false)}/>}
    {reference.dialog}
    {sourceEdit&&<Modal label="编辑 SVG 文字" extra="command-box" close={closeSource}>
      <label>SVG<input aria-label="SVG 文字" value={sourceEdit.text} maxLength={10000}
        onFocus={event=>event.target.select()}
        onChange={event=>setSourceEdit({...sourceEdit,text:event.target.value,error:null})}
        onKeyDown={event=>{if(event.key==="Enter"&&!event.nativeEvent.isComposing){event.preventDefault();commitSource()}}}/></label>
      <footer><span role="status">{sourceEdit.error||"保留原始效果"}</span>
        <button onClick={closeSource}>取消</button>
        <button className="accent" disabled={!sourceEdit.text.trim()||!writer} onClick={commitSource}>应用</button>
      </footer>
    </Modal>}
    {proposal&&<Proposal {...{proposal,accept}} close={dismiss} available={writer}/>}
  </>
}
const root=createRoot(document.getElementById("root"));
let surfaceId;
async function start() {
  const panel=await connectPanel();
  const params=new URL(location.href).searchParams;
  surfaceId=panel?.surfaceId||params.get("surface")||crypto.randomUUID();
  function openBoard(name) {
    document.title=`${name} · 本地画布`;
    root.render(<App key={name} {...{name,panel,openBoard}}/>);
  }
  openBoard(panel?.board||params.get("board")||"画布");
}
start().catch(()=>root.render("面板未连接，请在当前会话重新打开画布。"));
