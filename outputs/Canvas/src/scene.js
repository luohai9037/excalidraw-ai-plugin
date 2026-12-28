import {convertToExcalidrawElements, restoreElements, newElementWith, hashElementsVersion, CaptureUpdateAction} from "@excalidraw/excalidraw";
import {fontId,fontName} from "./fonts.js";

export const convert = items=>convertToExcalidrawElements(items,{regenerateIds:false});
export const restore = items=>restoreElements(items,null,{repairBindings:true});
export const stamp = (elements,state)=>`${hashElementsVersion(elements)}:${state.viewBackgroundColor}:${state.gridModeEnabled??true}`;

function selectedIds({selectedElementIds={}}) {
  return Object.keys(selectedElementIds).filter(id=>selectedElementIds[id]).sort();
}

export function selectionOf(api) {
  return selectedIds(api.getAppState());
}

function sceneSnapshot(api,attachedIds) {
  const elements=api.getSceneElements();
  const state=api.getAppState();
  const selected=attachedIds??selectedIds(state);
  return {elements,selected,revision:`${stamp(elements,state)}:${selected.join(",")}`};
}

export function revisionOf(api,attachedIds) {
  return sceneSnapshot(api,attachedIds).revision;
}

function describeElement(item,label) {
  const result={
    id:item.id,type:item.type,x:item.x,y:item.y,width:item.width,height:item.height,
    text:item.originalText??item.text??label?.originalText??label?.text,
    fontFamily:fontName(item.fontFamily??label?.fontFamily),
    fontSize:item.fontSize??label?.fontSize,strokeColor:item.strokeColor,
    backgroundColor:item.backgroundColor,from:item.startBinding?.elementId,to:item.endBinding?.elementId,
    points:item.points,angle:item.angle||undefined,locked:item.locked||undefined,
    layerName:item.customData?.layerName,groupIds:item.groupIds?.length?item.groupIds:undefined,
    strokeStyle:item.strokeStyle,opacity:item.opacity
  };
  const metadata=(label??item).customData;
  if(metadata?.svgAnchor) result.svgAnchor=metadata.svgAnchor;
  if(typeof metadata?.svgWeight==="string"&&metadata.svgWeight) result.svgWeight=metadata.svgWeight;
  if(item.type==="image"&&metadata?.svgFragment&&typeof metadata.svgSourceText==="string")
    result.svgSourceText=metadata.svgSourceText;
  return result;
}

export function describe(api,selectedOnly=false,attachedIds) {
  const {elements,selected,revision}=sceneSnapshot(api,attachedIds);
  if(selectedOnly&&!selected.length) return {revision,selected,elements:[]};
  const scope=selectedOnly?new Set(selected):null;
  const nodes=[],labels=new Map();
  for(const item of elements) {
    if(scope&&!scope.has(item.containerId||item.id)) continue;
    if(item.containerId) labels.set(item.containerId,item);
    else nodes.push(item);
  }
  return {revision,selected,elements:nodes.map(item=>describeElement(item,labels.get(item.id)))};
}

const shapes=["rectangle","diamond","ellipse"];
const geometry=["x","y","width","height","angle"];
const fields=[...geometry,"opacity","strokeColor","backgroundColor","strokeWidth","strokeStyle","locked"];
function check(op) {
  if(!op || !["add","delete","update"].includes(op.op) || typeof op.id!=="string" ||
    !/^[\p{L}\p{N}_-]{1,120}$/u.test(op.id) || op.id in Object.prototype) throw Error("操作或 ID 无效");
  if(op.locked!==undefined&&typeof op.locked!=="boolean") throw Error("锁定状态必须是布尔值");
  if(op.layerName!==undefined&&typeof op.layerName!=="string") throw Error("图层名称必须是文字");
  if(op.layerOrder!==undefined&&!["front","back"].includes(op.layerOrder)) throw Error("图层顺序只能是 front 或 back");
  for(const key of ["x","y","angle","fontSize","width","height","opacity","strokeWidth"]) {
    if(op[key]!==undefined && (!Number.isFinite(op[key]) || Math.abs(op[key])>1e6)) throw Error(`${key} 数值无效`);
  }
  if(op.width<=0 || op.height<=0 || op.fontSize<1 || op.fontSize>500 || op.opacity<0 || op.opacity>100 ||
    op.strokeWidth<0 || op.strokeWidth>100) throw Error("尺寸、字体、线宽或透明度超出范围");
  for(const key of ["strokeColor","backgroundColor"]) {
    if(op[key]!==undefined && (typeof op[key]!=="string"||!CSS.supports("color",op[key]))) throw Error(`${key} 颜色无效`);
  }
  if(op.text!==undefined && (typeof op.text!=="string"||op.text.length>10000||!op.text.trim())) throw Error("文字为空或过长");
  if(op.strokeStyle!==undefined && !["solid","dashed","dotted"].includes(op.strokeStyle)) throw Error("未知线型");
  if(op.points!==undefined && (!Array.isArray(op.points)||op.points.length<2||op.points.length>2000||
    op.points.some(pair=>!Array.isArray(pair)||pair.length!==2||pair.some(value=>!Number.isFinite(value)||Math.abs(value)>1e6)))) throw Error("连线坐标无效");
}

function editable(item) {
  if(item?.locked) throw Error(`节点已锁定 ${item.id}，请单独解锁`);
}

function properties(op,current) {
  const changes=Object.fromEntries(fields.filter(key=>op[key]!==undefined).map(key=>[key,op[key]]));
  if(op.round!==undefined) changes.roundness=op.round?{type:3}:null;
  if(op.layerName!==undefined) {
    changes.customData={...current?.customData};
    if(op.layerName.trim()) changes.customData.layerName=op.layerName.trim();
    else delete changes.customData.layerName;
  }
  return changes;
}

const center=item=>[item.x+item.width/2,item.y+item.height/2];
function edge(item,target,gap=7) {
  const [left,top]=center(item);
  const deltaX=target[0]-left,deltaY=target[1]-top;
  if(!deltaX&&!deltaY) throw Error("两个节点中心重叠");
  if(!(item.width>0&&item.height>0)) throw Error("连接节点尺寸无效");
  const cosine=Math.cos(item.angle||0),sine=Math.sin(item.angle||0);
  const normX=Math.abs(deltaX*cosine+deltaY*sine)*2/item.width;
  const normY=Math.abs(deltaY*cosine-deltaX*sine)*2/item.height;
  const norm=item.type==="ellipse"?Math.hypot(normX,normY):item.type==="diamond"?normX+normY:Math.max(normX,normY);
  const scale=1/norm+gap/Math.hypot(deltaX,deltaY);
  return [left+deltaX*scale,top+deltaY*scale];
}

function lineGeometry(points) {
  const [left,top]=points[0];
  const offsetsX=points.map(point=>point[0]),offsetsY=points.map(point=>point[1]);
  return {x:left,y:top,width:Math.max(...offsetsX)-Math.min(...offsetsX),height:Math.max(...offsetsY)-Math.min(...offsetsY),
    points:points.map(([pointX,pointY])=>[pointX-left,pointY-top])};
}

function connector(start,end) {
  const bindable=item=>item&&!item.isDeleted&&!item.containerId&&
    [...shapes,"text","image","iframe","embeddable","frame","magicframe"].includes(item.type);
  if(!bindable(start)||!bindable(end)||start.id===end.id) throw Error("连线需要两个不同的已存在节点");
  editable(start);
  editable(end);
  const binding=item=>({elementId:item.id,focus:0,gap:7,fixedPoint:null});
  return {...lineGeometry([edge(start,center(end)),edge(end,center(start))]),startBinding:binding(start),endBinding:binding(end)};
}

function absolutePoints(arrow) {
  const points=arrow.points.map(([offsetX,offsetY])=>[arrow.x+offsetX,arrow.y+offsetY]);
  if(!arrow.angle) return points;
  const centerX=Math.min(...points.map(point=>point[0]))+arrow.width/2;
  const centerY=Math.min(...points.map(point=>point[1]))+arrow.height/2;
  const cosine=Math.cos(arrow.angle),sine=Math.sin(arrow.angle);
  return points.map(([pointX,pointY])=>[
    centerX+(pointX-centerX)*cosine-(pointY-centerY)*sine,
    centerY+(pointX-centerX)*sine+(pointY-centerY)*cosine
  ]);
}

const moved=(item,before)=>item&&before&&geometry.some(key=>item[key]!==before[key]);
function followArrow(arrow,items,previous) {
  const start=items.get(arrow.startBinding?.elementId),end=items.get(arrow.endBinding?.elementId);
  const oldStart=previous.get(start?.id),oldEnd=previous.get(end?.id);
  if(!moved(start,oldStart)&&!moved(end,oldEnd)) return;
  editable(arrow);
  const translated=(before,after)=>before&&before.width===after.width&&before.height===after.height&&before.angle===after.angle;
  if(translated(oldStart,start)&&translated(oldEnd,end)&&start.x-oldStart.x===end.x-oldEnd.x&&start.y-oldStart.y===end.y-oldEnd.y)
    return {x:arrow.x+(start.x-oldStart.x),y:arrow.y+(start.y-oldStart.y)};
  const points=absolutePoints(arrow);
  const centered=binding=>binding&&!binding.focus&&!binding.fixedPoint;
  if(points.length===2&&!arrow.elbowed&&start&&end&&centered(arrow.startBinding)&&centered(arrow.endBinding)&&
    (center(start)[0]!==center(end)[0]||center(start)[1]!==center(end)[1])) {
    return {angle:0,...lineGeometry([edge(start,center(end),arrow.startBinding.gap),edge(end,center(start),arrow.endBinding.gap)])};
  }
  function follow(node,before,index,neighbor) {
    if(!moved(node,before)) return;
    if(!(before.width>0&&before.height>0)) throw Error("连接节点尺寸无效");
    const [oldX,oldY]=center(before),[nextX,nextY]=center(node);
    const [pointX,pointY]=points[index];
    const cosine=Math.cos(before.angle||0),sine=Math.sin(before.angle||0);
    const localX=((pointX-oldX)*cosine+(pointY-oldY)*sine)*node.width/before.width;
    const localY=((pointY-oldY)*cosine-(pointX-oldX)*sine)*node.height/before.height;
    const nextCosine=Math.cos(node.angle||0),nextSine=Math.sin(node.angle||0);
    const target=[nextX+localX*nextCosine-localY*nextSine,nextY+localX*nextSine+localY*nextCosine];
    if(arrow.elbowed&&points.length>2) {
      const axis=arrow.points[index][0]===arrow.points[neighbor][0]?0:1;
      points[neighbor][axis]=target[axis];
    }
    points[index]=target;
  }
  follow(start,oldStart,0,1);
  follow(end,oldEnd,points.length-1,points.length-2);
  if(arrow.elbowed&&points.length===2&&points[0][0]!==points[1][0]&&points[0][1]!==points[1][1]) {
    const [first,last]=points;
    if(arrow.points[1][0]===0) {
      const middle=(first[1]+last[1])/2;
      points.splice(1,0,[first[0],middle],[last[0],middle]);
    } else {
      const middle=(first[0]+last[0])/2;
      points.splice(1,0,[middle,first[1]],[middle,last[1]]);
    }
  }
  const changes={angle:0,...lineGeometry(points)};
  if(arrow.elbowed&&arrow.fixedSegments?.length) changes.fixedSegments=arrow.fixedSegments.map(segment=>({
    ...segment,start:changes.points[segment.index-1],end:changes.points[segment.index]
  }));
  return changes;
}

function textOptions(op,original) {
  return {text:op.text??original?.originalText??original?.text,
    fontSize:op.fontSize??original?.fontSize??18,
    fontFamily:op.fontFamily===undefined?original?.fontFamily??2:fontId(op.fontFamily)};
}

function textMetrics(measured) {
  const {text,originalText,fontSize,fontFamily,lineHeight,width,height}=measured;
  return {text,originalText,fontSize,fontFamily,lineHeight,width,height};
}

function createElements(op,items) {
  if(![...shapes,"text","line","arrow"].includes(op.type)) throw Error("不支持的图形");
  if(op.fontFamily!==undefined&&!op.text) throw Error("指定字体时需要文字");
  const item={id:op.id,type:op.type,x:0,y:0,strokeWidth:2,strokeColor:"#334155",roughness:0,fillStyle:"solid",...properties(op)};
  let connection;
  if(shapes.includes(op.type)) {
    item.width??=180;
    item.height??=72;
    if(op.type==="rectangle"&&op.round!==false) item.roundness={type:3};
    if(op.text) item.label={...textOptions(op),strokeColor:item.strokeColor,opacity:item.opacity};
  } else if(op.type==="text") {
    if(!op.text) throw Error("缺少文本");
    Object.assign(item,textOptions(op));
  } else if(op.from!==undefined||op.to!==undefined) {
    if(op.type!=="arrow") throw Error("请用箭头绑定节点");
    connection=connector(items.get(op.from),items.get(op.to));
    Object.assign(item,connection);
  } else {
    item.points=op.points??[[0,0],[op.width||120,op.height||0]];
  }
  const created=convert([item]);
  if(connection) Object.assign(created[0],connection);
  return created;
}

function svgAnchorOffset({width,height},anchor,angle) {
  const distance=anchor==="start"?-width/2:anchor==="end"?width/2:0;
  return [width/2+distance*Math.cos(angle),height/2+distance*Math.sin(angle)];
}

function updateText(current,op,changes) {
  const [measured]=convert([{type:"text",x:0,y:0,...textOptions(op,current)}]);
  if(current.autoResize===false) {
    const [wrapped]=restoreElements([{...measured,autoResize:false,width:changes.width??current.width}],null,
      {repairBindings:true,refreshDimensions:true});
    Object.assign(changes,textMetrics(wrapped));
  } else Object.assign(changes,textMetrics(measured));
  const anchor=current.customData?.svgAnchor;
  if(anchor!=="start"&&anchor!=="middle"&&anchor!=="end") return;
  const angle=current.angle||0;
  const [oldX,oldY]=svgAnchorOffset(current,anchor,angle);
  const [nextX,nextY]=svgAnchorOffset(changes,anchor,changes.angle??angle);
  changes.x??=current.x+(oldX-nextX);
  changes.y??=current.y+(oldY-nextY);
}

function updateShape(current,label,op,changes,hasText) {
  if(!label&&!op.text) {
    if(hasText) throw Error("此图形没有文字");
    return;
  }
  const node={...current,...changes};
  const props={};
  if(hasText||node.width!==current.width||node.height!==current.height) {
    const [container,measured]=convert([{type:node.type,x:node.x,y:node.y,width:node.width,height:node.height,angle:node.angle,
      label:{...textOptions(op,label),textAlign:label?.textAlign??"center",verticalAlign:label?.verticalAlign??"middle"}}]);
    Object.assign(changes,{width:container.width,height:container.height});
    Object.assign(props,textMetrics(measured),{x:measured.x,y:measured.y,angle:node.angle});
    if(!label) {
      changes.boundElements=[...(current.boundElements||[]),{type:"text",id:measured.id}];
      return {...measured,...props,index:null,containerId:node.id,groupIds:node.groupIds,frameId:node.frameId,
        strokeColor:node.strokeColor,opacity:node.opacity};
    }
  } else {
    if(node.x!==current.x) props.x=label.x+(node.x-current.x);
    if(node.y!==current.y) props.y=label.y+(node.y-current.y);
    if(node.angle!==current.angle) props.angle=node.angle;
  }
  if(op.strokeColor!==undefined) props.strokeColor=op.strokeColor;
  if(op.opacity!==undefined) props.opacity=op.opacity;
  if(Object.keys(props).length) {
    editable(label);
    return newElementWith(label,props);
  }
}

function removeNode(current,items) {
  const removed=new Set([current.id]);
  for(const item of items.values()) {
    if(item.startBinding?.elementId===current.id||item.endBinding?.elementId===current.id) removed.add(item.id);
  }
  for(const item of items.values()) if(removed.has(item.containerId)) removed.add(item.id);
  for(const id of removed) {
    const item=items.get(id);
    editable(item);
    for(const ref of item.boundElements||[]) editable(items.get(ref.id));
    editable(items.get(item.startBinding?.elementId));
    editable(items.get(item.endBinding?.elementId));
  }
  for(const id of removed) items.delete(id);
  for(const item of items.values()) {
    const changes={};
    if(removed.has(item.frameId)) changes.frameId=null;
    if(item.boundElements?.some(ref=>removed.has(ref.id))) changes.boundElements=item.boundElements.filter(ref=>!removed.has(ref.id));
    if(Object.keys(changes).length) {
      editable(item);
      items.set(item.id,newElementWith(item,changes));
    }
  }
  return removed;
}

function followBindings(items,originals,anchors,labels) {
  for(const arrow of items.values()) {
    if(arrow.type!=="arrow") continue;
    const changes=followArrow(arrow,items,anchors.get(arrow.id)??originals);
    if(!changes&&!moved(arrow,originals.get(arrow.id))) continue;
    const next=changes?newElementWith(arrow,changes):arrow;
    items.set(arrow.id,next);
    const label=items.get(labels.get(arrow.id));
    if(label) {
      editable(label);
      const points=absolutePoints(next);
      const first=points[Math.floor((points.length-1)/2)],second=points[Math.floor(points.length/2)];
      items.set(label.id,newElementWith(label,{x:(first[0]+second[0]-label.width)/2,y:(first[1]+second[1]-label.height)/2}));
    }
  }
}

export function planOps(elements,ops,editFragment) {
  if(!Array.isArray(elements)) throw Error("画布元素无效");
  if(!Array.isArray(ops)||!ops.length||ops.length>500) throw Error("每批需要 1–500 项操作");
  for(const op of ops) check(op);
  const items=new Map(),labels=new Map();
  for(const item of structuredClone(elements)) {
    items.set(item.id,item);
    if(item.containerId) labels.set(item.containerId,item.id);
  }
  const unlockOnly=ops.every(op=>op.op==="update"&&op.locked===false&&Object.keys(op).every(key=>["id","op","locked"].includes(key)));
  if(unlockOnly) {
    for(const op of ops) {
      const item=items.get(op.id);
      if(!item) throw Error(`找不到节点 ${op.id}`);
      items.set(item.id,newElementWith(item,{locked:false}));
      const label=items.get(labels.get(item.id));
      if(item.locked&&label?.locked) items.set(label.id,newElementWith(label,{locked:false}));
    }
    return [...items.values()];
  }
  const originals=new Map(items);
  const anchors=new Map();
  let order=[...items.keys()];
  for(const op of ops) {
    const current=items.get(op.id);
    if(op.op==="add") {
      if(current) throw Error(`重复 ID ${op.id}`);
      for(const element of createElements(op,items)) {
        if(items.has(element.id)) throw Error(`重复 ID ${element.id}`);
        items.set(element.id,{...element,index:null});
        order.push(element.id);
        if(element.containerId) labels.set(element.containerId,element.id);
        if(element.startBinding) {
          const endpoints=new Map([op.from,op.to].map(id=>[id,items.get(id)]));
          anchors.set(element.id,endpoints);
          for(const [id,node] of endpoints) {
            items.set(id,newElementWith(node,{boundElements:[...(node.boundElements||[]),{type:"arrow",id:op.id}]}));
          }
        }
      }
    } else {
      if(!current||current.containerId||current.isDeleted) throw Error(`找不到节点 ${op.id}`);
      editable(current);
      editable(items.get(labels.get(op.id)));
      if(op.op==="delete") {
        const removed=removeNode(current,items);
        order=order.filter(id=>!removed.has(id));
        for(const id of removed) {
          anchors.delete(id);
          labels.delete(id);
        }
        continue;
      }
      if(op.from!==undefined||op.to!==undefined||op.points||op.type&&op.type!==current.type)
        throw Error("更换类型或连接端点请删除后重新添加");
      const changes=properties(op,current);
      const hasText=op.text!==undefined||op.fontSize!==undefined||op.fontFamily!==undefined;
      if(current.type==="text") {
        if(hasText||current.autoResize===false&&op.width!==undefined) updateText(current,op,changes);
      } else if(current.type==="image"&&current.customData?.svgFragment&&hasText&&editFragment) {
        if(!op.text||op.fontFamily!==undefined||op.fontSize!==undefined||geometry.some(key=>op[key]!==undefined)||
          current.boundElements?.length||current.locked||current.crop) throw Error("请单独修改未裁剪、未绑定的 SVG 分片文字");
        const updated=editFragment(current,op.text);
        const {x,y,width,height,fileId,customData}=updated;
        Object.assign(changes,{x,y,width,height,fileId,customData:{...(changes.customData||current.customData),svgSourceText:customData.svgSourceText}});
      } else if(shapes.includes(current.type)) {
        const label=items.get(labels.get(op.id));
        const next=updateShape(current,label,op,changes,hasText);
        if(next) {
          if(!label) {
            if(items.has(next.id)) throw Error(`重复 ID ${next.id}`);
            labels.set(op.id,next.id);
            order.splice(order.indexOf(op.id)+1,0,next.id);
          }
          items.set(next.id,next);
        }
      } else if(hasText) throw Error("此元素不支持文字");
      const next=newElementWith(current,changes);
      if(moved(next,current)) for(const ref of current.boundElements||[]) editable(items.get(ref.id));
      items.set(op.id,next);
    }
    const label=items.get(labels.get(op.id));
    if(op.locked&&label) items.set(label.id,newElementWith(label,{locked:true}));
    if(op.layerOrder) {
      const block=[op.id];
      if(label) block.push(label.id);
      for(const id of block) items.set(id,{...items.get(id),index:null});
      order=order.filter(id=>!block.includes(id));
      if(op.layerOrder==="front") order.push(...block);
      else order.unshift(...block);
    }
  }
  followBindings(items,originals,anchors,labels);
  const ordered=order.map(id=>items.get(id));
  const restored=new Map();
  for(const item of restore(ordered)) restored.set(item.id,item);
  return ordered.map(item=>{
    const normalized=restored.get(item.id);
    if(originals.get(item.id)===item&&(item.locked||item.index===normalized?.index)) return item;
    return normalized??item;
  });
}

export function applyOps(api,ops) {
  const elements=planOps(api.getSceneElements(),ops);
  api.updateScene({elements,captureUpdate:CaptureUpdateAction.IMMEDIATELY});
}
