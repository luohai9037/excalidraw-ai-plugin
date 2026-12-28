import {isDeepStrictEqual as same} from "node:util";

const defaults={
  x:0,y:0,width:0,height:0,angle:0,seed:1,locked:false,opacity:100,roughness:1,
  strokeColor:"#1e1e1e",backgroundColor:"transparent",strokeWidth:2,strokeStyle:"solid",fillStyle:"solid",
  roundness:null,link:null,frameId:null,containerId:null,groupIds:[],customData:{},startBinding:null,endBinding:null
};

function content(item) {
  if(!item) return;
  const {updated,version,versionNonce,index,isDeleted,lastCommittedPoint,boundElementIds,...value}=item;
  for(const [key,fallback] of Object.entries(defaults)) value[key]??=fallback;
  const refs=boundElementIds?.map(id=>({id,type:"arrow"}))??value.boundElements??[];
  value.boundElements=refs.slice().sort((left,right)=>left.id<right.id?-1:left.id>right.id?1:0);
  if(value.type==="text") {
    delete value.rawText;
    value.originalText||=value.text;
    value.autoResize??=true;
    value.textAlign||="left";
    value.verticalAlign||="top";
    if(value.height&&value.fontSize) value.lineHeight||=value.height/value.text.split("\n").length/value.fontSize;
    if(value.fontFamily>=2000&&value.customData.localFont) value.fontFamily=value.customData.localFont;
  } else if(value.type==="image") {
    value.crop??=null;
    value.scale??=[1,1];
    value.status||="pending";
  } else if(value.type==="arrow"||value.type==="line") {
    value.elbowed??=false;
    value.startArrowhead??=null;
    if(value.endArrowhead===undefined) value.endArrowhead=value.type==="arrow"?"arrow":null;
    for(const key of ["startBinding","endBinding"]) {
      const link=value[key];
      if(link) value[key]={...link,focus:link.focus??0,fixedPoint:link.fixedPoint??null};
    }
  } else if(value.type==="frame"||value.type==="magicframe") value.name??=null;
  return value;
}

function fileContent(file) {
  if(!file) return;
  const {created,lastRetrieved,version,...value}=file;
  return value;
}

function choose(base,local,remote,label,normalize=value=>value) {
  const before=normalize(base),submitted=normalize(local);
  if(same(submitted,before)) return remote;
  const latest=normalize(remote);
  if(same(latest,before)) return local;
  if(same(submitted,latest)) return remote;
  throw Error(`${label} 修改冲突`);
}

function mergeEntries([base,local,remote],label,normalize) {
  const merged=new Map();
  for(const id of new Set([...local.keys(),...remote.keys()])) {
    if(!base.has(id)&&(local.get(id)===null&&remote.get(id)||remote.get(id)===null&&local.get(id)))
      throw Error(`${label} ${id} 新增与删除冲突`);
    const value=choose(base.get(id),local.get(id),remote.get(id),`${label} ${id}`,normalize);
    if(value) merged.set(id,value);
  }
  return merged;
}

function elementsOf(scene) {
  if(!Array.isArray(scene?.elements)) throw Error("画布元素无效");
  const items=new Map();
  for(const item of scene.elements) {
    if(typeof item?.id!=="string"||!item.id||items.has(item.id)) throw Error("画布元素 ID 缺失或重复");
    items.set(item.id,item.isDeleted?null:item);
  }
  return items;
}

const positions=order=>new Map(order.map((id,index)=>[id,index]));

function rejectReversedPairs(order,first,second) {
  const highest=new Int32Array(order.length+1);
  for(const id of order) {
    const rank=order.length-first.get(id),other=second.get(id);
    for(let slot=rank-1;slot>0;slot-=slot&-slot) {
      if(highest[slot]>other) throw Error("图层顺序冲突");
    }
    for(let slot=rank;slot<highest.length;slot+=slot&-slot) highest[slot]=Math.max(highest[slot],other);
  }
}

function mergeOrder(base,local,remote) {
  if(same(local,base)||same(local,remote)) return remote;
  if(same(remote,base)) return local;
  const reversedBase=positions(base.slice().reverse()),left=positions(local),right=positions(remote);
  const order=base.slice().sort((first,second)=>{
    const submitted=left.get(first)-left.get(second),latest=right.get(first)-right.get(second);
    return Math.sign(submitted)===Math.sign(latest)?submitted:reversedBase.get(first)-reversedBase.get(second);
  });
  rejectReversedPairs(order,left,right);
  rejectReversedPairs(order,left,reversedBase);
  rejectReversedPairs(order,right,reversedBase);
  return order;
}

function orderedIds([base,local,remote],items) {
  const retained=side=>[...side.keys()].filter(id=>base.get(id)&&items.has(id));
  const order=mergeOrder(retained(base),retained(local),retained(remote));
  if(order.length===items.size) return order;
  const rank=positions(order);
  function insertions(side) {
    const result=[];
    let count=0,furthest=0;
    for(const id of side.keys()) {
      if(!items.has(id)) continue;
      if(rank.has(id)) {
        furthest=Math.max(furthest,rank.get(id)+1);
        result.push(order[count++]);
      } else {
        if(furthest!==count) throw Error(`新增元素 ${id} 的图层位置冲突`);
        result.push(id);
      }
    }
    return result;
  }
  const submitted=insertions(local),result=[];
  let cursor=0;
  for(const id of insertions(remote)) {
    if(local.has(id)) {
      while(cursor<submitted.length&&!remote.has(submitted[cursor])) result.push(submitted[cursor++]);
      if(submitted[cursor++]!==id) throw Error(`图层顺序冲突 ${id}`);
    }
    result.push(id);
  }
  return result.concat(submitted.slice(cursor));
}

const isFrame=item=>item?.type==="frame"||item?.type==="magicframe";
function validate(items,files) {
  const bindings=new Map(),groups=new Map();
  for(const item of items.values()) {
    if(item.type==="image"||item.fileId!=null) {
      const file=files.get(item.fileId);
      if(!file||file.id!=null&&file.id!==item.fileId) throw Error(`图片文件冲突 ${item.id}`);
    }
    if(item.frameId!=null&&(isFrame(item)||!isFrame(items.get(item.frameId)))) throw Error(`画框冲突 ${item.id}`);
    const parents=item.groupIds??[];
    for(const [index,group] of parents.entries()) {
      const parent=parents[index+1];
      if(groups.has(group)&&groups.get(group)!==parent) throw Error(`分组层级冲突 ${group}`);
      groups.set(group,parent);
    }
    const refs=item.boundElementIds?.map(id=>({id,type:"arrow"}))??item.boundElements;
    if(!refs?.length) continue;
    const ids=new Set();
    let hasLabel=false;
    for(const ref of refs) {
      const child=items.get(ref.id);
      if(!child||child===item||child.type!==ref.type||ids.has(ref.id)) throw Error(`绑定冲突 ${item.id}`);
      if(ref.type==="text") {
        if(hasLabel||child.containerId!==item.id) throw Error(`文字绑定冲突 ${item.id}`);
        hasLabel=true;
      } else if(ref.type!=="arrow"||child.startBinding?.elementId!==item.id&&child.endBinding?.elementId!==item.id)
        throw Error(`箭头绑定冲突 ${item.id}`);
      ids.add(ref.id);
    }
    bindings.set(item.id,ids);
  }
  for(const item of items.values()) {
    if(item.containerId!=null&&(item.type!=="text"||!bindings.get(item.containerId)?.has(item.id)))
      throw Error(`文字容器冲突 ${item.id}`);
    for(const link of [item.startBinding,item.endBinding]) {
      if(link&&(item.type!=="arrow"||!bindings.get(link.elementId)?.has(item.id))) throw Error(`箭头端点冲突 ${item.id}`);
    }
  }
}

export function mergeScenes(base,local,remote) {
  const scenes=[base,local,remote],branches=scenes.map(elementsOf);
  const items=mergeEntries(branches,"元素",content);
  const files=mergeEntries(scenes.map(scene=>new Map(Object.entries(scene.files??{}))),"文件",fileContent);
  validate(items,files);
  const appState={...remote.appState};
  for(const [key,fallback] of Object.entries({gridModeEnabled:true,viewBackgroundColor:"#ffffff"})) {
    const values=scenes.map(scene=>scene.appState?.[key]??fallback);
    appState[key]=choose(...values,key);
  }
  const elements=orderedIds(branches,items).map(id=>items.get(id));
  const scene=structuredClone({...remote,elements,files:Object.fromEntries(files),appState});
  let previous;
  for(const item of scene.elements) {
    if(!item.index) continue;
    if(previous>=item.index) item.index=null;
    else previous=item.index;
  }
  return scene;
}
