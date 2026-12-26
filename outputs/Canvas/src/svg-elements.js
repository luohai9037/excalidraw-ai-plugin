import DOMPurify from "dompurify";
import {pointsOnPath} from "points-on-path";
import {convert} from "./scene.js";
import {fontId} from "./fonts.js";

const namespace="http://www.w3.org/2000/svg";
const skip=new Set(["desc","title","metadata","style","defs","symbol","pattern","marker","linearGradient","radialGradient","clipPath","mask","filter"]);
const wrappers=new Set(["g","svg","a","switch"]);
const allowed=["rect","circle","ellipse","text","path","line","polyline","polygon","image","use"];
const localCss=text=>text.replace(/@import[^;]*;?/gi,"").replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi,
  (match,quote,url)=>url.startsWith("#")?match:"none");

function readRoot(source) {
  if(/<!ENTITY/i.test(source)) throw Error("不支持带自定义实体的 SVG");
  const doc=new DOMParser().parseFromString(source,"image/svg+xml");
  const root=doc.documentElement;
  if(root.localName!=="svg"||doc.querySelector("parsererror")) throw Error("SVG 格式无效");
  for(const block of root.querySelectorAll("foreignObject")) {
    const text=doc.createElementNS(namespace,"text");
    const rows=Array.from(block.querySelectorAll("p,div:not(:has(div,p))"),part=>part.textContent.trim()).filter(Boolean);
    text.textContent=rows.join("\n")||block.textContent.trim();
    const width=parseFloat(block.getAttribute("width"))||0;
    const height=parseFloat(block.getAttribute("height"))||0;
    text.setAttribute("x",(parseFloat(block.getAttribute("x"))||0)+width/2);
    text.setAttribute("y",(parseFloat(block.getAttribute("y"))||0)+height/2);
    text.setAttribute("text-anchor","middle");
    text.setAttribute("dominant-baseline","central");
    if(block.hasAttribute("transform")) text.setAttribute("transform",block.getAttribute("transform"));
    block.replaceWith(text);
  }
  const clean=DOMPurify.sanitize(new XMLSerializer().serializeToString(root),{
    USE_PROFILES:{svg:true,svgFilters:true},ADD_TAGS:["use"],
    FORBID_TAGS:["script","foreignObject","iframe","animate","animateTransform","animateMotion","set","feImage"]
  });
  const template=document.createElement("template");
  template.innerHTML=clean;
  const svg=template.content.querySelector("svg");
  if(!svg) throw Error("无法解析 SVG");
  const nodes=svg.querySelectorAll("*");
  if(nodes.length>12000) throw Error("SVG 结构过大，请按区域分别导入");
  for(const node of [svg,...nodes]) {
    if(node.localName==="style") node.textContent=localCss(node.textContent);
    for(const attr of [...node.attributes]) {
      if(attr.localName==="href"&&!attr.value.startsWith("#")&&
         !(node.localName==="image"&&/^data:image\/(png|jpeg|webp|gif);base64,/i.test(attr.value))) node.removeAttributeNode(attr);
      else if(/url\(|@import/i.test(attr.value)) attr.value=localCss(attr.value);
    }
  }
  const view=svg.viewBox.baseVal;
  const size=(key,fallback)=>{
    const value=svg.getAttribute(key);
    const result=value&&!value.includes("%")?svg[key].baseVal.value:fallback;
    if(!(result>0&&result<=100000)) throw Error("画布尺寸超出范围");
    return result;
  };
  const width=size("width",view.width||400),height=size("height",view.height||400);
  svg.setAttribute("width",width);
  svg.setAttribute("height",height);
  svg.style.cssText+=`;width:${width}px!important;height:${height}px!important;max-width:none!important;max-height:none!important`;
  return svg;
}

function paintReader() {
  const context=document.createElement("canvas").getContext("2d",{willReadFrequently:true});
  const colors=new Map();
  return (value,alpha=1)=>{
    if(value==="none"||!value||alpha===0) return "transparent";
    const key=value+":"+alpha;
    if(colors.has(key)) return colors.get(key);
    context.clearRect(0,0,1,1);
    context.fillStyle=value;
    context.globalAlpha=alpha;
    context.fillRect(0,0,1,1);
    const pixel=context.getImageData(0,0,1,1).data;
    const hex=Array.from(pixel,channel=>channel.toString(16).padStart(2,"0")).join("");
    const color=pixel[3]===0?"transparent":"#"+(pixel[3]===255?hex.slice(0,6):hex);
    colors.set(key,color);
    return color;
  };
}

function coordinates(node) {
  if(node.localName==="line") return [[node.x1.baseVal.value,node.y1.baseVal.value],[node.x2.baseVal.value,node.y2.baseVal.value]];
  if(node.localName==="path") {
    const path=node.getAttribute("d")?.trim();
    if(!path||path.length>16000||!/^m/i.test(path)||/[zZ][\s,]*[.+\d-]/.test(path)||
      (path.match(/[mM]/g)||[]).length>1) return null;
    const numbers=path.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi);
    if(!numbers||numbers.some(value=>Math.abs(Number(value))>1e6)) return null;
    const sets=pointsOnPath(path,0.12,0.15);
    return sets.length===1&&sets[0].length<=1200?sets[0]:null;
  }
  const points=Array.from(node.points,point=>[point.x,point.y]);
  if(node.localName==="polygon"&&points.length) points.push(points[0]);
  return points;
}

function nativeShape(node,style,matrix,base) {
  const kind=node.localName;
  const {a,b,c,d}=matrix;
  const scaleX=Math.hypot(a,b),scaleY=Math.hypot(c,d);
  if(!scaleX||!scaleY) return [];
  const project=(left,top)=>new DOMPoint(left,top).matrixTransform(matrix);
  if(["path","line","polygon","polyline"].includes(kind)) {
    const coords=coordinates(node);
    if(!coords) return null;
    if(coords.length<2) return [];
    const first=project(...coords[0]);
    const points=coords.map(pair=>project(...pair)).map(point=>[point.x-first.x,point.y-first.y]);
    const start=style.markerStart!=="none",end=style.markerEnd!=="none";
    const arrow=start||end;
    if(kind==="line"||arrow) base.backgroundColor="transparent";
    if(!arrow && base.backgroundColor!=="transparent" && (kind==="path"||kind==="polyline")) {
      const last=points.at(-1);
      if(Math.hypot(...last)>0.001) points.push([0,0]);
    }
    if(base.backgroundColor==="transparent"&&base.strokeColor==="transparent") return [];
    const item={...base,type:arrow?"arrow":"line",x:first.x,y:first.y,points,roundness:null,
      startArrowhead:start?"arrow":null,endArrowhead:end?"arrow":null};
    return convert([item]).map(element=>({...element,startArrowhead:item.startArrowhead,endArrowhead:item.endArrowhead}));
  }
  if(!["text","rect","circle","ellipse"].includes(kind)||Math.abs(a*c+b*d)>1e-5*scaleX*scaleY) return null;
  const box=node.getBBox();
  const center=project(box.x+box.width/2,box.y+box.height/2);
  const angle=Math.atan2(b,a);
  if(kind==="text") {
    let text=node.textContent.trim();
    const spans=Array.from(node.querySelectorAll("tspan"));
    if(spans.length>1&&spans.slice(1).some(span=>span.hasAttribute("y")||parseFloat(span.getAttribute("dy")))) {
      text=spans.map(span=>span.textContent.trim()).join("\n");
    }
    if(!text) return [];
    const typography=spans.length===1&&spans[0].textContent.trim()===text?getComputedStyle(spans[0]):style;
    const fontSize=Math.max(1,parseFloat(typography.fontSize)*scaleY);
    let fontFamily=2;
    try {fontFamily=fontId(typography.fontFamily)}
    catch(error) {console.warn("无法应用原字体",error.message)}
    const color=base.backgroundColor==="transparent"?base.strokeColor:base.backgroundColor;
    const [label]=convert([{...base,type:"text",x:0,y:0,fontSize,fontFamily,text,
      strokeColor:color,backgroundColor:"transparent"}]);
    return [{...label,x:center.x-label.width/2,y:center.y-label.height/2,angle,customData:{svgText:true}}];
  }
  const width=box.width*scaleX,height=box.height*scaleY;
  if(!width||!height) return [];
  const rounded=kind==="rect"&&(node.rx.baseVal.value||node.ry.baseVal.value);
  return convert([{...base,type:kind==="rect"?"rectangle":"ellipse",x:center.x-width/2,y:center.y-height/2,
    angle,width,height,roundness:rounded?{type:3}:null}]);
}

function vectorPart(root,node,origin,base,files,budget) {
  const bounds=node.getBoundingClientRect();
  const margin=Math.max(2,base.strokeWidth*2);
  const width=bounds.width+2*margin,height=bounds.height+2*margin;
  const left=bounds.left-origin.left-margin,top=bounds.top-origin.top-margin;
  let part=node.cloneNode(true);
  for(let parent=node.parentElement;parent&&parent!==root;parent=parent.parentElement) {
    const group=parent.cloneNode(false);
    group.append(part);
    part=group;
  }
  const nested=root.cloneNode(false);
  nested.setAttribute("x",-left);
  nested.setAttribute("y",-top);
  for(const def of root.querySelectorAll("defs,style,linearGradient,radialGradient,pattern,clipPath,mask,filter,symbol")) {
    if(!def.parentElement.closest("defs,pattern,symbol,mask,clipPath,filter")) nested.append(def.cloneNode(true));
  }
  nested.append(part);
  const outer=document.createElementNS(namespace,"svg");
  outer.setAttribute("width",width);
  outer.setAttribute("height",height);
  outer.setAttribute("viewBox",`0 0 ${width} ${height}`);
  outer.append(nested);
  const xml=new XMLSerializer().serializeToString(outer);
  const bytes=new TextEncoder().encode(xml);
  budget.bytes+=bytes.length;
  if(budget.bytes>14000000) throw Error("矢量分片过大，请先拆分原图");
  let binary="";
  for(let index=0;index<bytes.length;index+=8192) binary+=String.fromCharCode(...bytes.subarray(index,index+8192));
  const fileId=crypto.randomUUID();
  files[fileId]={id:fileId,mimeType:"image/svg+xml",created:Date.now(),dataURL:`data:image/svg+xml;base64,${btoa(binary)}`};
  return convert([{id:base.id,type:"image",fileId,x:left,y:top,width,height,status:"saved",scale:[1,1]}])
    .map(item=>({...item,customData:{svgFragment:true}}));
}

function protectBackgrounds(elements,origin) {
  for(const [index,item] of elements.entries()) {
    if(item.type!=="rectangle"||item.angle||item.groupIds.length||item.backgroundColor==="transparent"||
       item.strokeColor!=="transparent"||item.width<origin.width*0.85) continue;
    const page=item.height>=origin.height*0.85;
    if(!page&&item.width<item.height*8) continue;
    const labels=elements.slice(index+1).filter(label=>label.type==="text"&&
      label.x>=item.x-1&&label.x+label.width<=item.x+item.width+1&&
      label.y+label.height/2>=item.y&&label.y+label.height/2<=item.y+item.height);
    if(labels.length>=(page?1:2)) item.locked=true;
  }
}

export function splitSvg(source) {
  const root=readRoot(source);
  const host=document.createElement("div");
  host.style.cssText="position:fixed;left:0;top:0;opacity:0;pointer-events:none;contain:strict;width:1px;height:1px";
  host.inert=true;
  host.attachShadow({mode:"closed"}).append(root);
  document.body.append(host);
  try {
    const origin=root.getBoundingClientRect();
    const paint=paintReader();
    const elements=[],files={},budget={bytes:0};
    function visit(node,groups,opacity,depth) {
      if(depth>96||elements.length>=3500) throw Error("SVG 层级太深或元素超过 3500 个，请分块导入");
      if(skip.has(node.localName)) return;
      const style=getComputedStyle(node);
      const alpha=opacity*Number(style.opacity);
      if(!alpha||style.display==="none") return;
      const effect=style.filter!=="none"||style.clipPath!=="none"||style.maskImage!=="none";
      if(wrappers.has(node.localName)&&(!effect||node===root)) {
        const children=[...node.children].filter(child=>!skip.has(child.localName));
        const grouped=node!==root&&children.length>1&&!(node.parentElement===root&&
          Array.from(root.children).filter(child=>!skip.has(child.localName)).length===1);
        const next=grouped?[crypto.randomUUID(),...groups]:groups;
        for(const child of children) visit(child,next,alpha,depth+1);
        return;
      }
      if(style.visibility!=="visible"||!node.getScreenCTM||(!allowed.includes(node.localName)&&!effect)) return;
      const matrix=node.getScreenCTM();
      if(!matrix) return;
      matrix.e-=origin.left;
      matrix.f-=origin.top;
      const scale=Math.sqrt(Math.abs(matrix.a*matrix.d-matrix.b*matrix.c));
      const strokeWidth=parseFloat(style.strokeWidth)*(style.vectorEffect==="non-scaling-stroke"?1:scale);
      const base={id:crypto.randomUUID(),fillStyle:"solid",roughness:0,opacity:Math.round(100*alpha),
        strokeWidth:Math.max(0.1,strokeWidth),strokeStyle:style.strokeDasharray==="none"?"solid":parseFloat(style.strokeDasharray)<=2?"dotted":"dashed",
        strokeColor:strokeWidth?paint(style.stroke,parseFloat(style.strokeOpacity)):"transparent",
        backgroundColor:paint(style.fill,parseFloat(style.fillOpacity))};
      let parts=null;
      if(!effect&&!/url\(/.test(style.fill+style.stroke)) {
        try {parts=nativeShape(node,style,matrix,base)}
        catch(error) {console.warn("SVG 元素转为矢量分片",node.localName,error.message)}
      }
      if(!parts) parts=vectorPart(root,node,origin,base,files,budget);
      for(const part of parts) {
        if(![part.x,part.y,part.width,part.height].every(value=>Number.isFinite(value)&&Math.abs(value)<1e7)) throw Error("图形尺寸或坐标无效");
        elements.push({...part,index:null,groupIds:groups});
      }
    }
    visit(root,[],1,0);
    protectBackgrounds(elements,origin);
    const count=Object.keys(files).length;
    const labels=elements.filter(item=>item.type==="text").length;
    return {elements,files,width:origin.width,height:origin.height,mode:`已拆分 ${elements.length-count} 个元素 · ${labels} 段文字${count?` · ${count} 个矢量分片`:""}`};
  } finally {host.remove()}
}
