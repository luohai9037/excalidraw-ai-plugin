import {exportToSvg,loadFromBlob,getCommonBounds,CaptureUpdateAction,serializeAsJSON} from "@excalidraw/excalidraw";
import {restore} from "./scene.js";
import {splitSvg} from "./svg-elements.js";
import {restoreFonts,saveFonts} from "./fonts.js";

export async function renderSvg(api) {
  if(!api.getSceneElements().length) throw Error("请先在画布上添加图形");
  const svg=await exportToSvg({
    elements:saveFonts(api.getSceneElements()),files:api.getFiles(),
    appState:{...api.getAppState(),exportBackground:false,exportWithDarkMode:false,exportEmbedScene:true},
    exportPadding:24
  });
  return new XMLSerializer().serializeToString(svg);
}

async function parseSvg(source) {
  if(typeof source!=="string" || !source.trim() || new Blob([source]).size>12000000) throw Error("SVG 为空或超过 12 MB");
  if(source.includes("payload-start")) {
    try {
      const scene=await loadFromBlob(new Blob([source],{type:"image/svg+xml"}),null,null);
      if(scene.elements.length) return {...scene,elements:restoreFonts(scene.elements),mode:"恢复可编辑工程"};
    } catch {}
  }
  return splitSvg(source);
}

export async function importSvg(api,source,assertCurrent,image) {
  if(image) {
    if(image.locked||image.crop||image.angle||image.scale.some(value=>value!==1)||image.boundElements?.length)
      throw Error("请先解除锁定、裁剪、旋转、翻转或连线绑定，再拆分");
    const url=api.getFiles()[image.fileId]?.dataURL;
    if(!/^data:image\/svg\+xml[;,]/i.test(url)) throw Error("需要原始 SVG 图片");
    source=await (await fetch(url)).text();
  }
  const {files={},elements,mode,width,height}=await parseSvg(source);
  assertCurrent();
  const visible=elements.filter(item=>!item.isDeleted);
  if(!visible.length) throw Error("图中没有可导入元素");
  const existing=api.getSceneElements();
  const [left,top,maxX,maxY]=getCommonBounds(visible);
  const [,originY,right]=existing.length?getCommonBounds(existing):[0,0,-60];
  let scale=1,offsetX=right+60-left,offsetY=originY-top;
  if(image) {
    if(!visible.some(item=>item.type!=="image")) throw Error("此 SVG 只含矢量分片，无法拆出可编辑元素");
    const sourceWidth=width||maxX-left,sourceHeight=height||maxY-top;
    scale=Math.min(image.width/sourceWidth,image.height/sourceHeight);
    if(!Number.isFinite(scale)||scale<=0) throw Error("无法确定原图比例");
    offsetX=image.x+(image.width-sourceWidth*scale)/2-(width?0:left*scale);
    offsetY=image.y+(image.height-sourceHeight*scale)/2-(height?0:top*scale);
  }
  const ids=new Map(visible.map(item=>[item.id,crypto.randomUUID()]));
  const groups=new Map();
  const mapBinding=binding=>binding&&ids.has(binding.elementId)?{...binding,elementId:ids.get(binding.elementId)}:null;
  const added=visible.map(item=>({
    ...item,index:null,id:ids.get(item.id),x:item.x*scale+offsetX,y:item.y*scale+offsetY,
    width:item.width*scale,height:item.height*scale,strokeWidth:item.strokeWidth*scale,
    ...(item.type==="text"?{fontSize:item.fontSize*scale}:{}),
    ...(item.points?{points:item.points.map(([horizontal,vertical])=>[horizontal*scale,vertical*scale])}:{}),
    opacity:Math.round(item.opacity*(image?.opacity??100)/100),
    groupIds:item.groupIds.map(group=>{if(!groups.has(group)) groups.set(group,crypto.randomUUID());return groups.get(group)}).concat(image?.groupIds||[]),
    frameId:ids.get(item.frameId)||image?.frameId||null,containerId:ids.get(item.containerId)||null,
    startBinding:mapBinding(item.startBinding),endBinding:mapBinding(item.endBinding),
    boundElements:item.boundElements?.filter(bound=>ids.has(bound.id)).map(bound=>({...bound,id:ids.get(bound.id)}))||[]
  }));
  const combined=restore(image?existing.flatMap(item=>item.id===image.id?added:[item]):[...existing,...added]);
  const data=serializeAsJSON(saveFonts(combined),api.getAppState(),{...api.getFiles(),...files},"local");
  if(new Blob([data]).size>24*1024*1024) throw Error("工程过大，请分成多个画布导入");
  api.addFiles(Object.values(files));
  api.updateScene({elements:combined,appState:{selectedElementIds:{},selectedGroupIds:{},editingGroupId:null},captureUpdate:CaptureUpdateAction.IMMEDIATELY});
  return mode;
}
