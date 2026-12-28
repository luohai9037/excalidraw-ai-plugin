import DOMPurify from "dompurify";
import {pointsOnPath} from "points-on-path";
import {convert} from "./scene.js";
import {fontId} from "./fonts.js";

const namespace="http://www.w3.org/2000/svg";
const skip=new Set(["desc","title","metadata","style","defs","symbol","pattern","marker","linearGradient","radialGradient","clipPath","mask","filter"]);
const wrappers=new Set(["g","svg","a","switch"]);
const allowed=["rect","circle","ellipse","text","path","line","polyline","polygon","image","use"];
const presentation=new Set(`color fill fill-opacity fill-rule stroke stroke-width stroke-opacity stroke-linecap
  stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset opacity paint-order vector-effect
  font-family font-size font-weight font-style font-stretch font-variant-caps font-kerning line-height
  text-anchor text-rendering text-decoration-line text-decoration-color text-decoration-style text-shadow
  dominant-baseline alignment-baseline baseline-shift letter-spacing word-spacing white-space white-space-collapse
  direction writing-mode display visibility overflow overflow-x overflow-y shape-rendering image-rendering
  marker marker-start marker-mid marker-end clip-path clip-rule mask mask-image mask-mode mask-type
  mask-position-x mask-position-y mask-size mask-repeat mask-origin mask-clip mask-composite filter
  color-interpolation color-interpolation-filters stop-color stop-opacity flood-color flood-opacity lighting-color
  transform transform-origin transform-box translate scale rotate x y width height rx ry cx cy r`.split(/\s+/));
const functions=new Set(`rgb rgba hsl hsla hwb lab lch oklab oklch color color-mix calc min max clamp
  matrix matrix3d rotate rotatex rotatey rotatez rotate3d translate translatex translatey translatez translate3d
  scale scalex scaley scalez scale3d skew skewx skewy perspective inset circle ellipse polygon path
  blur brightness contrast drop-shadow grayscale hue-rotate invert opacity saturate sepia
  linear-gradient radial-gradient conic-gradient repeating-linear-gradient repeating-radial-gradient`.split(/\s+/));
const fragment=/^#[-\w.:\p{L}\p{N}]+$/u;
const localUrl=/url\(\s*(["']?)#([-\w.:\p{L}\p{N}]+)\1\s*\)/iu;
const localUrls=new RegExp(localUrl,"giu");
const unsupported="此 SVG 分片无法安全改字，请编辑原始 SVG";
const svgPrefix="data:image/svg+xml;base64,";

function safeValue(value) {
  const plain=value.replace(localUrls,"");
  if(/[\\@{}<>;:]|\/\*|\/\//.test(plain)) return false;
  for(const match of plain.matchAll(/(?<![-\w])([-\w]+)\s*\(/g)) {
    if(!functions.has(match[1].toLowerCase())) return false;
  }
  return true;
}

function declarations(style) {
  const clean=[];
  for(const key of style) {
    if(!presentation.has(key)) continue;
    const value=style.getPropertyValue(key);
    if(safeValue(value)) clean.push(`${key}:${value}${style.getPropertyPriority(key)?" !important":""}`);
  }
  return clean.join(";");
}

function localCss(text) {
  const sheet=new CSSStyleSheet();
  sheet.replaceSync(text);
  const clean=[];
  for(const rule of sheet.cssRules) {
    if(rule.type!==CSSRule.STYLE_RULE||!/^[\s.#,*+>~\w\p{L}\p{N}-]+$/u.test(rule.selectorText)) continue;
    const body=declarations(rule.style);
    if(body) clean.push(`${rule.selectorText}{${body}}`);
  }
  return clean.join("\n");
}

function sanitizeNode(node) {
  if(node.localName==="style") node.textContent=localCss(node.textContent);
  for(const attr of [...node.attributes]) {
    const name=attr.localName.toLowerCase();
    const value=attr.value.trim();
    if(name==="href") {
      if(fragment.test(value)||node.localName==="image"&&/^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(value)) {
        attr.value=value;
      } else node.removeAttributeNode(attr);
    } else if(name==="style") {
      const clean=declarations(node.style);
      if(clean) attr.value=clean;
      else node.removeAttributeNode(attr);
    } else if(name==="base"||name==="src"||name==="srcset"||name==="cursor"||name.startsWith("on")||
      presentation.has(name)&&!safeValue(value)) node.removeAttributeNode(attr);
  }
  if(["image","use"].includes(node.localName)&&!node.hasAttribute("href")&&!node.hasAttribute("xlink:href")) node.remove();
}

function readRoot(source,editing=false) {
  if(/<!ENTITY/i.test(source)) throw Error("不支持带自定义实体的 SVG");
  const doc=new DOMParser().parseFromString(source,"image/svg+xml");
  const root=doc.documentElement;
  if(root.localName!=="svg"||doc.querySelector("parsererror")) throw Error("SVG 格式无效");
  if(editing&&(doc.doctype||root.namespaceURI!==namespace||root.children.length!==1||
    !["width","height","viewBox"].every(key=>root.hasAttribute(key))||
    root.firstElementChild.localName!=="svg"||root.querySelector("script,foreignObject,iframe,animate,animateMotion,animateTransform,set,feImage")||
    [...root.attributes].some(attr=>!["xmlns","xmlns:xlink","width","height","viewBox"].includes(attr.name)))) throw Error(unsupported);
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
  for(const node of [svg,...nodes]) sanitizeNode(node);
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

function measureSvg(root,measure) {
  const host=document.createElement("div");
  host.style.cssText="position:fixed;left:0;top:0;opacity:0;pointer-events:none;contain:strict;width:1px;height:1px";
  host.inert=true;
  host.attachShadow({mode:"closed"}).append(root);
  document.body.append(host);
  try {return measure(root.getBoundingClientRect())}
  finally {host.remove()}
}

function referenced(root,value) {
  const match=value.match(localUrl);
  return match&&match[0]===value?root.getElementById(match[2]):null;
}

function gradientStops(root,value) {
  let gradient=referenced(root,value);
  const seen=new Set();
  while(gradient&&["linearGradient","radialGradient"].includes(gradient.localName)&&!seen.has(gradient)) {
    seen.add(gradient);
    const stops=[...gradient.children].filter(stop=>stop.localName==="stop");
    if(stops.length) return stops;
    const link=gradient.getAttribute("href")||gradient.getAttribute("xlink:href");
    gradient=link&&root.getElementById(link.slice(1));
  }
  return [];
}

function solidGradient(root,value) {
  let solid=null;
  for(const stop of gradientStops(root,value)) {
    const style=getComputedStyle(stop);
    const color=style.stopColor,opacity=Number(style.stopOpacity);
    if(!color||!Number.isFinite(opacity)||solid&&(solid.color!==color||solid.opacity!==opacity)) return null;
    solid={color,opacity};
  }
  return solid;
}

function paintReader(root) {
  const context=document.createElement("canvas").getContext("2d",{willReadFrequently:true});
  const colors=new Map(),gradients=new Map();
  return (value,alpha=1)=>{
    if(value==="none"||!value||alpha===0) return "transparent";
    if(/url\(/i.test(value)) {
      if(!gradients.has(value)) gradients.set(value,solidGradient(root,value));
      const solid=gradients.get(value);
      if(!solid) return null;
      value=solid.color;
      alpha*=solid.opacity;
    }
    const key=value+":"+alpha;
    if(colors.has(key)) return colors.get(key);
    context.clearRect(0,0,1,1);
    context.fillStyle="transparent";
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

function redundantClip(root,node,value) {
  const clip=referenced(root,value);
  if(clip?.localName!=="clipPath"||clip.children.length!==1||!node.getBBox) return false;
  const rect=clip.firstElementChild;
  if(rect.localName!=="rect") return false;
  for(const part of [clip,rect]) {
    const style=getComputedStyle(part);
    if(part.hasAttribute("transform")||[style.transform,style.translate,style.rotate,style.scale].some(value=>value&&value!=="none")||style.clipPath!=="none"||
      style.filter!=="none"||style.maskImage!=="none"||style.visibility!=="visible"||style.display==="none") return false;
  }
  const geometry=getComputedStyle(rect);
  if(["rx","ry"].some(key=>!["auto","0px","0%","0"].includes(geometry.getPropertyValue(key)||rect.getAttribute(key)||"0"))) return false;
  const normalized=clip.getAttribute("clipPathUnits")==="objectBoundingBox";
  const length=key=>{
    const size=geometry.getPropertyValue(key);
    if(!size) return rect[key].baseVal.value;
    if(size==="0") return 0;
    if(size.endsWith("px")) return parseFloat(size);
    if(!size.endsWith("%")) return NaN;
    if(normalized) return parseFloat(size)/100;
    return size===rect.getAttribute(key)?rect[key].baseVal.value:NaN;
  };
  const left=length("x"),top=length("y"),width=length("width"),height=length("height");
  const box=normalized?{x:0,y:0,width:1,height:1}:node.getBBox();
  if(!(width>0&&height>0&&left<=box.x&&top<=box.y&&left+width>=box.x+box.width&&top+height>=box.y+box.height)) return false;
  for(const part of [node,...node.querySelectorAll("*")]) {
    if(skip.has(part.localName)) continue;
    const style=getComputedStyle(part);
    if(style.filter!=="none"||style.stroke!=="none"&&parseFloat(style.strokeWidth)>0||
      [style.markerStart,style.markerMid,style.markerEnd].some(marker=>marker&&marker!=="none")) return false;
  }
  return true;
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

function nativeText(node,style,base,paint,box,project,angle,scaleY) {
  let text=node.textContent.trim();
  if(!text) return [];
  if(!base.opacity||style.textShadow!=="none"||node.querySelector(":not(tspan),[rotate],[textLength]")||
    node.hasAttribute("rotate")||node.hasAttribute("textLength")) return null;
  const spans=Array.from(node.querySelectorAll("tspan"));
  const single=spans.length===1&&spans[0].textContent.trim()===text?spans[0]:null;
  const typography=single?getComputedStyle(single):style;
  for(const span of spans) {
    const run=getComputedStyle(span);
    if(run.display==="none"||run.visibility!=="visible"||Number(run.opacity)===0) return single?[]:null;
    if(run.filter!=="none"||run.clipPath!=="none"||run.maskImage!=="none"||run.textShadow!=="none"||Number(run.opacity)!==1) return null;
    if(!single&&["fill","fillOpacity","stroke","fontFamily","fontWeight","fontSize","fontStyle","textAnchor"]
      .some(key=>run[key]!==style[key])) return null;
  }
  if(spans.length>1&&spans.slice(1).some(span=>span.hasAttribute("y")||parseFloat(span.getAttribute("dy")))) {
    text=spans.map(span=>span.textContent.trim()).join("\n");
  }
  const color=paint(typography.fill,parseFloat(typography.fillOpacity));
  if(!color||parseFloat(typography.strokeWidth)&&paint(typography.stroke,parseFloat(typography.strokeOpacity))!=="transparent") return null;
  const size=parseFloat(typography.fontSize)*scaleY;
  if(color==="transparent"||!size) return [];
  const fontSize=Math.max(1,size);
  let fontFamily=2;
  try {fontFamily=fontId(typography.fontFamily)}
  catch(error) {console.warn("无法应用原字体",error.message)}
  const svgAnchor=["middle","end"].includes(typography.textAnchor)?typography.textAnchor:"start";
  const textAlign=svgAnchor==="middle"?"center":svgAnchor==="end"?"right":"left";
  const fraction=textAlign==="center"?0.5:textAlign==="right"?1:0;
  const firstLength=key=>{
    const values=single?.[key].baseVal.numberOfItems?single[key].baseVal:node[key].baseVal;
    return values.numberOfItems?values.getItem(0).value:0;
  };
  const anchorX=spans.length&&!single?box.x+box.width*fraction:firstLength("x")+firstLength("dx");
  const anchor=project(anchorX,box.y+box.height/2);
  const [label]=convert([{...base,type:"text",x:0,y:0,fontSize,fontFamily,text,textAlign,
    strokeColor:color,backgroundColor:"transparent"}]);
  const offset=(0.5-fraction)*label.width;
  return [{...label,textAlign,angle,x:anchor.x+Math.cos(angle)*offset-label.width/2,
    y:anchor.y+Math.sin(angle)*offset-label.height/2,
    customData:{svgText:true,svgAnchor,svgWeight:String(typography.fontWeight)}}];
}

function nativeShape(node,style,matrix,base,paint) {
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
  const angle=Math.atan2(b,a);
  if(kind==="text") return nativeText(node,style,base,paint,box,project,angle,scaleY);
  const center=project(box.x+box.width/2,box.y+box.height/2);
  const width=box.width*scaleX,height=box.height*scaleY;
  if(!width||!height) return [];
  const rounded=kind==="rect"&&(node.rx.baseVal.value||node.ry.baseVal.value);
  return convert([{...base,type:kind==="rect"?"rectangle":"ellipse",x:center.x-width/2,y:center.y-height/2,
    angle,width,height,roundness:rounded?{type:3}:null}]);
}

const singleLine=value=>typeof value==="string"&&value.length<=10000&&value.trim()!==""&&
  !/[\u0000-\u001f\u007f\u2028\u2029\ud800-\udfff\ufffe\uffff]/u.test(value);
const containsText=(frame,bounds)=>bounds.left>=frame.left-1&&bounds.top>=frame.top-1&&
  bounds.right<=frame.right+1&&bounds.bottom<=frame.bottom+1;

function filterPadding(root,value,bounds,scale) {
  const blur=value.match(/^blur\(([\d.]+)px\)$/);
  if(blur) return Number(blur[1])*scale*4;
  const filter=referenced(root,value);
  if(filter?.localName!=="filter"||filter.getAttribute("filterUnits")==="userSpaceOnUse"||!filter.children.length||
    [...filter.children].some(child=>!["feGaussianBlur","feDropShadow"].includes(child.localName))) return null;
  const fraction=(name,fallback)=>{
    const length=filter.getAttribute(name)?.trim();
    if(!length) return fallback;
    return length.endsWith("%")?Number(length.slice(0,-1))/100:Number(length);
  };
  const left=fraction("x",-0.1),top=fraction("y",-0.1);
  const right=left+fraction("width",1.2)-1,bottom=top+fraction("height",1.2)-1;
  if(!(left<=0&&top<=0&&right>=0&&bottom>=0)) return null;
  return Math.max(-left*bounds.width,right*bounds.width,-top*bounds.height,bottom*bounds.height);
}

function sourceRun(root,node,paint) {
  let label=node;
  let depth=0;
  while(["svg","g","a"].includes(label.localName)) {
    if(++depth>96) return null;
    const visible=[...label.children].filter(child=>!skip.has(child.localName));
    if(visible.length!==1) return null;
    label=visible[0];
  }
  if(label.localName!=="text"||label.children.length>1) return null;
  const target=label.firstElementChild||label;
  if(target!==label&&(target.localName!=="tspan"||target.children.length||
    [...label.childNodes].some(child=>child!==target&&child.textContent.trim()))) return null;
  if(!singleLine(target.textContent)) return null;
  for(const part of new Set([label,target])) {
    if(part.hasAttribute("rotate")||part.hasAttribute("textLength")||
      ["x","y","dx","dy"].some(key=>part[key].baseVal.numberOfItems>1)) return null;
  }
  const ink=getComputedStyle(target);
  const visiblePaint=(value,opacity)=>{
    const color=paint(value,parseFloat(opacity));
    if(color!==null) return color!=="transparent";
    return gradientStops(root,value).some(stop=>{
      const style=getComputedStyle(stop);
      return paint(style.stopColor,parseFloat(style.stopOpacity))!=="transparent";
    });
  };
  const stroke=parseFloat(ink.strokeWidth);
  if(ink.writingMode!=="horizontal-tb"||ink.direction!=="ltr"||
    !visiblePaint(ink.fill,ink.fillOpacity)&&!(stroke>0&&visiblePaint(ink.stroke,ink.strokeOpacity))) return null;
  const bounds=label.getBoundingClientRect();
  const matrix=label.getScreenCTM();
  if(!matrix||!(bounds.width>0&&bounds.height>0&&matrix.a>0&&matrix.d>0)||matrix.b||matrix.c) return null;
  const viewport=getComputedStyle(root);
  if([viewport.transform,viewport.scale,viewport.translate,viewport.rotate].some(value=>value&&value!=="none")) return null;
  if(viewport.overflow!=="visible") {
    let frame=root.getBoundingClientRect();
    if(root.parentElement) {
      const parent=root.parentElement.getScreenCTM();
      if(!parent) return null;
      frame=new DOMRect(parent.e+root.x.baseVal.value*parent.a,parent.f+root.y.baseVal.value*parent.d,
        root.width.baseVal.value*parent.a,root.height.baseVal.value*parent.d);
    }
    if(!containsText(frame,bounds)) return null;
  }
  const scale=Math.max(matrix.a,matrix.d);
  let margin=Math.max(2,parseFloat(ink.fontSize)*scale/4,stroke*scale*2);
  for(let part=target;part;part=part.parentElement) {
    const style=getComputedStyle(part);
    if(style.display==="none"||style.visibility!=="visible"||!(Number(style.opacity)>0)||
      style.maskImage!=="none"||style.textShadow!=="none"||style.clipPath!=="none"&&!redundantClip(root,part,style.clipPath)||
      part.localName==="svg"&&part!==root) return null;
    if(style.filter!=="none") {
      const padding=filterPadding(root,style.filter,bounds,scale);
      if(padding===null) return null;
      margin+=padding;
    }
    if(part===root) break;
  }
  if(!Number.isFinite(margin)||Math.max(bounds.width,bounds.height)+2*margin>100000) return null;
  return {target,bounds,margin,matrix};
}

function fragmentFile(nested,{left,top,width,height},budget) {
  const outer=document.createElementNS(namespace,"svg");
  outer.setAttribute("width",width);
  outer.setAttribute("height",height);
  outer.setAttribute("viewBox",`${left} ${top} ${width} ${height}`);
  outer.append(nested);
  const xml=new XMLSerializer().serializeToString(outer);
  const bytes=new TextEncoder().encode(xml);
  budget.bytes+=bytes.length;
  if(budget.bytes>14000000) throw Error("矢量分片过大，请先拆分原图");
  let binary="";
  for(let index=0;index<bytes.length;index+=8192) binary+=String.fromCharCode(...bytes.subarray(index,index+8192));
  return {id:crypto.randomUUID(),mimeType:"image/svg+xml",created:Date.now(),dataURL:svgPrefix+btoa(binary)};
}

function vectorPart(root,node,origin,base,files,budget,paint) {
  const source=sourceRun(root,node,paint);
  const bounds=source?.bounds??node.getBoundingClientRect();
  const margin=source?.margin??Math.max(2,base.strokeWidth*2);
  const width=bounds.width+2*margin,height=bounds.height+2*margin;
  const left=bounds.left-origin.left-margin,top=bounds.top-origin.top-margin;
  const nested=root.cloneNode(node===root);
  nested.setAttribute("x",-left);
  nested.setAttribute("y",-top);
  if(node!==root) {
    let part=node.cloneNode(true);
    for(let parent=node.parentElement;parent&&parent!==root;parent=parent.parentElement) {
      const group=parent.cloneNode(false);
      group.append(part);
      part=group;
    }
    for(const def of root.querySelectorAll("defs,style,linearGradient,radialGradient,pattern,clipPath,mask,filter,symbol,marker")) {
      if(!node.contains(def)&&!def.parentElement.closest("defs,pattern,symbol,mask,clipPath,filter,marker")) nested.append(def.cloneNode(true));
    }
    nested.append(part);
  }
  const customData={svgFragment:true};
  if(source) customData.svgSourceText=source.target.textContent;
  const file=fragmentFile(nested,{left:0,top:0,width,height},budget);
  files[file.id]=file;
  return convert([{id:base.id,type:"image",fileId:file.id,x:left,y:top,width,height,status:"saved",scale:[1,1]}])
    .map(item=>({...item,customData}));
}

function fragmentRoot(item,file) {
  if(item?.type!=="image"||item.customData?.svgFragment!==true||!singleLine(item.customData.svgSourceText)||
    typeof item.fileId!=="string"||file?.id!==item.fileId||file.mimeType!=="image/svg+xml"||
    typeof file.dataURL!=="string"||!file.dataURL.startsWith(svgPrefix)||file.dataURL.length>19000000) throw Error(unsupported);
  if(item.crop||item.angle!==0||!Array.isArray(item.scale)||item.scale.length!==2||item.scale.some(value=>value!==1)||
    ![item.x,item.y,item.width,item.height].every(Number.isFinite)||item.width<=0||item.height<=0)
    throw Error("请先解除裁剪、旋转或翻转，再编辑 SVG 分片文字");
  let source;
  try {
    const bytes=Uint8Array.from(atob(file.dataURL.slice(svgPrefix.length)),char=>char.charCodeAt(0));
    source=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
  } catch {throw Error(unsupported)}
  const outer=readRoot(source,true);
  const nested=outer.firstElementChild;
  const view=outer.viewBox.baseVal;
  if(outer.children.length!==1||nested.localName!=="svg"||
    view.width!==outer.width.baseVal.value||view.height!==outer.height.baseVal.value||
    !["x","y","width","height"].every(key=>nested.hasAttribute(key)&&Number.isFinite(Number(nested.getAttribute(key))))||
    ![nested.width.baseVal.value,nested.height.baseVal.value].every(length=>length>0&&length<=100000)) throw Error(unsupported);
  return outer;
}

export function replaceFragmentText(item,file,text) {
  if(!singleLine(text)) throw Error("SVG 分片只支持 1–10000 字的单行文字");
  const outer=fragmentRoot(item,file);
  return measureSvg(outer,origin=>{
    const nested=outer.firstElementChild;
    const view=outer.viewBox.baseVal;
    const matrix=outer.getScreenCTM();
    const style=getComputedStyle(outer);
    if(!matrix||!(matrix.a>0&&matrix.d>0)||matrix.b||matrix.c||style.filter!=="none"||style.clipPath!=="none"||
      style.maskImage!=="none"||style.display==="none"||style.visibility!=="visible"||Number(style.opacity)!==1) throw Error(unsupported);
    const paint=paintReader(nested);
    const before=sourceRun(nested,nested,paint);
    if(!before||before.target.textContent!==item.customData.svgSourceText||!containsText(origin,before.bounds)) throw Error(unsupported);
    nested.style.setProperty("overflow","visible","important");
    before.target.textContent=text;
    const after=sourceRun(nested,nested,paint);
    if(!after||after.target!==before.target||
      ["a","b","c","d","e","f"].some(key=>Math.abs(after.matrix[key]-before.matrix[key])>0.01)) throw Error(unsupported);
    const {bounds,margin}=after;
    const left=(bounds.left-margin-matrix.e)/matrix.a,top=(bounds.top-margin-matrix.f)/matrix.d;
    const width=(bounds.width+2*margin)/matrix.a,height=(bounds.height+2*margin)/matrix.d;
    const scaleX=item.width/view.width,scaleY=item.height/view.height;
    const next={...item,x:item.x+(left-view.x)*scaleX,y:item.y+(top-view.y)*scaleY,
      width:width*scaleX,height:height*scaleY,customData:{...item.customData,svgSourceText:text}};
    if(![left,top,width,height,next.x,next.y,next.width,next.height].every(value=>Number.isFinite(value)&&Math.abs(value)<1e7)||
      !(width>0&&height>0&&width<=100000&&height<=100000)) throw Error("改字后分片尺寸超出范围");
    const updated=fragmentFile(nested,{left,top,width,height},{bytes:0});
    return {item:{...next,fileId:updated.id},file:updated};
  });
}

export function splitSvg(source) {
  const root=readRoot(source);
  return measureSvg(root,origin=>{
    const paint=paintReader(root);
    const elements=[],files={},budget={bytes:0};
    function visit(node,groups,opacity,depth) {
      if(depth>96||elements.length>=3500) throw Error("SVG 层级太深或元素超过 3500 个，请分块导入");
      if(skip.has(node.localName)) return;
      const style=getComputedStyle(node);
      const alpha=opacity*Number(style.opacity);
      if(!alpha||style.display==="none") return;
      const effect=style.filter!=="none"||style.maskImage!=="none"||
        style.clipPath!=="none"&&!redundantClip(root,node,style.clipPath);
      if(wrappers.has(node.localName)&&!effect) {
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
      if(!effect&&base.strokeColor!==null&&base.backgroundColor!==null) {
        try {parts=nativeShape(node,style,matrix,base,paint)}
        catch(error) {console.warn("SVG 元素转为矢量分片",node.localName,error.message)}
      }
      if(!parts) parts=vectorPart(root,node,origin,base,files,budget,paint);
      for(const part of parts) {
        if(![part.x,part.y,part.width,part.height].every(value=>Number.isFinite(value)&&Math.abs(value)<1e7)) throw Error("图形尺寸或坐标无效");
        elements.push({...part,index:null,groupIds:groups});
      }
    }
    visit(root,[],1,0);
    const count=Object.keys(files).length;
    const labels=elements.filter(item=>item.type==="text").length;
    return {elements,files,width:origin.width,height:origin.height,mode:`已拆分 ${elements.length-count} 个元素 · ${labels} 段文字${count?` · ${count} 个矢量分片`:""}`};
  });
}
