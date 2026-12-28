const shapes=new Set(["rectangle","ellipse","diamond"]);
const limit=20;
const visible=item=>item&&!item.isDeleted&&item.opacity!==0;
const grouped=(first,second)=>first.groupIds?.some(group=>second.groupIds?.includes(group));
const background=item=>item.customData?.isBackground||item.customData?.role==="background"||
  /^(background|bg|背景|底图|底色)(层|$|[\s_-])/i.test(item.customData?.layerName??"");
const plain=item=>visible(item)&&!item.containerId&&!item.frameId&&!item.angle&&!background(item);
const node=item=>plain(item)&&item.width>0&&item.height>0&&(item.type==="text"?
  item.strokeColor!=="transparent"&&item.text?.trim()!=="":shapes.has(item.type)&&
  (item.strokeColor!=="transparent"&&item.strokeWidth!==0||item.boundElements?.length));
const boundArrow=item=>plain(item)&&item.type==="arrow"&&item.startBinding&&item.endBinding&&
  item.strokeColor!=="transparent"&&item.strokeWidth!==0&&item.points?.length>=2&&
  (item.points.length===2||!item.roundness||item.elbowed);
const intersects=(first,second)=>first.left<second.right&&first.right>second.left&&first.top<second.bottom&&first.bottom>second.top;
const expand=(box,gap)=>({left:box.left-gap,top:box.top-gap,right:box.right+gap,bottom:box.bottom+gap});

function changed(item,old) {
  if(node(item)) return !node(old)||item.type!==old.type||item.x!==old.x||item.y!==old.y||
    item.width!==old.width||item.height!==old.height;
  if(!boundArrow(item)) return false;
  return !boundArrow(old)||item.x!==old.x||item.y!==old.y||item.startBinding.elementId!==old.startBinding.elementId||
    item.endBinding.elementId!==old.endBinding.elementId||item.points.length!==old.points.length||
    item.points.some(([left,top],index)=>left!==old.points[index][0]||top!==old.points[index][1]);
}

function bounds(item) {
  let left=item.x,top=item.y,right=left+item.width,bottom=top+item.height;
  if(item.points?.length) {
    left=top=Infinity;
    right=bottom=-Infinity;
    for(const [offsetX,offsetY] of item.points) {
      left=Math.min(left,item.x+offsetX);
      top=Math.min(top,item.y+offsetY);
      right=Math.max(right,item.x+offsetX);
      bottom=Math.max(bottom,item.y+offsetY);
    }
  }
  if(item.angle) {
    const centerX=(left+right)/2,centerY=(top+bottom)/2,radius=Math.hypot(right-left,bottom-top)/2;
    return {left:centerX-radius,top:centerY-radius,right:centerX+radius,bottom:centerY+radius};
  }
  return {left,top,right,bottom};
}

function cells(box,maximum) {
  const left=Math.floor(box.left/256),right=Math.floor(box.right/256);
  const top=Math.floor(box.top/256),bottom=Math.floor(box.bottom/256);
  if(![left,right,top,bottom].every(Number.isSafeInteger)||(right-left+1)*(bottom-top+1)>maximum) return;
  const keys=[];
  for(let column=left;column<=right;column++) {
    for(let row=top;row<=bottom;row++) keys.push(`${column}:${row}`);
  }
  return keys;
}

function spatialIndex(items) {
  const grid=new Map(),large=[],all=[];
  let reserve=items.size*4;
  function insert(item) {
    if(!visible(item)||background(item)) return;
    const box=expand(bounds(item),(item.strokeWidth??1)/2);
    const entry={item,box},keys=cells(box,64);
    all.push(entry);
    if(!keys) large.push(entry);
    else for(const key of keys) {
      if(!grid.has(key)) grid.set(key,[]);
      grid.get(key).push(entry);
    }
  }
  for(const item of items.values()) insert(item);
  function search(box,visit) {
    const keys=cells(box,4096),seen=new Set();
    const buckets=keys?[...keys.map(key=>grid.get(key)),large]:[all];
    let remaining=4096;
    for(const bucket of buckets) {
      if(!bucket) continue;
      for(const {item,box:area} of bucket) {
        if(--remaining<0&&--reserve<0) return true;
        if(seen.has(item)||items.get(item.id)!==item||!intersects(box,area)) continue;
        seen.add(item);
        if(visit(item)) return true;
      }
    }
    return false;
  }
  return {insert,search};
}

function inside(item,pointX,pointY) {
  const halfX=item.width/2,halfY=item.height/2;
  const offsetX=Math.abs(pointX-item.x-halfX)+1,offsetY=Math.abs(pointY-item.y-halfY)+1;
  if(offsetX>=halfX||offsetY>=halfY) return false;
  if(item.type==="ellipse") return Math.hypot(offsetX/halfX,offsetY/halfY)<1;
  if(item.type==="diamond") return offsetX/halfX+offsetY/halfY<1;
  if(item.roundness) {
    const radius=Math.min(halfX,halfY);
    return Math.hypot(Math.max(0,offsetX-halfX+radius),Math.max(0,offsetY-halfY+radius))<radius;
  }
  return true;
}

function contains(outer,inner) {
  return outer.width*outer.height>=inner.width*inner.height*1.5&&outer.x<=inner.x&&outer.y<=inner.y&&
    outer.x+outer.width>=inner.x+inner.width&&outer.y+outer.height>=inner.y+inner.height;
}

function cuts(item,startX,startY,endX,endY) {
  let enter=0,exit=1;
  for(const [start,delta,low,high] of [[startX,endX-startX,item.x,item.x+item.width],[startY,endY-startY,item.y,item.y+item.height]]) {
    if(!delta) {
      if(start<=low||start>=high) return false;
      continue;
    }
    const first=(low-start)/delta,last=(high-start)/delta;
    enter=Math.max(enter,Math.min(first,last));
    exit=Math.min(exit,Math.max(first,last));
    if(enter>=exit) return false;
  }
  const middle=(enter+exit)/2;
  return inside(item,startX+(endX-startX)*middle,startY+(endY-startY)*middle);
}

function crossing(arrow,item,items) {
  if(!boundArrow(arrow)||!node(item)) return false;
  const start=items.get(arrow.startBinding?.elementId),end=items.get(arrow.endBinding?.elementId);
  if(!start||!end||start===end||[start,end].some(target=>!plain(target)||target===item||grouped(item,target)||contains(item,target))) return false;
  let [left,top]=arrow.points[0];
  for(let index=1;index<arrow.points.length;index++) {
    const [nextX,nextY]=arrow.points[index];
    if((left!==nextX||top!==nextY)&&cuts(item,arrow.x+left,arrow.y+top,arrow.x+nextX,arrow.y+nextY)) return true;
    left=nextX;
    top=nextY;
  }
  return false;
}

function conflict(first,second,items) {
  if(!first||!second||first===second||grouped(first,second)) return;
  if(first.type==="arrow"||second.type==="arrow") {
    const [arrow,item]=first.type==="arrow"?[first,second]:[second,first];
    if(crossing(arrow,item,items)) return "arrow-through-node";
    return;
  }
  if(!node(first)||!node(second)) return;
  const text=first.type==="text";
  if(text!==(second.type==="text")||!text&&(contains(first,second)||contains(second,first))) return;
  const centerX=(Math.max(first.x,second.x)+Math.min(first.x+first.width,second.x+second.width))/2;
  const centerY=(Math.max(first.y,second.y)+Math.min(first.y+first.height,second.y+second.height))/2;
  if(inside(first,centerX,centerY)&&inside(second,centerX,centerY)) return text?"text-overlap":"node-overlap";
}

function relocate(item,obstacle,blocked) {
  const box=bounds(obstacle);
  const right=box.right+16,left=box.left-item.width-16;
  const bottom=box.bottom+16,top=box.top-item.height-16;
  const choices=[[item.x,bottom],[right,item.y],[item.x,top],[left,item.y],[right,bottom],[right,top],[left,bottom],[left,top]];
  const distance=([nextX,nextY])=>Math.hypot(nextX-item.x,nextY-item.y);
  for(const [nextX,nextY] of choices.sort((first,second)=>distance(first)-distance(second))) {
    if(Math.max(Math.abs(nextX),Math.abs(nextY))>1e6||distance([nextX,nextY])>512) continue;
    const next={...item,x:nextX,y:nextY};
    if(!blocked(expand(bounds(next),8+(item.strokeWidth??1)/2))) return next;
  }
}

function reroute(arrow,obstacle,items,blocked) {
  if(arrow.points.length!==2||arrow.elbowed||arrow.fixedSegments?.length||arrow.points[0].some(value=>value!==0)) return;
  const [deltaX,deltaY]=arrow.points[1];
  if(deltaX&&deltaY||Math.abs(deltaX||deltaY)<72) return;
  const horizontal=deltaY===0,span=deltaX||deltaY,direction=Math.sign(span);
  const along=horizontal?arrow.x:arrow.y,across=horizontal?arrow.y:arrow.x;
  function aligned(binding,position,sign) {
    const target=items.get(binding.elementId);
    if(!node(target)||binding.fixedPoint||binding.focus||!Number.isFinite(binding.gap)) return false;
    const edge=horizontal?target.x+(sign>0?target.width:0):target.y+(sign>0?target.height:0);
    const middle=horizontal?target.y+target.height/2:target.x+target.width/2;
    return Math.abs(edge+sign*binding.gap-position)<1e-6&&Math.abs(middle-across)<1e-6;
  }
  if(!aligned(arrow.startBinding,along,direction)||!aligned(arrow.endBinding,along+span,-direction)) return;
  const low=horizontal?obstacle.y:obstacle.x,high=low+(horizontal?obstacle.height:obstacle.width);
  const offsets=[low-across-20,high-across+20].sort((first,second)=>Math.abs(first)-Math.abs(second));
  const step=24*direction;
  for(const offset of offsets) {
    if(Math.abs(offset)>Math.min(360,Math.abs(span))||Math.abs(across+offset)>1e6) continue;
    const points=[[0,0],[step,0],[step,offset],[span-step,offset],[span-step,0],[span,0]]
      .map(([advance,side])=>horizontal?[advance,side]:[side,advance]);
    const clear=points.every(([pointX,pointY],index)=>{
      if(!index) return true;
      const [previousX,previousY]=points[index-1];
      const segment={left:arrow.x+Math.min(previousX,pointX),top:arrow.y+Math.min(previousY,pointY),
        right:arrow.x+Math.max(previousX,pointX),bottom:arrow.y+Math.max(previousY,pointY)};
      return !blocked(expand(segment,3+(arrow.strokeWidth??1)/2));
    });
    if(clear) return {...arrow,points,roundness:null,width:Math.abs(horizontal?span:offset),height:Math.abs(horizontal?offset:span)};
  }
}

function repair(items,added,ops,index) {
  const protectedIds=new Set(),repairs=[];
  for(const op of ops) {
    if(op.x!==undefined||op.y!==undefined||op.points!==undefined||op.locked||op.round&&items.get(op.id)?.type==="arrow")
      protectedIds.add(op.id);
  }
  for(const item of items.values()) {
    if(item.containerId) protectedIds.add(item.containerId);
    if(item.startBinding) protectedIds.add(item.startBinding.elementId);
    if(item.endBinding) protectedIds.add(item.endBinding.elementId);
  }
  const candidates=[...added].reverse().map(id=>items.get(id)).filter(item=>plain(item)&&!protectedIds.has(item.id)&&
    !item.locked&&!item.groupIds?.length&&!item.boundElements?.length&&(node(item)||item.type==="arrow"));
  candidates.sort((first,second)=>Number(first.type==="arrow")-Number(second.type==="arrow"));
  for(const item of candidates) {
    let obstacle;
    index.search(bounds(item),other=>{
      if(!conflict(item,other,items)) return false;
      obstacle=other;
      return true;
    });
    if(!obstacle) continue;
    const blocked=box=>index.search(box,other=>other!==item);
    const arrow=item.type==="arrow";
    const next=arrow?reroute(item,obstacle,items,blocked):relocate(item,obstacle,blocked);
    if(!next) continue;
    items.set(item.id,next);
    index.insert(next);
    repairs.push({kind:arrow?"reroute-arrow":"move-node",id:item.id,other:obstacle.id});
    if(repairs.length===limit) break;
  }
  return repairs;
}

export function reviewLayout(before,after,ops) {
  const previous=new Map(before.map(item=>[item.id,item]));
  const targets=new Set(ops.map(op=>op.id));
  const candidates=after.filter(item=>(targets.has(item.id)||targets.has(item.startBinding?.elementId)||
    targets.has(item.endBinding?.elementId))&&changed(item,previous.get(item.id)));
  if(!candidates.length) return {elements:after,issues:[],repairs:[]};
  const items=new Map(after.map(item=>[item.id,item]));
  const added=new Set(ops.filter(op=>op.op==="add"&&!previous.has(op.id)&&items.has(op.id)).map(op=>op.id));
  const index=spatialIndex(items);
  const repairs=added.size?repair(items,added,ops,index):[];
  const issues=[],checked=new Set();
  for(const {id} of candidates) {
    const item=items.get(id);
    checked.add(item.id);
    index.search(bounds(item),other=>{
      if(checked.has(other.id)) return false;
      const kind=conflict(item,other,items);
      if(!kind||kind==="node-overlap"&&!added.has(item.id)&&!added.has(other.id)) return false;
      if(kind===conflict(previous.get(item.id),previous.get(other.id),previous)) return false;
      const reverse=other.type==="arrow"||item.type!=="arrow"&&added.has(other.id);
      issues.push({kind,id:reverse?other.id:item.id,other:reverse?item.id:other.id});
      return issues.length===limit;
    });
    if(issues.length===limit) break;
  }
  return {elements:repairs.length?after.map(item=>items.get(item.id)):after,issues,repairs};
}
