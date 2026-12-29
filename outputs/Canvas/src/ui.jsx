import React,{useEffect,useLayoutEffect,useRef,useState} from "react";
import {getCommonBounds,sceneCoordsToViewportCoords} from "@excalidraw/excalidraw";
import {fontName,presets} from "./fonts.js";
import {canvasOrigin} from "./panel.js";

const paths={
  discuss:"M7 18H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-6l-5 3.5V18ZM12 8v6m-3-3h6",
  quote:"M7 18H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-6l-5 3.5V18ZM8 9h2v2.5l-2 2M14 9h2v2.5l-2 2",
  pending:"M20 12a8 8 0 1 1-8-8",
  review:"M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Zm13 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  link:"M9 15l6-6m-5-2 2-2a5 5 0 0 1 7 7l-2 2m-3 3-2 2a5 5 0 0 1-7-7l2-2",
  layers:"m2 7 10-5 10 5-10 5Zm0 5 10 5 10-5M2 17l10 5 10-5",
  library:"M4 4h6v6H4zM4 15h6v6H4zM15 15h6v6h-6zM18 3v8m-4-4h8",
  properties:"M3 6h9m5 0h4M3 12h4m5 0h9M3 18h9m5 0h4M12 4h5v4h-5zm-5 6h5v4H7zm5 6h5v4h-5z",
  text:"M4 8V4h16v4M12 4v16m-4 0h8",history:"M3 11a9 9 0 1 1 2 7M3 4v7h7m2-5v6l4 2",
  down:"m6 9 6 6 6-6",close:"m6 6 12 12M18 6 6 18",plus:"M12 4v16M4 12h16",check:"m4 12 5 5L20 6",
  command:"M9 9H6a3 3 0 1 1 3-3v12a3 3 0 1 1-3-3h12a3 3 0 1 1-3 3V6a3 3 0 1 1 3 3Z",
  theme:"M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z",
  fit:"M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5M8 9h8v6H8z",
  import:"M12 16V3m-5 5 5-5 5 5M4 14v6h16v-6",export:"M12 3v13m-5-5 5 5 5-5M4 15v5h16v-5",
  lock:"M5 10h14v11H5zm3 0V7a4 4 0 0 1 8 0v3m-4 4v3",
  unlock:"M5 10h14v11H5zm3 0V7a4 4 0 0 1 8 0m-4 7v3",
  closedPadlock:"M7 10h10a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2ZM8 10V7a4 4 0 0 1 8 0v3m-4 4v3",
  openPadlock:"M5 10h10a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Zm8 0V7a4 4 0 0 1 8 0v1m-11 6v3",
  offline:"M3 3l18 18M9 5.4A16 16 0 0 1 22 8M2 8a16 16 0 0 1 3.4-1.9M6 12a10 10 0 0 1 3.4-1.6m5.4.1A10 10 0 0 1 18 12m-9 4a5 5 0 0 1 6 0m-3 3h.01",
  copy:"M9 9h12v12H9zM5 15H3V3h12v2",search:"M16 16l5 5M18 10A8 8 0 1 1 2 10a8 8 0 1 1 16 0Z",
  palette:"M21 10c0-5-5-8-10-8a10 10 0 0 0 0 20c5 0 1-5 4-6 3-1 6 0 6-6ZM7 9h.5M11 6h.5M16 8h.5M6 14h.5",
  layout:"M3 3v18M7 5h13v5H7zm0 9h9v5H7z",target:"M20 12a8 8 0 1 0-16 0 8 8 0 1 0 16 0ZM12 1v5m0 12v5M1 12h5m12 0h5M11 12h2",
  left:"M4 3v18M8 7h12M8 12h7M8 17h10",right:"M20 3v18M4 7h12M9 12h7M6 17h10",
  centerX:"M12 2v20M3 7h18M7 12h10M5 17h14",centerY:"M2 12h20M7 3v18M12 7v10M17 5v14",
  top:"M3 4h18M7 8v12m5-12v7m5-7v10",bottom:"M3 20h18M7 4v12m5-7v7m5-10v10",
  distributeX:"M3 4v16m18-16v16M9 7v10m6-10v10",distributeY:"M4 3h16M4 21h16M7 9h10M7 15h10",
  row:"M2 7h4v10H2zm8 0h4v10h-4zm8 0h4v10h-4z",column:"M7 2h10v4H7zm0 8h10v4H7zm0 8h10v4H7z",
  grid:"M4 4h6v6H4zm10 0h6v6h-6zM4 14h6v6H4zm10 0h6v6h-6z",
  tidy:"M3 4h7v6H3zM3 14h7v6H3zm11-5h7v6h-7zM10 7h2v10h-2m2-5h2",
  connect:"M3 3h6v6H3zm12 12h6v6h-6zM9 6h9v6m-3-3 3 3 3-3",
  more:"M5 12h.1m6.9 0h.1m6.9 0h.1",back:"m14 6-6 6 6 6"
};
export function Icon({type,size=18}) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={type==="more"?3.5:1.75} strokeLinecap="round" strokeLinejoin="round"><path d={paths[type]}/></svg>
}
export const tabs={layers:"图层",text:"文字",properties:"属性",library:"组件库",history:"版本历史"};
export const layouts={left:"左对齐",centerX:"水平居中",right:"右对齐",top:"顶对齐",centerY:"垂直居中",bottom:"底对齐",distributeX:"水平等距",distributeY:"垂直等距",row:"横向排列",column:"纵向排列",grid:"网格排列",tidy:"智能布局",connect:"依次连线"};
export const colors=[
  ["鸢尾紫","#6046c5","#ece7ff"],["湖蓝","#225faf","#dcecff"],["松绿","#087c69","#d6f6ee"],
  ["琥珀","#a85d0d","#ffefc9"],["珊瑚","#b52e54","#ffe4eb"],["石墨","#354257","#e8edf4"]
];
export function Tool({icon,title,children,...props}) {
  return <button type="button" aria-label={title} title={title} {...props}><Icon type={icon}/>{children}</button>
}
export function useOutside(ref,close) {
  useEffect(()=>{
    const outside=event=>{if(!ref.current?.contains(event.target)) close()};
    const escape=event=>{if(event.key==="Escape") close()};
    document.addEventListener("pointerdown",outside,true);
    document.addEventListener("keydown",escape,true);
    return ()=>{
      document.removeEventListener("pointerdown",outside,true);
      document.removeEventListener("keydown",escape,true);
    };
  },[close,ref]);
}
export function Modal({children,close,label,extra=""}) {
  const dialog=useRef();
  useEffect(()=>{
    const current=dialog.current;
    current.showModal();
    current.querySelector("input")?.focus();
    return ()=>current.close();
  },[]);
  return <dialog aria-label={label} className={`studio-dialog ${extra}`} ref={dialog} onCancel={close}
    onPointerDown={event=>{if(event.target===dialog.current) close()}}><div>{children}</div></dialog>
}
function DshEditingControl({status,writer,locked,requesting,run}) {
  const [visible,setVisible]=useState(false);
  useEffect(()=>{
    if(!visible) return;
    const dismiss=event=>{if(event.key==="Escape") setVisible(false)};
    window.addEventListener("keydown",dismiss,true);
    return ()=>window.removeEventListener("keydown",dismiss,true);
  },[visible]);
  const state=requesting?"切换中":locked?"已锁定":status;
  const details={
    "只读":["在此编辑","其他窗口可编辑 · 当前只读","点击在此编辑，原窗口转为只读","takeover"],
    "已锁定":["解锁本窗口","本窗口已锁定","点击解锁，恢复手动和对话修改","toggle-editing"],
    "切换中":["切换中","正在切换编辑窗口","等待原窗口确认"],
    "连接中":["连接中","正在连接本机画布","连接后即可查看编辑状态"],
    "重连中":["重连中","连接已断开","正在重连，暂时无法修改"],
    "未保存":["未保存","未保存","请先另存工程，避免刷新丢失修改"],
    "保存中":["保存中","本窗口可编辑 · 保存中","保存完成后可锁定"]
  };
  const [label,heading,hint,action]=details[state]??["锁定本窗口",`本窗口可编辑 · ${state}`,"点击锁定，暂停手动和对话修改","toggle-editing"];
  const offline=["重连中","未保存"].includes(state);
  const icon=offline?"offline":writer?"openPadlock":"closedPadlock";
  return <div className="editing-status" onMouseEnter={()=>setVisible(true)} onMouseLeave={()=>setVisible(false)}>
    <button type="button" className={`state ${writer?"online":""}`} data-status={state} aria-label={label}
      aria-describedby="editing-hint" aria-disabled={!action} onFocus={()=>setVisible(true)} onBlur={()=>setVisible(false)}
      onClick={()=>{if(action) run(action)}}>
      <Icon type={icon} size={19}/>
      <span role="status">{state}</span>
    </button>
    <div id="editing-hint" hidden={!visible} role="tooltip">
      <strong>{heading}</strong>
      <span>{hint}</span>
    </div>
  </div>
}
export function Header({name,status,writer,locked,tab,boards,refresh,switchTo,run,requesting,codex,pluginInfo}) {
  const [open,setOpen]=useState(false);
  const [query,setQuery]=useState("");
  const anchor=useRef();
  useOutside(anchor,()=>setOpen(false));
  const toggle=()=>{
    if(!open) {refresh();setQuery("")}
    setOpen(!open);
  };
  const results=boards.filter(board=>board.toLowerCase().includes(query.trim().toLowerCase()));
  return <header className="studio-bar" data-status={codex?status:undefined}>
    <div className="studio-anchor" ref={anchor}>
      <button className="studio-brand" title="管理画布" aria-label="管理画布" onClick={toggle}><img width="30" height="30" alt="" src={`${canvasOrigin}/dist/mark.svg`}/></button>
      <button className="board" title="切换画布" aria-expanded={open} onClick={toggle}><strong>{name}</strong><Icon type="down" size={14}/></button>
      {open&&<nav className="studio-pop boards-menu">
        <div className="studio-section">本机画布 <small>{boards.length}</small></div>
        <form onSubmit={event=>{event.preventDefault();if(query.trim()){switchTo(query.trim());setOpen(false)}}}>
          <input autoFocus name="board" placeholder="搜索或新建画布" aria-label="画布名称" maxLength={64} value={query} onChange={event=>setQuery(event.target.value)}/>
          <button className="accent" disabled={!query.trim()}>{boards.includes(query.trim())?"打开":"新建"}</button>
        </form>
        <div className="board-list">{results.map(board=><button key={board} onClick={()=>{switchTo(board);setOpen(false)}}><Icon type={board===name?"check":"layers"} size={16}/>{board}</button>)}</div>
        <button onClick={()=>{setOpen(false);run("link")}} title="仅限这台电脑使用"><Icon type="link"/>复制本机链接</button>
        <button onClick={()=>{setOpen(false);run("history")}}><Icon type="history"/>版本历史</button>
        <button onClick={()=>{setOpen(false);run("theme")}}><Icon type="theme"/>切换明暗外观
          {(codex||!pluginInfo?.support&&pluginInfo?.version)&&<small>v{codex?__CANVAS_VERSION__:pluginInfo.version}</small>}
        </button>
        {!codex&&pluginInfo?.support&&<details className="dsh-support">
          <summary>版本与兼容性 <small>v{pluginInfo.version}</small></summary>
          {pluginInfo.support.map(line=><p key={line}>{line}</p>)}
        </details>}
      </nav>}
    </div>
    {!codex&&<DshEditingControl {...{status,writer,locked,requesting,run}}/>}
    <div className="studio-grow"/>
    <Tool icon="layers" title="图层" aria-pressed={tab==="layers"} onClick={()=>run("layers")}/>
    <Tool icon="library" title="组件库" aria-pressed={tab==="library"} onClick={()=>run("library")}/>
    <Tool icon="fit" title="适应画布" onClick={()=>run("fit")}/>
    <Tool icon="import" className="wide-tool" title="导入 SVG" disabled={!writer} onClick={()=>run("import")}/>
    <Tool icon="export" className="export-tool" title="导出 SVG" disabled={!writer} onClick={()=>run("export")}><span>导出 SVG</span></Tool>
    <Tool icon="more" title="全部命令" onClick={()=>run("commands")}/>
  </header>
}
export function Palette({run,close,writer,follow,review,ids,embedded}) {
  const [query,setQuery]=useState("");
  const [active,setActive]=useState(0);
  const commands=[
    ...Object.entries(tabs),["fit","适应画布"],["theme","切换明暗外观"],["link","复制本机链接"],
    ...writer?[["import","导入 SVG"],["export","导出 SVG"],["checkpoint","保存一个版本"],
      ["copy",`${embedded?"在对话中引用":"复制"}${ids.length?"选区":"画布"}${embedded?"":"引用"}`],
      ["review",review?"关闭对话修改预览":"开启对话修改预览"],["follow",follow?"暂停跟随视角":"恢复跟随视角"]]:[],
    ...writer&&ids.length?[["fit-scope","缩放到选区"]]:[],
    ...writer&&ids.length?[["palette","预览统一配色"],["lock","锁定选区"]]:[],
    ...writer&&ids.length>1?Object.entries(layouts):[]
  ].filter(([key,label])=>`${key} ${label}`.toLowerCase().includes(query.trim().toLowerCase().replace(/^\//,"")));
  function choose(key) {if(key) {close();run(key)}}
  useEffect(()=>{
    document.querySelector(".command-list .current")?.scrollIntoView({block:"nearest"});
  },[active,query]);
  return <Modal close={close} label="全部命令" extra="command-box">
    <label><Icon type="search"/><input placeholder="搜索图层、文字、历史或布局…" aria-label="搜索命令" value={query}
      onChange={event=>{setQuery(event.target.value);setActive(0)}}
      onKeyDown={event=>{
        if(event.nativeEvent.isComposing) return;
        if(event.key==="Enter") choose(commands[active]?.[0]);
        if(["ArrowDown","ArrowUp"].includes(event.key)&&commands.length) {
          event.preventDefault();
          setActive((active+(event.key==="ArrowDown"?1:-1)+commands.length)%commands.length);
        }
      }}/><kbd>Esc</kbd></label>
    <div className="command-list">{commands.map(([key,title],index)=><Tool key={key} title={title} icon={({checkpoint:"history",follow:"target","fit-scope":"fit"})[key]||key}
      className={index===active?"current":""} onMouseMove={()=>setActive(index)} onClick={()=>choose(key)}>{title}{index===active&&<kbd>↵</kbd>}</Tool>)}
      {!commands.length&&<p>没有匹配的命令。选中多个图形后可搜索排列操作。</p>}</div>
    <footer>↑ ↓ 选择　↵ 执行 <span>⌘ / Ctrl + Shift + K</span></footer>
  </Modal>
}

export function SelectionBar({api,items,split,run,commit,styleSelection,selectionAction,marked,attaching}) {
  const [menu,setMenu]=useState("");
  const anchor=useRef();
  const region=useRef();
  useOutside(anchor,()=>setMenu(""));
  useLayoutEffect(()=>{
    const toolbar=anchor.current;
    if(!toolbar) return;
    const surface=toolbar.parentElement;
    function position() {
      const state=api.getAppState();
      const [left,top,right,bottom]=getCommonBounds(items);
      const upper=sceneCoordsToViewportCoords({sceneX:(left+right)/2,sceneY:top},state);
      const lower=sceneCoordsToViewportCoords({sceneX:(left+right)/2,sceneY:bottom},state);
      const bounds=surface.getBoundingClientRect();
      if(region.current) {
        const first=sceneCoordsToViewportCoords({sceneX:left,sceneY:top},state);
        const last=sceneCoordsToViewportCoords({sceneX:right,sceneY:bottom},state);
        const xMin=Math.max(0,first.x-bounds.left-3),yMin=Math.max(0,first.y-bounds.top-3);
        const xMax=Math.min(bounds.width,last.x-bounds.left+3),yMax=Math.min(bounds.height,last.y-bounds.top+3);
        region.current.hidden=xMax<=xMin||yMax<=yMin;
        Object.assign(region.current.style,{left:`${xMin}px`,top:`${yMin}px`,width:`${xMax-xMin}px`,height:`${yMax-yMin}px`});
      }
      const half=toolbar.offsetWidth/2;
      const center=Math.max(half+8,Math.min(bounds.width-half-8,upper.x-bounds.left));
      const ceiling=upper.y-bounds.top-74;
      const floor=lower.y-bounds.top+26;
      const vertical=ceiling>72&&ceiling<bounds.height-116?ceiling:floor>=70&&floor<bounds.height-116?floor:bounds.height-114;
      toolbar.style.left=`${center}px`;
      toolbar.style.top=`${Math.max(8,vertical)}px`;
      toolbar.classList.toggle("above",vertical>bounds.height/2);
      toolbar.style.setProperty("--menu-dx",`${bounds.width<440?bounds.width/2-center:Math.min(Math.max(center,148),bounds.width-148)-center}px`);
    }
    position();
    const observer=new ResizeObserver(position);
    observer.observe(surface);
    const remove=api.onScrollChange(position);
    return ()=>{remove();observer.disconnect()};
  },[api,items,selectionAction]);
  const single=items.length===1?items[0]:null;
  const family=fontName(single?.fontFamily);
  const toggle=value=>setMenu(current=>current===value?"":value);
  const locked=items.every(item=>item.locked);
  const linkOnly=selectionAction==="window";
  const copyOnly=selectionAction==="clipboard";
  const actionLabel=linkOnly?(marked?"取消关联":"关联选区"):copyOnly?"复制选区引用":"加入对话";
  const icon=linkOnly?"quote":copyOnly?"copy":attaching?"pending":"discuss";
  return <>
  {selectionAction==="window"&&<div ref={region} className="selection-region" role="img" aria-label={`画布选区 · ${items.length} 项`}/>}
  <div className="selection-bar studio-pop" ref={anchor} role="toolbar" aria-label="选区操作">
    {family&&<select aria-label="本机字体" title="双击改字" value={family} onChange={event=>commit([{op:"update",id:single.id,fontFamily:event.target.value}],"字体已更新")}>
      {!presets.some(([,value])=>value===family)&&<option>{family}</option>}
      {presets.map(([label,value])=><option key={value} value={value} style={{fontFamily:value}}>{label} · {value}</option>)}
    </select>}
    {split&&<button onClick={()=>run("split")}>拆分 SVG</button>}
    {items.length>1&&<Tool icon="layout" title="排列与连线" onClick={()=>toggle("layout")}><span>{items.length}</span></Tool>}
    {selectionAction&&<>
      <button type="button" className="selection-chat" aria-label={actionLabel} aria-describedby="selection-hint" draggable={!attaching}
        aria-pressed={linkOnly?marked:undefined} aria-busy={attaching||undefined} aria-disabled={attaching||undefined}
        onKeyDown={event=>{if(event.repeat&&["Enter"," "].includes(event.key)) event.preventDefault()}}
        onClick={event=>{
          setMenu("");
          if(attaching||event.detail>=2) return;
          const annotate=linkOnly&&event.shiftKey;
          run("discuss",{target:region.current&&!region.current.hidden?region.current:event.currentTarget,
            annotate,unmark:marked&&!annotate});
        }}
        onDragStart={event=>{
          setMenu("");
          if(!run("discuss",{transfer:event.dataTransfer})) event.preventDefault();
        }}><Icon type={icon} size={20}/>{!copyOnly&&<span>{linkOnly?(marked?"已关联":"关联"):"加入对话"}</span>}</button>
      <span role="tooltip" id="selection-hint">
        <strong>{actionLabel}</strong>{linkOnly?"网页仅关联选区，可拖入输入框":
          copyOnly?"也可拖入输入框":attaching?"正在等待当前草稿确认":`把 ${items.length} 项附到当前草稿，不发送`}
      </span>
    </>}
    <Tool icon="palette" title="选区配色" onClick={()=>toggle("color")}/>
    <Tool icon="properties" title="编辑属性" onClick={()=>run("properties")}/>
    <Tool icon={locked?"unlock":"lock"} title={locked?"解锁选区":"锁定选区"} onClick={()=>run(locked?"unlock":"lock")}/>
    {menu&&<div className={`selection-menu ${menu} studio-pop`}>
      {menu==="layout"?Object.entries(layouts).map(([key,title])=><Tool key={key} icon={key} title={title} onClick={()=>{setMenu("");run(key)}}>{title}</Tool>):
        colors.map(([label,stroke,fill])=><button key={label} aria-label={label} title={label} onClick={()=>{setMenu("");styleSelection(stroke,fill)}}><i style={{background:fill,borderColor:stroke}}/></button>)}
    </div>}
  </div>
  </>
}
