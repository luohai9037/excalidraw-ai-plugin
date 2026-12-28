import React,{useLayoutEffect,useMemo,useRef,useState} from "react";
import {FONT_FAMILY} from "@excalidraw/excalidraw";
import {fontName,presets} from "./fonts.js";
import './inspector.css';

const names={
  rectangle:"矩形",diamond:"菱形",ellipse:"椭圆",line:"线条",arrow:"箭头",freedraw:"画笔",
  text:"文字",image:"图片",frame:"画框",magicframe:"智能画框",iframe:"网页",embeddable:"嵌入内容"
};
const paths={
  search:"M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6",
  clear:"m6 6 12 12M18 6 6 18",check:"m4 12 5 5L20 6",minus:"M5 12h14",
  locate:"M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5m11-3a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  rename:"m4 16 12-12a2.8 2.8 0 0 1 4 4L8 20l-5 1Zm10-10 4 4M13 20h8",
  front:"M4 4h12v12H4zM9 19v1h11V9h-1",back:"M8 8h12v12H8zM5 15H4V4h11v1",
  lock:"M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 4v3",
  unlock:"M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0m-4 7v3",
  fold:"m7 4 5 5 5-5M7 20l5-5 5 5",expand:"m7 9 5-5 5 5M7 15l5 5 5-5",
  right:"m9 6 6 6-6 6",down:"m6 9 6 6 6-6",
  group:"M4 4h4v4H4zM16 4h4v4h-4zM4 16h4v4H4zM16 16h4v4h-4zM8 6h8M8 18h8M6 8v8M18 8v8",
  text:"M5 8V5h14v3M12 5v14m-4 0h8",rectangle:"M4 5h16v14H4z",
  diamond:"m12 2 10 10-10 10L2 12Z",ellipse:"M21 12a9 8 0 1 1-18 0 9 8 0 1 1 18 0Z",
  arrow:"M4 20 20 4M9 4h11v11",line:"M4 20 20 4",freedraw:"M3 18C6 8 11 2 12 5s-5 15 0 13 4-8 9-8",
  frame:"M3 7h18M3 17h18M7 3v18M17 3v18",
  image:"M3 4h18v16H3zM3 17l6-6 5 5 3-3 4 4M15 8h1",
  layers:"m3 8 9-5 9 5-9 5Zm0 5 9 5 9-5M3 17l9 5 9-5",
  reset:"M4 10a8 8 0 1 1 1.5 7M4 4v6h6",none:"M4 20 20 4M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0Z"
};
const shapes=["rectangle","diamond","ellipse"];
const limit=500;
const rowId=row=>row.item.id;
const sessionKey=rows=>rows.length>limit?"over-limit":rows.map(row=>row.version).join("|");
const revision=(item,label)=>`${item.id}:${item.version}:${item.versionNonce}:${label?.id}:${label?.version}:${label?.versionNonce}`;
const displayNumber=value=>String(Number(value.toFixed(3)));

function Icon({name,size=16}) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]||paths.layers}/>
  </svg>;
}

function Tool({name,title,...props}) {
  return <button type="button" className="ci-tool" data-action={name} title={title} aria-label={title} {...props}>
    <Icon name={name}/>
  </button>;
}

export function indexScene(elements) {
  const labels=new Map(),byId=new Map(),rows=[];
  for(const item of elements) {
    if(!item.isDeleted&&item.type==="text"&&item.containerId) labels.set(item.containerId,item);
  }
  for(let index=elements.length-1;index>=0;index--) {
    const item=elements[index];
    if(item.isDeleted||item.containerId||item.type==="selection") continue;
    const label=item.type==="text"?item:labels.get(item.id);
    const text=label?.originalText??label?.text??"";
    const kind=item.customData?.svgFragment?"矢量分片":names[item.type]||"元素";
    const title=String(item.customData?.layerName||item.name||text.trim()||`${kind} ${index+1}`);
    const version=revision(item,label);
    const row={item,index,kind,title,label,text,version,family:fontName(label?.fontFamily)};
    rows.push(row);
    byId.set(item.id,row);
    if(label) byId.set(label.id,row);
  }
  return {rows,byId};
}

function groupLayers(rows) {
  const groups=new Map(),roots=[];
  for(const row of rows) {
    const chain=row.item.groupIds||[];
    let children=roots;
    for(let level=chain.length-1;level>=0;level--) {
      const groupId=chain[level];
      if(!groups.has(groupId)) {
        const group={groupId,title:`分组 ${groups.size+1}`,members:[],children:[]};
        groups.set(groupId,group);
        children.push(group);
      }
      const group=groups.get(groupId);
      group.members.push(row);
      children=group.children;
    }
    children.push(row);
  }
  return {roots,groups};
}

function visibleLayers(roots,folded) {
  const list=[];
  function visit(nodes,depth) {
    for(const node of nodes) {
      list.push({node,depth});
      if(node.children&&!folded.has(node.groupId)) visit(node.children,depth+1);
    }
  }
  visit(roots,0);
  return list;
}

function Search({title,value,change}) {
  return <div className="ci-search">
    <Icon name="search"/>
    <input type="text" aria-label={title} placeholder={title} value={value}
      onChange={event=>change(event.target.value)}
      onKeyDown={event=>{if(event.key==="Escape"&&!event.nativeEvent.isComposing) change("")}}/>
    {value&&<Tool name="clear" title="清空搜索" onClick={()=>change("")}/>}
  </div>;
}

function Scope({rows,chosen,select,unit}) {
  return <div className="ci-bar ci-scope">
    <span>已选 <b>{chosen.length}</b> / {rows.length} {unit}</span>
    <button type="button" data-action="select-all" disabled={!rows.length||chosen.length===rows.length}
      onClick={()=>select(rows.map(rowId),false)}>全选结果</button>
    <button type="button" data-action="deselect" disabled={!chosen.length}
      onClick={()=>select([],false)}>清空</button>
    <Tool name="locate" title="定位所选" disabled={!chosen.length} onClick={()=>select(chosen.map(rowId),true)}/>
  </div>;
}

function ItemList({list,selected,select,query,folded,toggle,rename}) {
  const textMode=!folded;
  const height=textMode?48:34;
  const viewport=useRef(null),anchor=useRef(null);
  const [top,setTop]=useState(0),[size,setSize]=useState(400);
  const single=selected.size===1?[...selected][0]:null;
  useLayoutEffect(()=>{
    const element=viewport.current;
    const observer=new ResizeObserver(()=>setSize(element.clientHeight));
    observer.observe(element);
    return ()=>observer.disconnect();
  },[]);
  useLayoutEffect(()=>{
    viewport.current.scrollTop=0;
    setTop(0);
    anchor.current=null;
  },[query]);
  useLayoutEffect(()=>{
    if(!single) return;
    const position=list.findIndex(({node})=>node.item?.id===single);
    if(position<0) return;
    const element=viewport.current;
    const offset=position*height;
    if(offset<element.scrollTop) element.scrollTop=offset;
    else if(offset+height>element.scrollTop+element.clientHeight) element.scrollTop=offset+height-element.clientHeight;
    setTop(element.scrollTop);
  },[single,height,list]);

  function pick(event,node,position,additive) {
    const extend=additive||event.metaKey||event.ctrlKey;
    const next=extend?new Set(selected):new Set();
    const start=event.shiftKey&&node.item&&anchor.current?list.findIndex(entry=>entry.node.item?.id===anchor.current):-1;
    if(start>=0) {
      for(let index=Math.min(start,position);index<=Math.max(start,position);index++) {
        const item=list[index].node.item;
        if(item) next.add(item.id);
      }
    } else {
      const members=node.members||[node];
      const remove=extend&&members.every(row=>selected.has(rowId(row)));
      for(const row of members) {
        if(remove) next.delete(rowId(row));
        else next.add(rowId(row));
      }
      anchor.current=node.item?.id;
    }
    select([...next],!extend&&start<0);
  }

  const first=Math.max(0,Math.floor(Math.min(top,list.length*height)/height)-5);
  const last=first+Math.ceil(size/height)+11;
  return <div className="ci-list" ref={viewport} onScroll={event=>setTop(event.currentTarget.scrollTop)}>
    {!list.length&&<div className="ci-empty"><Icon name={query?"search":textMode?"text":"layers"} size={24}/>
      {query?"没有匹配结果":textMode?"画布中暂无文字":"画布中暂无图层"}</div>}
    <div style={{height:list.length*height,paddingTop:first*height}}>
      {list.slice(first,last).map(({node,depth},offset)=>{
        const group=!!node.members,position=first+offset;
        const active=group?node.members.every(row=>selected.has(rowId(row))):selected.has(rowId(node));
        const partial=group&&!active&&node.members.some(row=>selected.has(rowId(row)));
        const title=textMode?node.text:node.title;
        const opened=group&&!folded.has(node.groupId);
        return <div key={group?`group:${node.groupId}`:rowId(node)} className="ci-row"
          style={{height,paddingInlineStart:6+Math.min(depth,6)*11}} data-selected={active}
          data-group-id={node.groupId} data-layer-id={!textMode?node.item?.id:undefined}
          data-text-id={textMode?rowId(node):undefined}>
          <button type="button" role="checkbox" className="ci-check" aria-checked={partial?"mixed":active}
            aria-label={`选择 ${title}`} onClick={event=>pick(event,node,position,true)}>
            {(active||partial)&&<Icon name={partial?"minus":"check"} size={12}/>}
          </button>
          {group&&<button type="button" className="ci-fold" aria-expanded={opened}
            aria-label={`${opened?"折叠":"展开"}${title}`} onClick={()=>toggle(node.groupId)}>
            <Icon name={opened?"down":"right"} size={13}/>
          </button>}
          <button type="button" className="ci-item" aria-pressed={active} title={title}
            onClick={event=>pick(event,node,position,false)}
            onDoubleClick={()=>{if(!group&&rename) rename(node)}}>
            <Icon name={group?"group":node.item.type} size={15}/>
            <span className="ci-caption"><span>{title}</span>
              {textMode&&<small>{node.label.containerId?`${node.kind}内 · `:""}{node.family||"原字体"} · {displayNumber(node.label.fontSize)}</small>}
            </span>
            {group&&<small>{node.members.length}</small>}
            {(node.item?.locked||node.label?.locked)&&<Icon name="lock" size={13}/>}
          </button>
        </div>;
      })}
    </div>
  </div>;
}

function LockButton({chosen,write,writer}) {
  const locked=chosen.filter(row=>row.item.locked);
  const unlock=locked.length>0,targets=unlock?locked:chosen;
  return <Tool name={unlock?"unlock":"lock"} title={`${unlock?"解锁":"锁定"}所选`}
    disabled={!writer||!targets.length||targets.length>limit||!unlock&&targets.some(row=>row.label?.locked)}
    onClick={()=>write(targets,()=>({locked:!unlock}),unlock?"已解锁图层":"已锁定图层")}/>;
}

function Layers({rows,selected,select,writer,write}) {
  const [query,setQuery]=useState(""),[folded,setFolded]=useState(new Set());
  const [editing,setEditing]=useState(null);
  const results=useMemo(()=>{
    const needle=query.trim().toLowerCase();
    return needle?rows.filter(row=>[row.title,row.kind,row.text,rowId(row)].some(value=>value.toLowerCase().includes(needle))):rows;
  },[rows,query]);
  const {roots,groups}=useMemo(()=>groupLayers(results),[results]);
  const list=useMemo(()=>visibleLayers(roots,folded),[roots,folded]);
  const chosen=results.filter(row=>selected.has(rowId(row)));
  const target=chosen.length===1?chosen[0]:null;
  const enabled=writer&&chosen.length>0&&chosen.length<=limit&&!chosen.some(row=>row.item.locked||row.label?.locked);
  useLayoutEffect(()=>{if(!enabled||editing!==target?.version) setEditing(null)},[enabled,editing,target?.version]);
  function rename(row) {
    if(writer&&!row.item.locked&&!row.label?.locked) setEditing(row.version);
  }
  function toggle(groupId) {
    const next=new Set(folded);
    if(next.has(groupId)) next.delete(groupId);
    else next.add(groupId);
    setFolded(next);
  }
  function order(layerOrder) {
    const front=layerOrder==="front";
    const sorted=[...chosen].sort((left,right)=>front?left.index-right.index:right.index-left.index);
    write(sorted,()=>({layerOrder}),front?"置顶图层":"置底图层");
  }
  return <>
    <div className="ci-block">
      <div className="ci-bar">
        <Search title="搜索图层、类型或 ID" value={query} change={value=>{setQuery(value);setFolded(new Set())}}/>
        {groups.size>0&&<Tool name={folded.size?"expand":"fold"} title={folded.size?"展开全部分组":"折叠全部分组"}
          onClick={()=>setFolded(folded.size?new Set():new Set(groups.keys()))}/>}
      </div>
      <Scope rows={results} chosen={chosen} select={select} unit="层"/>
      {enabled&&target&&editing===target.version?<form className="ci-bar" onSubmit={event=>{
        event.preventDefault();
        const layerName=event.currentTarget.elements.layerName.value.trim();
        if(layerName===target.title||write([target],()=>({layerName}),"重命名图层")) setEditing(null);
      }}>
        <input className="ci-field" autoFocus name="layerName" aria-label="图层名称" placeholder="使用默认名称"
          defaultValue={target.title} onFocus={event=>event.target.select()}
          onKeyDown={event=>{if(event.key==="Escape"&&!event.nativeEvent.isComposing) setEditing(null)}}/>
        <Tool name="clear" title="取消重命名" onClick={()=>setEditing(null)}/>
        <Tool type="submit" name="check" title="保存图层名称"/>
      </form>:<div className="ci-bar ci-tools">
        <Tool name="rename" title="重命名图层" disabled={!enabled||!target} onClick={()=>rename(target)}/>
        <Tool name="front" title="置顶" disabled={!enabled} onClick={()=>order("front")}/>
        <Tool name="back" title="置底" disabled={!enabled} onClick={()=>order("back")}/>
        <LockButton chosen={chosen} writer={writer} write={write}/>
      </div>}
      {chosen.length>limit&&<div className="ci-note">每次最多修改 {limit} 层</div>}
    </div>
    <ItemList {...{list,selected,select,query,folded,toggle,rename}}/>
  </>;
}

function common(rows,read) {
  const value=read(rows[0]);
  return rows.every(row=>read(row)===value)?value:"";
}

function useDraft() {
  const [draft,setDraft]=useState({});
  function field(name,initial) {
    return {name,value:draft[name]??initial,onChange:event=>{
      const next={...draft,[name]:event.target.value};
      if(next[name]===initial) delete next[name];
      setDraft(next);
    }};
  }
  return {draft,field,dirty:Object.keys(draft).length>0,reset:()=>setDraft({})};
}

function Actions({dirty,reset,action,children}) {
  return <div className="ci-bar ci-actions">
    <Tool name="reset" title="放弃修改" disabled={!dirty} onClick={reset}/>
    <button className="ci-primary" type="submit" data-action={action} disabled={!dirty}>{children}</button>
  </div>;
}

function Replacement({query,targets,writer,enabled,write,toast,hasDraft}) {
  const [replacement,setReplacement]=useState("");
  const [preview,setPreview]=useState(null);
  const scope=sessionKey(targets);
  useLayoutEffect(()=>setPreview(null),[scope,query,replacement,enabled,hasDraft]);
  function prepare() {
    const updates=new Map();
    let count=0;
    for(const row of targets) {
      const parts=row.text.split(query);
      count+=parts.length-1;
      if(row.text.length+(parts.length-1)*(replacement.length-query.length)>10000) return toast("替换后单段文字不能超过 10000 字");
      const text=parts.join(replacement);
      if(!text.trim()) return toast("替换会清空整段文字，请调整选区或替换内容");
      updates.set(rowId(row),text);
    }
    const first=targets[0];
    const start=Math.max(0,first.text.indexOf(query)-5);
    const excerpt=text=>(start?"…":"")+text.slice(start,start+80);
    setPreview({updates,count,before:excerpt(first.text),after:excerpt(updates.get(rowId(first)))});
  }
  function replace() {
    if(write(targets,row=>({text:preview.updates.get(rowId(row))}),`已替换 ${preview.count} 处文字`)) setPreview(null);
  }
  return <>
    <div className="ci-bar">
      <input className="ci-field" aria-label="替换为" placeholder="替换为" value={replacement}
        maxLength={10000} disabled={!writer}
        onChange={event=>setReplacement(event.target.value)}/>
      <button type="button" className="ci-secondary" data-action="preview-replace"
        title={hasDraft?"请先应用或放弃文字修改":"预览所选文字的替换结果"}
        disabled={!enabled||!query||query===replacement||!!preview||hasDraft} onClick={prepare}>预览替换</button>
    </div>
    {preview&&enabled&&<div className="ci-preview" aria-live="polite">
      <strong>{targets.length} 段 · {preview.count} 处{!replacement&&" · 删除匹配内容"}</strong>
      <del title={preview.before}>{preview.before}</del>
      <span title={preview.after}>{preview.after}</span>
      <div className="ci-bar">
        <button type="button" onClick={()=>setPreview(null)}>取消</button>
        <button type="button" className="ci-primary" data-action="replace" onClick={replace}>确认替换</button>
      </div>
    </div>}
  </>;
}

const presetNames=new Set(presets.map(([,name])=>name));
function TextFields({rows,enabled,write,toast,setHasDraft}) {
  const {draft,field,dirty,reset}=useDraft();
  useLayoutEffect(()=>{
    if(!dirty) return;
    setHasDraft(true);
    return ()=>setHasDraft(false);
  },[dirty,setHasDraft]);
  const single=rows.length===1;
  const family=common(rows,row=>row.family)||"";
  const size=common(rows,row=>row.label.fontSize);
  function submit(event) {
    event.preventDefault();
    if(!dirty||!enabled) return;
    const patch={...draft};
    if(patch.text!==undefined&&(!patch.text.trim()||patch.text.length>10000)) return toast("单段文字需为 1–10000 字，不能全为空白");
    if(patch.fontSize!==undefined) {
      patch.fontSize=Number(patch.fontSize);
      if(!Number.isFinite(patch.fontSize)||patch.fontSize<1||patch.fontSize>500) return toast("字号范围为 1–500");
    }
    if(write(rows,()=>patch,`已更新 ${rows.length} 段文字`)) reset();
  }
  return <form className="ci-block" onSubmit={submit} noValidate>
    <fieldset disabled={!enabled}>
      <div className="ci-type">
        <label>字体<select aria-label="字体" {...field("fontFamily",family)}>
          <option value="" disabled>{single?"原字体":"混合字体"}</option>
          {presets.map(([label,name])=><option key={name} value={name} style={{fontFamily:name}}>{label} · {name}</option>)}
          {Object.keys(FONT_FAMILY).filter(name=>!presetNames.has(name)).map(name=>
            <option key={name} value={name} style={{fontFamily:name}}>{name}</option>)}
        </select></label>
        <label>字号<input type="number" aria-label="字号" min="1" max="500" step="any" placeholder="混合"
          {...field("fontSize",size===""?"":displayNumber(size))}/></label>
      </div>
      {single&&<textarea aria-label="编辑文字" rows={3} spellCheck="false" {...field("text",rows[0].text)}
        onKeyDown={event=>{
          if(event.key==="Enter"&&(event.metaKey||event.ctrlKey)&&!event.nativeEvent.isComposing) submit(event);
        }}/>}
      {enabled&&<Actions {...{dirty,reset}} action="apply-text">{single?"应用文字":`应用到 ${rows.length} 段`}</Actions>}
    </fieldset>
  </form>;
}

function TextPanel({rows,selected,select,writer,write,toast}) {
  const [query,setQuery]=useState("");
  const [hasDraft,setHasDraft]=useState(false);
  const results=useMemo(()=>rows.filter(row=>row.label&&row.text.includes(query)),[rows,query]);
  const list=useMemo(()=>results.map(node=>({node,depth:0})),[results]);
  const chosen=results.filter(row=>selected.has(rowId(row)));
  const targets=chosen.filter(row=>!row.item.locked&&!row.label.locked&&(row.item.type==="text"||shapes.includes(row.item.type)));
  const enabled=writer&&targets.length>0&&targets.length<=limit;
  const inspected=targets.length?targets:chosen;
  return <>
    <div className="ci-block">
      <Search title="查找文字" value={query} change={setQuery}/>
      <Replacement {...{query,targets,writer,enabled,write,toast,hasDraft}}/>
      <Scope rows={results} chosen={chosen} select={select} unit="段"/>
      {targets.length!==chosen.length&&<div className="ci-note">已排除 {chosen.length-targets.length} 段锁定或不支持编辑的文字</div>}
      {targets.length>limit&&<div className="ci-note">每次最多修改 {limit} 段</div>}
    </div>
    {inspected.length>0&&<TextFields key={`${enabled}:${sessionKey(inspected)}`} rows={inspected} {...{enabled,write,toast,setHasDraft}}/>}
    <ItemList {...{list,selected,select,query}}/>
  </>;
}

const numericFields={
  x:["X 坐标",-1e6,1e6],y:["Y 坐标",-1e6,1e6],width:["宽度",0,1e6],height:["高度",0,1e6],
  angle:["旋转角度",-360000,360000,"°"],opacity:["不透明度",0,100,"%"],strokeWidth:["线宽",0,100]
};

function NumberField({name,rows,field}) {
  const [label,min,max,unit]=numericFields[name];
  const relative=rows.length>1&&(name==="x"||name==="y");
  const title=relative?(name==="x"?"水平偏移":"垂直偏移"):label;
  const original=relative?0:common(rows,row=>row.item[name]);
  const value=name==="angle"&&original!==""?original*180/Math.PI:original;
  return <label>{title}<span className="ci-number">
    <input type="number" aria-label={title} min={min} max={max} step="any" placeholder="混合"
      {...field(name,value===""?"":displayNumber(value))}/>
    {unit&&<span>{unit}</span>}
  </span></label>;
}

function ColorField({title,control}) {
  const color=control.value.trim();
  const hex=color.match(/^#[\da-f]{6}/i)?.[0]||(/^#[\da-f]{3,4}$/i.test(color)?
    "#"+[...color.slice(1,4)].map(char=>char+char).join(""):"#000000");
  return <div className="ci-color">
    <span>{title}</span>
    <div className="ci-bar">
      <div className="ci-swatch">
        <span style={{backgroundColor:color||"var(--soft)"}}>{!color&&<Icon name="minus"/>}</span>
        <input type="color" aria-label={`${title}取色`} value={hex} onChange={control.onChange}/>
      </div>
      <input type="text" className="ci-field" aria-label={title} placeholder="混合" spellCheck="false" {...control}/>
      <Tool name="none" title={`${title}设为透明`} onClick={()=>control.onChange({target:{value:"transparent"}})}/>
    </div>
  </div>;
}

function PropertyFields({rows,enabled,write,toast}) {
  const {draft,field,dirty,reset}=useDraft();
  const free=rows.every(({item})=>!item.startBinding&&!item.endBinding);
  const resizable=item=>shapes.includes(item.type)||["frame","magicframe","image","iframe","embeddable"].includes(item.type);
  const width=rows.every(({item})=>resizable(item)||item.type==="text"&&item.autoResize===false);
  const height=rows.every(({item})=>resizable(item));
  const stroke=rows.every(({item})=>shapes.includes(item.type)||["line","arrow","freedraw"].includes(item.type));
  const color=rows.every(({item})=>shapes.includes(item.type)||["text","line","arrow","freedraw"].includes(item.type));
  const fill=stroke&&rows.every(row=>row.item.type!=="arrow");
  const strokeTitle=rows.every(row=>row.item.type==="text")?"文字颜色":rows.some(row=>row.label)?"描边与文字":"描边颜色";
  const number=name=><NumberField {...{name,rows,field}}/>;
  function submit(event) {
    event.preventDefault();
    if(!dirty||!enabled) return;
    const patch={};
    for(const [name,value] of Object.entries(draft)) {
      if(numericFields[name]) {
        const [label,min,max]=numericFields[name];
        const amount=Number(value);
        if(!value.trim()||!Number.isFinite(amount)||amount<min||amount>max) return toast(`${label}需在 ${min} 至 ${max} 之间`);
        if((name==="width"||name==="height")&&amount<=0) return toast(`${label}必须大于 0`);
        patch[name]=name==="angle"?amount*Math.PI/180:amount;
      } else if(name==="strokeColor"||name==="backgroundColor") {
        if(!CSS.supports("color",value.trim())) return toast("请输入有效颜色，如 #5263FF");
        patch[name]=value.trim();
      } else patch[name]=value;
    }
    const changes=row=>{
      const result={...patch};
      if(rows.length>1) {
        if("x" in patch) result.x=row.item.x+patch.x;
        if("y" in patch) result.y=row.item.y+patch.y;
      }
      return result;
    };
    if(write(rows,changes,"已更新属性")) reset();
  }
  return <form className="ci-properties" onSubmit={submit} noValidate>
    <fieldset disabled={!enabled}>
      <div className="ci-block">
        <strong>{free?"位置与外观":"外观"}</strong>
        <div className="ci-grid">
          {free&&<>{number("x")}{number("y")}</>}
          {width&&number("width")}{height&&number("height")}
          {free&&number("angle")}{number("opacity")}
        </div>
      </div>
      {color&&<div className="ci-block">
        <ColorField title={strokeTitle} control={field("strokeColor",common(rows,row=>row.item.strokeColor))}/>
        {fill&&<ColorField title="填充颜色" control={field("backgroundColor",common(rows,row=>row.item.backgroundColor))}/>}
        {stroke&&<div className="ci-grid">
          {number("strokeWidth")}
          <label>线型<select aria-label="线型" {...field("strokeStyle",common(rows,row=>row.item.strokeStyle))}>
            <option disabled value="">混合</option>
            <option value="solid">实线</option>
            <option value="dashed">虚线</option>
            <option value="dotted">点线</option>
          </select></label>
        </div>}
      </div>}
      {enabled&&<div className="ci-block"><Actions {...{dirty,reset}} action="apply-properties">
        {rows.length===1?"应用属性":`应用到 ${rows.length} 项`}
      </Actions></div>}
    </fieldset>
  </form>;
}

function Properties({rows,selected,writer,select,write,toast}) {
  const chosen=rows.filter(row=>selected.has(rowId(row)));
  if(!chosen.length) return <div className="ci-empty"><Icon name="locate" size={24}/>选择元素以查看属性</div>;
  const locked=chosen.filter(row=>row.item.locked||row.label?.locked).length;
  const enabled=writer&&!locked&&chosen.length<=limit;
  return <>
    <div className="ci-block">
      <div className="ci-bar">
        <Icon name={chosen.length===1?chosen[0].item.type:"layers"}/>
        <strong className="ci-title">{chosen.length===1?chosen[0].title:`已选 ${chosen.length} 项`}</strong>
        <Tool name="locate" title="定位所选" onClick={()=>select(chosen.map(rowId),true)}/>
        <LockButton {...{chosen,writer,write}}/>
      </div>
      {locked>0&&<div className="ci-note">{locked} 项已锁定，属性只读</div>}
      {chosen.length>limit&&<div className="ci-note">每次最多修改 {limit} 项</div>}
    </div>
    <PropertyFields key={`${enabled}:${sessionKey(chosen)}`} rows={chosen} {...{enabled,write,toast}}/>
  </>;
}

function previousValue(row,name) {
  if(name==="text") return row.text;
  if(name==="fontSize") return row.label.fontSize;
  if(name==="fontFamily") return row.family;
  if(name==="layerName") return row.item.customData?.layerName||"";
  return row.item[name];
}

export function Inspector({tab,api,elements,ids,writer,select,commit,toast}) {
  const {rows,byId}=useMemo(()=>indexScene(elements),[elements]);
  const [viewIds,setViewIds]=useState(null);
  useLayoutEffect(()=>setViewIds(null),[api,writer]);
  const selected=new Set();
  for(const id of writer?ids:viewIds??ids) {
    const row=byId.get(id);
    if(row) selected.add(rowId(row));
  }
  function choose(keys,focus=true) {
    if(!writer) setViewIds(keys);
    if(writer||focus) select(keys,focus);
  }
  function write(targets,changes,description) {
    if(!writer||!api||!targets.length) return false;
    const state=api.getAppState();
    if(state.viewModeEnabled||state.editingTextElement) {
      toast("画布当前只读或正在编辑文字");
      return false;
    }
    if(targets.length>limit) {
      toast(`每次最多修改 ${limit} 项，请缩小选区`);
      return false;
    }
    const live=new Map(api.getSceneElements().filter(item=>!item.isDeleted).map(item=>[item.id,item]));
    const ops=[];
    for(const row of targets) {
      const id=rowId(row),item=live.get(id),label=live.get(row.label?.id);
      const active=state.selectedElementIds;
      if(!selected.has(id)||!(active[id]||label&&active[label.id])||!item||revision(item,label)!==row.version) {
        toast("选区或内容已变化，请重新确认");
        return false;
      }
      const fields=Object.entries(changes(row)).filter(([name,value])=>value!==previousValue(row,name));
      if(!fields.length) continue;
      if((item.locked||label?.locked)&&!(fields.length===1&&fields[0][0]==="locked"&&fields[0][1]===false)) {
        toast("请先单独解锁图层");
        return false;
      }
      ops.push({op:"update",id,...Object.fromEntries(fields)});
    }
    if(!ops.length) {
      toast("内容没有变化");
      return false;
    }
    return commit(ops,description);
  }
  const props={rows,selected,select:choose,writer:!!writer&&!!api,write,toast};
  return <div className="ci-inspector" data-inspector={tab} onKeyDown={event=>event.stopPropagation()}>
    {!props.writer&&<div className="ci-readonly"><Icon name="lock" size={13}/>只读</div>}
    {tab==="layers"&&<Layers {...props}/>}
    {tab==="text"&&<TextPanel {...props}/>}
    {tab==="properties"&&<Properties {...props}/>}
  </div>;
}
