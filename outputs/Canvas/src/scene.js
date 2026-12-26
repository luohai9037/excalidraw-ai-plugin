import {convertToExcalidrawElements, restoreElements, newElementWith, hashElementsVersion, CaptureUpdateAction} from "@excalidraw/excalidraw";
import {fontId,fontName} from "./fonts.js";

export const convert = items=>convertToExcalidrawElements(items,{regenerateIds:false});
export const restore = items=>restoreElements(items,null,{repairBindings:true});
export const stamp = (elements,state)=>`${hashElementsVersion(elements)}:${state.viewBackgroundColor}`;
export function describe(api) {
  const elements=api.getSceneElements();
  const state=api.getAppState();
  const selected=Object.keys(state.selectedElementIds).filter(id=>state.selectedElementIds[id]);
  const labels=new Map(elements.filter(item=>item.containerId).map(item=>[item.containerId,item]));
  return {
    revision:stamp(elements,state)+":"+selected.sort().join(","),
    selected,
    elements:elements.filter(item=>!item.containerId).map(item=>({
      id:item.id,type:item.type,x:item.x,y:item.y,width:item.width,height:item.height,
      text:item.originalText??labels.get(item.id)?.originalText,
      fontFamily:fontName(item.fontFamily??labels.get(item.id)?.fontFamily),
      fontSize:item.fontSize??labels.get(item.id)?.fontSize,strokeColor:item.strokeColor,
      backgroundColor:item.backgroundColor,from:item.startBinding?.elementId,to:item.endBinding?.elementId,
      points:item.points,angle:item.angle||undefined,locked:item.locked||undefined,
      groupIds:item.groupIds.length?item.groupIds:undefined,strokeStyle:item.strokeStyle,opacity:item.opacity
    }))
  };
}

const shapes=["rectangle","diamond","ellipse"];
const fields=["x","y","width","height","angle","opacity","strokeColor","backgroundColor","strokeWidth","strokeStyle"];
function check(op) {
  if(!["add","delete","update"].includes(op.op) || typeof op.id!=="string" ||
    !/^[\p{L}\p{N}_-]{1,120}$/u.test(op.id) || op.id in Object.prototype) throw Error("操作或 ID 无效");
  for(const key of ["x","y","angle","fontSize","width","height","opacity","strokeWidth"]) {
    if(op[key]!==undefined && (!Number.isFinite(op[key]) || Math.abs(op[key])>1e6)) throw Error(`${key} 数值无效`);
  }
  if(op.width<=0 || op.height<=0 || op.fontSize<1 || op.fontSize>500 || op.opacity<0 || op.opacity>100 ||
    op.strokeWidth<0 || op.strokeWidth>100) throw Error("尺寸、字体、线宽或透明度超出范围");
  for(const key of ["strokeColor","backgroundColor"]) {
    if(op[key]!==undefined && !CSS.supports("color",op[key])) throw Error(`${key} 颜色无效`);
  }
  if(op.text!==undefined && (typeof op.text!=="string"||op.text.length>10000||!op.text.trim())) throw Error("文字为空或过长");
  if(op.strokeStyle && !["solid","dashed","dotted"].includes(op.strokeStyle)) throw Error("未知线型");
  if(op.points && (!Array.isArray(op.points)||op.points.length<2||op.points.length>2000||
    op.points.some(pair=>!Array.isArray(pair)||pair.length!==2||pair.some(value=>!Number.isFinite(value)||Math.abs(value)>1e6)))) throw Error("连线坐标无效");
}
function connector(start,end) {
  if(!start || !end || start.id===end.id) throw Error("连线需要两个不同的已存在节点");
  const center=item=>[item.x+item.width/2,item.y+item.height/2];
  const edge=(item,target)=>{
    const [left,top]=center(item);
    const [right,bottom]=center(target);
    const dx=right-left,dy=bottom-top;
    if(!dx&&!dy) throw Error("两个节点中心重叠");
    const normX=Math.abs(dx)*2/item.width,normY=Math.abs(dy)*2/item.height;
    const norm=item.type==="ellipse"?Math.hypot(normX,normY):item.type==="diamond"?normX+normY:Math.max(normX,normY);
    const scale=1/norm+7/Math.hypot(dx,dy);
    return [left+dx*scale,top+dy*scale];
  };
  const [left,top]=edge(start,end);
  const [right,bottom]=edge(end,start);
  const binding=item=>({elementId:item.id,focus:0,gap:7,fixedPoint:null});
  return {x:left,y:top,width:Math.abs(right-left),height:Math.abs(bottom-top),
    points:[[0,0],[right-left,bottom-top]],startBinding:binding(start),endBinding:binding(end)};
}

export function applyOps(api,ops) {
  if(!Array.isArray(ops)||!ops.length||ops.length>500) throw Error("每批需要 1–500 项操作");
  const items=new Map(structuredClone(api.getSceneElements()).map(item=>[item.id,item]));
  const moved=new Set();
  const put=item=>items.set(item.id,item);
  for(const op of ops) {
    check(op);
    const current=items.get(op.id);
    const requestedFont=op.fontFamily===undefined?undefined:fontId(op.fontFamily);
    if(requestedFont&&op.op==="add"&&!op.text) throw Error("指定字体时需要文字");
    const changes=Object.fromEntries(fields.filter(key=>op[key]!==undefined).map(key=>[key,op[key]]));
    if(op.round!==undefined) changes.roundness=op.round?{type:3}:null;
    if(op.op==="add") {
      if(current) throw Error(`重复 ID ${op.id}`);
      if(![...shapes,"text","line","arrow"].includes(op.type)) throw Error("不支持的图形");
      const item={id:op.id,type:op.type,x:0,y:0,strokeWidth:2,strokeColor:"#334155",roughness:0,fillStyle:"solid",...changes};
      if(shapes.includes(op.type)) {
        item.width??=180;
        item.height??=72;
        if(op.type==="rectangle" && op.round!==false) item.roundness={type:3};
        if(op.text) item.label={text:op.text,fontFamily:requestedFont||2,fontSize:op.fontSize||18,strokeColor:item.strokeColor};
      } else if(op.type==="text") {
        if(!op.text) throw Error("缺少文本");
        Object.assign(item,{text:op.text,fontFamily:requestedFont||2,fontSize:op.fontSize||18});
      } else if(op.from||op.to) {
        if(op.type!=="arrow") throw Error("请用箭头绑定节点");
        Object.assign(item,connector(items.get(op.from),items.get(op.to)));
      } else {
        item.points=op.points||[[0,0],[op.width||120,op.height||0]];
      }
      const created=convert([item]);
      for(const element of created) {
        if(element.type==="arrow" && item.startBinding) Object.assign(element,connector(items.get(op.from),items.get(op.to)));
        put({...element,index:null});
      }
      if(item.startBinding) for(const id of [op.from,op.to]) {
        const node=items.get(id);
        put(newElementWith(node,{boundElements:[...(node.boundElements||[]),{type:"arrow",id:op.id}]}));
      }
      continue;
    }
    if(!current || current.containerId) throw Error(`找不到节点 ${op.id}`);
    if(current.locked) throw Error(`节点已锁定 ${op.id}`);
    if(op.op==="delete") {
      items.delete(op.id);
      for(const node of items.values()) if(node.containerId===op.id||node.startBinding?.elementId===op.id||node.endBinding?.elementId===op.id) items.delete(node.id);
      continue;
    }
    if(op.from||op.to||op.points||op.type && op.type!==current.type) throw Error("更换类型或连接端点请删除后重新添加");
    if(["x","y","width","height"].some(key=>key in changes)) moved.add(op.id);
    if(current.type==="text") {
      if(op.text||op.fontSize||requestedFont) {
        const text=op.text||current.originalText;
        const fontSize=op.fontSize||current.fontSize;
        const fontFamily=requestedFont||current.fontFamily;
        const [measured]=convert([{type:"text",text,x:0,y:0,fontFamily,fontSize}]);
        Object.assign(changes,{text,originalText:text,fontSize,fontFamily,lineHeight:measured.lineHeight,width:measured.width,height:measured.height});
      }
    } else if(shapes.includes(current.type)) {
      const label=[...items.values()].find(node=>node.containerId===op.id);
      if(requestedFont&&!label&&!op.text) throw Error("此图形没有文字");
      if(label || op.text) {
        const text=op.text||label.originalText;
        const fontSize=op.fontSize||label?.fontSize||18;
        const node={...current,...changes};
        const fontFamily=requestedFont||label?.fontFamily||2;
        const [measured]=convert([{type:"text",x:0,y:0,text,fontFamily,fontSize}]);
        const props={text,originalText:text,fontSize,fontFamily,lineHeight:measured.lineHeight,width:measured.width,height:measured.height,
          x:node.x+(node.width-measured.width)/2,y:node.y+(node.height-measured.height)/2,
          strokeColor:op.strokeColor||label?.strokeColor||node.strokeColor,angle:node.angle,opacity:node.opacity};
        if(label) put(newElementWith(label,props));
        else {
          put({...measured,...props,index:null,containerId:node.id,textAlign:"center",verticalAlign:"middle"});
          changes.boundElements=[...(current.boundElements||[]),{type:"text",id:measured.id}];
        }
      }
    } else if(op.text || op.fontSize || requestedFont) throw Error("此元素不支持文字");
    put(newElementWith(current,changes));
  }
  for(const node of items.values()) {
    const start=node.startBinding?.elementId,end=node.endBinding?.elementId;
    if(start && end && (moved.has(start)||moved.has(end))) {
      put(newElementWith(node,connector(items.get(start),items.get(end))));
    }
    if(node.boundElements?.some(bound=>!items.has(bound.id))) {
      put(newElementWith(node,{boundElements:node.boundElements.filter(bound=>items.has(bound.id))}));
    }
  }
  api.updateScene({elements:restore([...items.values()]),captureUpdate:CaptureUpdateAction.IMMEDIATELY});
}
