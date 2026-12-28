import React,{memo,useEffect,useId,useMemo,useRef,useState} from "react";
import {Icon} from "./ui.jsx";
import {catalog,componentPreview,libraryKey,readLibrary,updateLibrary} from "./components.js";
import './library.css';

const views=[
  ["all","全部","grid"],["templates","模板","layout"],
  ["favorites","收藏","star"],["local","本地","layers"]
];
const categories=[...new Set(catalog.map(item=>item.category))].filter(name=>name!=="模板");
const normalize=value=>value.normalize("NFKC").toLowerCase().replace(/[\s_-]+/g,"");

function load() {
  try {return readLibrary()}
  catch(error) {return {items:[],favorites:[],error:error.message}}
}

function sectionsFor(store,view,category,query) {
  const terms=query.trim().split(/\s+/).map(normalize);
  const sections=[];
  function section(title,kind,items) {
    const matches=items.filter(item=>{
      if(view==="favorites"&&!store.favorites.includes(item.key)) return false;
      const text=normalize(kind==="local"?`${title} ${item.name}`:
        [item.name,item.category,item.key,item.keywords,item.description].join(" "));
      return terms.every(term=>text.includes(term));
    });
    if(matches.length) sections.push({title,kind,items:matches});
  }
  if(view==="all") {
    for(const name of categories) {
      if(!category||name===category) section(name,"icons",catalog.filter(item=>item.category===name));
    }
  }
  if(view==="favorites") section("收藏的图标","icons",catalog.filter(item=>item.category!=="模板"));
  if(!category&&view!=="local") section("架构模板","templates",catalog.filter(item=>item.category==="模板"));
  if(!category&&view!=="templates") section("本地组件","local",store.items);
  return sections;
}

function Star({filled=false,size=15}) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24"
    stroke="currentColor" fill={filled?"currentColor":"none"} strokeLinejoin="round" strokeWidth="1.75">
    <path d="m12 2.8 3 6 6.7 1-4.9 4.7 1.2 6.7-6-3.2-6 3.2 1.2-6.7-4.9-4.7 6.7-1Z"/>
  </svg>
}

function Part({part,tip}) {
  const {type,width=0,height=0,points,strokeColor,backgroundColor,strokeWidth=2}=part;
  const centerX=width/2+(part.angle&&points?Math.min(...points.map(point=>point[0])):0);
  const centerY=height/2+(part.angle&&points?Math.min(...points.map(point=>point[1])):0);
  const rotation=part.angle?` rotate(${part.angle*180/Math.PI} ${centerX} ${centerY})`:"";
  const radius=part.roundness?Math.min(part.roundness.value??32,width/4,height/4):0;
  const dash=part.strokeStyle==="dashed"?"8 5":part.strokeStyle==="dotted"?"2 4":undefined;
  return <g transform={`translate(${part.x} ${part.y})${rotation}`} opacity={(part.opacity??100)/100}
    stroke={strokeColor} fill={backgroundColor||"none"} strokeWidth={strokeWidth} strokeDasharray={dash}>
    {type==="rectangle"&&<rect width={width} height={height} rx={radius}/>}
    {type==="ellipse"&&<ellipse cx={centerX} cy={centerY} rx={centerX} ry={centerY}/>}
    {type==="diamond"&&<polygon points={`${centerX},0 ${width},${centerY} ${centerX},${height} 0,${centerY}`}/>}
    {points&&<polyline points={points.join(" ")} markerStart={part.startArrowhead?tip:undefined}
      markerEnd={part.endArrowhead?tip:undefined}/>}
    {type==="text"&&<text stroke="none" fill={strokeColor} fontSize={part.fontSize}>
      {part.text.split("\n").slice(0,12).map((row,index)=><tspan key={index} x="0"
        y={part.fontSize*(0.88+index*part.lineHeight)}>{row.slice(0,160)}</tspan>)}
    </text>}
  </g>
}

const Preview=memo(function Preview({item}) {
  const marker=useId();
  const {viewBox,parts}=useMemo(()=>componentPreview(item),[item]);
  return <svg className="cl-picture" aria-hidden="true" viewBox={viewBox} strokeLinecap="round" strokeLinejoin="round">
    {parts.some(part=>part.startArrowhead||part.endArrowhead)&&<defs>
      <marker id={marker} markerWidth="6" markerHeight="6" orient="auto-start-reverse" refX="5.5" refY="3">
        <path d="M0 0 6 3 0 6 1.5 3Z" fill="currentColor"/>
      </marker>
    </defs>}
    {parts.map((part,index)=><Part key={index} part={part} tip={`url(#${marker})`}/>)}
  </svg>
});

function Card({item,kind,active,writable,storageError,insert,change,remove}) {
  const {key,name}=item;
  const favoriteLabel=`${active?"取消收藏":"收藏"}${name}`;
  function drag(event) {
    if(!writable) return event.preventDefault();
    event.dataTransfer.effectAllowed="copy";
    event.dataTransfer.setData("application/x-canvas-component",key);
  }
  return <div className="cl-card">
    <button type="button" className="cl-insert" data-component-key={key} data-testid={`component-${key}`}
      aria-label={`插入${name}`} title={writable?`插入${name}，也可拖到画布`:"当前画布只读"}
      disabled={!writable} draggable={writable} onDragStart={drag} onClick={()=>insert(key)}>
      <span className="cl-art"><Preview item={item}/></span>
      <span className="cl-name">{name}</span>
      {item.description&&<span className="cl-description">{item.description}</span>}
    </button>
    <button type="button" className="cl-icon cl-favorite" data-favorite={key} aria-pressed={active}
      title={favoriteLabel} aria-label={favoriteLabel} disabled={!!storageError}
      onClick={()=>change({type:"favorite",key})}><Star filled={active} size={14}/></button>
    {kind==="local"&&<button type="button" className="cl-icon cl-remove" data-remove={key}
      aria-label={`删除${name}`} title={`删除${name}`} onClick={()=>remove(item)}>
      <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round">
        <path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/>
      </svg>
    </button>}
  </div>
}

function Empty({view,filtered,reset}) {
  const favorites=view==="favorites"&&!filtered;
  const local=view==="local"&&!filtered;
  return <div className="cl-empty" role="status">
    <span>{favorites?<Star size={23}/>:<Icon type={local?"library":"search"} size={23}/>}</span>
    <strong>{favorites?"还没有收藏":local?"保存常用的组合":"没有匹配的组件"}</strong>
    <p>{favorites?"点卡片上的星标，把常用组件放在这里。":local?
      "选中画布上的图形，在下方保存为本地组件。":"试试其他名称，或查看全部组件。"}</p>
    {!local&&<button type="button" onClick={reset}>{favorites?"浏览组件":"查看全部"}</button>}
  </div>
}

export function Library({api,elements,ids,writer,insert,toast}) {
  const [store,setStore]=useState(load);
  const [view,setView]=useState("all");
  const [category,setCategory]=useState("");
  const [query,setQuery]=useState("");
  const [saving,setSaving]=useState(false);
  const [name,setName]=useState("");
  const [removing,setRemoving]=useState(null);
  const results=useRef(null);
  const search=useRef(null);
  const writable=!!(api&&writer);
  const canSave=writable&&ids.length>0&&!store.error;
  const sections=useMemo(()=>sectionsFor(store,view,category,query),[store,view,category,query]);
  useEffect(()=>{
    function sync(event) {
      if(event.key===libraryKey||event.key===null) setStore(load());
    }
    window.addEventListener("storage",sync);
    return ()=>window.removeEventListener("storage",sync);
  },[]);
  useEffect(()=>{results.current.scrollTop=0},[view,category,query]);
  function cancel() {
    setSaving(false);
    setRemoving(null);
    setName("");
  }
  function show(next) {
    setView(next);
    setCategory("");
    setQuery("");
    cancel();
  }
  function change(action) {
    try {
      setStore(updateLibrary(action));
      return true;
    } catch(error) {
      toast(error.message);
      return false;
    }
  }
  function save(event) {
    event.preventDefault();
    if(canSave&&name.trim()&&change({type:"save",elements,ids,name})) {
      show("local");
      results.current.scrollTop=0;
      toast(`已保存本地组件「${name.trim()}」`);
    }
  }
  function keyboard(event) {
    if(event.key==="Escape"&&!event.nativeEvent.isComposing) {
      if(saving||removing) cancel();
      else if(query) setQuery("");
      else if(category) setCategory("");
      else return;
      event.preventDefault();
    }
    event.stopPropagation();
  }
  return <div className="canvas-library" data-testid="component-library" onKeyDown={keyboard}>
    <div className="cl-tools">
      <div className="cl-search">
        <Icon type="search" size={16}/>
        <input type="search" ref={search} data-testid="library-search" aria-label="搜索组件"
          placeholder="搜索组件或模板" autoComplete="off" spellCheck={false} value={query}
          onChange={event=>setQuery(event.target.value)}/>
        {query&&<button type="button" className="cl-icon" aria-label="清空搜索"
          onClick={()=>{setQuery("");search.current.focus()}}><Icon type="close" size={14}/></button>}
      </div>
      <div className="cl-views" role="group" aria-label="组件范围">
        {views.map(([key,label,icon])=><button type="button" key={key} data-library-view={key}
          onClick={()=>show(key)} aria-pressed={view===key}>
          {icon==="star"?<Star/>:<Icon type={icon} size={15}/>}{label}
        </button>)}
      </div>
      {view==="all"&&<div className="cl-filters" role="group" aria-label="组件分类">
        {categories.map(name=><button type="button" key={name} data-category={name}
          aria-pressed={name===category} onClick={()=>setCategory(category===name?"":name)}>{name}</button>)}
      </div>}
    </div>
    <div className="cl-results" ref={results} aria-label="组件列表">
      {sections.map(section=><section key={section.title} className="cl-section" aria-label={section.title}>
        <div className="cl-caption"><strong>{section.title}</strong><span>{section.items.length}</span></div>
        <div className={`cl-grid cl-${section.kind}`}>
          {section.items.map(item=><Card key={item.key} item={item} kind={section.kind}
            active={store.favorites.includes(item.key)} writable={writable} storageError={store.error}
            insert={insert} change={change} remove={item=>{cancel();setRemoving(item)}}/>)}
        </div>
      </section>)}
      {!sections.length&&<Empty view={view} filtered={!!query.trim()||!!category} reset={()=>show("all")}/>}
    </div>
    <div className="cl-footer">
      {store.error&&<p role="alert">{store.error}</p>}
      {removing?<div className="cl-confirm">
        <strong>删除本地组件「{removing.name}」？</strong>
        <p>已插入画布的图形会保留。</p>
        <div className="cl-actions">
          <button type="button" autoFocus onClick={cancel}>取消</button>
          <button type="button" className="cl-danger" data-action="confirm-remove"
            onClick={()=>{if(change({type:"remove",key:removing.key})) cancel()}}>确认删除</button>
        </div>
      </div>:saving?<form onSubmit={save}>
        <label>组件名称<input autoFocus aria-label="组件名称" data-testid="component-name" maxLength={32}
          value={name} onChange={event=>setName(event.target.value)} placeholder="例如，双机缓存" autoComplete="off"/></label>
        <p>{canSave?`当前选中 ${ids.length} 项，图形和文字仅存于此浏览器。`:"请在可编辑画布中选择图形"}</p>
        <div className="cl-actions">
          <button type="button" onClick={cancel}>取消</button>
          <button type="submit" className="cl-primary" data-action="save-component" disabled={!canSave||!name.trim()}>保存</button>
        </div>
      </form>:<>
        <button type="button" className="cl-save" data-action="save-selection" data-testid="save-selection"
          aria-label="保存选区为组件" disabled={!canSave} onClick={()=>setSaving(true)}>
          <Icon type="plus" size={16}/>保存选区为组件{canSave&&<span>{ids.length}</span>}
        </button>
        <p className="cl-hint">{writable?"点击插入，或拖到画布指定位置":"当前画布只读，可浏览和收藏组件"}</p>
      </>}
    </div>
  </div>
}
