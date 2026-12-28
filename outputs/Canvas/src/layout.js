const actions=["left","right","top","bottom","centerX","centerY","distributeX","distributeY","row","column","grid","tidy","connect"];
const bindable=["rectangle","diamond","ellipse","text","image","iframe","embeddable","frame","magicframe"];
const gapX=48,gapY=36;
const outerGroup=item=>item.groupIds?.at(-1);
const boundArrow=item=>item.type==="arrow"&&(item.startBinding||item.endBinding);
const horizontal=(first,second)=>first.left-second.left||first.top-second.top;
const vertical=(first,second)=>first.top-second.top||first.left-second.left;

function bounds(members) {
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
  for(const item of members) {
    const cosine=Math.cos(item.angle??0),sine=Math.sin(item.angle??0);
    if(item.points?.length) {
      const offsetsX=item.points.map(point=>point[0]),offsetsY=item.points.map(point=>point[1]);
      const midX=(Math.min(...offsetsX)+Math.max(...offsetsX))/2;
      const midY=(Math.min(...offsetsY)+Math.max(...offsetsY))/2;
      for(const [offsetX,offsetY] of item.points) {
        const pointX=item.x+midX+(offsetX-midX)*cosine-(offsetY-midY)*sine;
        const pointY=item.y+midY+(offsetX-midX)*sine+(offsetY-midY)*cosine;
        left=Math.min(left,pointX);
        right=Math.max(right,pointX);
        top=Math.min(top,pointY);
        bottom=Math.max(bottom,pointY);
      }
    } else {
      const centerX=item.x+item.width/2,centerY=item.y+item.height/2;
      const extent=item.type==="ellipse"?Math.hypot:item.type==="diamond"?Math.max:(first,second)=>first+second;
      const radiusX=extent(Math.abs(item.width*cosine),Math.abs(item.height*sine))/2;
      const radiusY=extent(Math.abs(item.width*sine),Math.abs(item.height*cosine))/2;
      left=Math.min(left,centerX-radiusX);
      right=Math.max(right,centerX+radiusX);
      top=Math.min(top,centerY-radiusY);
      bottom=Math.max(bottom,centerY+radiusY);
    }
  }
  if(![left,top,right,bottom].every(Number.isFinite)) throw Error("选区中有无效坐标");
  return {members,left,top,right,bottom,width:right-left,height:bottom-top,centerX:(left+right)/2,centerY:(top+bottom)/2};
}

function selection(elements,ids) {
  const items=new Map(elements.filter(item=>!item.isDeleted).map(item=>[item.id,item]));
  const blocked=new Set();
  const groups=new Map();
  for(const item of items.values()) {
    if(item.locked) {
      blocked.add(item.id);
      if(item.containerId) blocked.add(item.containerId);
    }
    const group=outerGroup(item);
    if(group) {
      if(!groups.has(group)) groups.set(group,[]);
      groups.get(group).push(item);
    }
  }
  for(const item of items.values()) {
    if(boundArrow(item)&&blocked.has(item.id)) {
      if(item.startBinding) blocked.add(item.startBinding.elementId);
      if(item.endBinding) blocked.add(item.endBinding.elementId);
    }
  }
  const result=[],seen=new Set();
  for(const id of ids) {
    const selected=items.get(id);
    const item=selected?.containerId?items.get(selected.containerId):selected;
    if(!item||boundArrow(item)||seen.has(item.id)) continue;
    const members=groups.get(outerGroup(item))??[item];
    for(const member of members) seen.add(member.id);
    if(members.some(member=>blocked.has(member.id)||member.boundElements?.some(ref=>blocked.has(ref.id)))) continue;
    result.push(bounds(members.filter(member=>!member.containerId&&!boundArrow(member))));
  }
  return result;
}

function connections(elements,boxes) {
  const nodes=boxes.map(box=>box.members.filter(item=>bindable.includes(item.type))
    .sort((first,second)=>Number(first.type==="text")-Number(second.type==="text")||
      second.width*second.height-first.width*first.height)[0]).filter(Boolean);
  if(nodes.length<2) throw Error("请至少选择两个可连接的节点");
  const used=new Set(elements.map(item=>item.id));
  const linked=new Set(elements.filter(item=>!item.isDeleted&&boundArrow(item))
    .map(item=>`${item.startBinding?.elementId}:${item.endBinding?.elementId}`));
  const ops=[];
  let serial=1;
  for(let index=1;index<nodes.length;index++) {
    const start=nodes[index-1],end=nodes[index];
    if(linked.has(`${start.id}:${end.id}`)) continue;
    if(start.x+start.width/2===end.x+end.width/2&&start.y+start.height/2===end.y+end.height/2)
      throw Error("节点中心重叠，请先排开再连线");
    while(used.has(`link_${serial}`)) serial++;
    ops.push({op:"add",type:"arrow",id:`link_${serial++}`,from:start.id,to:end.id});
  }
  return ops;
}

function distribute(boxes,alongX,move) {
  const start=alongX?"left":"top",end=alongX?"right":"bottom",size=alongX?"width":"height";
  boxes.sort(alongX?horizontal:vertical);
  let cursor=boxes[0][start];
  const span=Math.max(...boxes.map(box=>box[end]))-cursor;
  const free=span-boxes.reduce((sum,box)=>sum+box[size],0);
  const gap=free>0?free/(boxes.length-1):alongX?gapX:gapY;
  for(const box of boxes) {
    move(box,alongX?cursor-box.left:0,alongX?0:cursor-box.top);
    cursor+=box[size]+gap;
  }
}

function bands(boxes,columns) {
  const axis=columns?"centerX":"centerY",size=columns?"width":"height";
  const result=[];
  for(const box of boxes.sort((first,second)=>first[axis]-second[axis])) {
    const band=result.at(-1);
    if(band&&box[axis]-band[0][axis]<=Math.max(8,Math.min(box[size],band[0][size])/2)) band.push(box);
    else result.push([box]);
  }
  for(const band of result) band.sort(columns?vertical:horizontal);
  return result;
}

function pack(tracks,area,columns,compact) {
  const depth=columns?"width":"height",size=columns?"height":"width";
  const gap=columns?gapY:gapX;
  const slots=[];
  if(!compact) for(const track of tracks) track.forEach((box,index)=>{slots[index]=Math.max(slots[index]??0,box[size])});
  const spans=tracks.map(track=>track.reduce((sum,box)=>sum+box[size]+gap,0));
  const full=Math.max(...spans);
  const positions=[];
  let start=columns?area.left:area.top;
  tracks.forEach((track,trackIndex)=>{
    const thickness=Math.max(...track.map(box=>box[depth]));
    const middle=start+thickness/2;
    let cursor=columns?area.top:area.left;
    if(compact) cursor+=(full-spans[trackIndex])/2;
    track.forEach((box,index)=>{
      const slot=slots[index]??box[size];
      const position=cursor+slot/2;
      positions.push([box,(columns?middle:position)-box.centerX,(columns?position:middle)-box.centerY]);
      cursor+=slot+gap;
    });
    start+=thickness+(columns?gapX:gapY);
  });
  return positions;
}

function arrange(boxes,action,area) {
  if(action==="row") return pack([boxes.sort(horizontal)],area,false,false);
  if(action==="column") return pack([boxes.sort(vertical)],area,true,false);
  const rows=bands(boxes,false);
  if(action==="tidy") {
    const columns=bands(boxes,true);
    if(rows.length>1||columns.length>1) {
      const byRow=pack(rows,area,false,true),byColumn=pack(columns,area,true,true);
      const distance=positions=>positions.reduce((sum,[,deltaX,deltaY])=>sum+deltaX**2+deltaY**2,0);
      return distance(byRow)<=distance(byColumn)?byRow:byColumn;
    }
  }
  const ordered=rows.flat(),count=Math.ceil(Math.sqrt(boxes.length));
  const grid=[];
  for(let index=0;index<ordered.length;index+=count) grid.push(ordered.slice(index,index+count));
  return pack(grid,area,false,action==="tidy");
}

export function layoutOps(elements,ids,action) {
  if(!actions.includes(action)) throw Error("未知排版操作");
  if(!Array.isArray(elements)||!Array.isArray(ids)||ids.some(id=>typeof id!=="string")) throw Error("选区无效");
  const boxes=selection(elements,ids);
  if(boxes.length<2) throw Error("请至少选择两个可编辑的节点或分组");
  const ops=action==="connect"?connections(elements,boxes):[];
  const move=(box,deltaX,deltaY)=>{
    if(Math.abs(deltaX)<1e-8&&Math.abs(deltaY)<1e-8) return;
    for(const item of box.members) {
      const nextX=item.x+deltaX,nextY=item.y+deltaY;
      if(Math.abs(nextX)>1e6||Math.abs(nextY)>1e6) throw Error("排版超出坐标范围，请缩小选区");
      ops.push({op:"update",id:item.id,x:nextX,y:nextY});
    }
  };
  if(action==="distributeX"||action==="distributeY") distribute(boxes,action==="distributeX",move);
  else if(action!=="connect") {
    const left=Math.min(...boxes.map(box=>box.left)),right=Math.max(...boxes.map(box=>box.right));
    const top=Math.min(...boxes.map(box=>box.top)),bottom=Math.max(...boxes.map(box=>box.bottom));
    const targets={left,right,top,bottom,centerX:(left+right)/2,centerY:(top+bottom)/2};
    if(Object.hasOwn(targets,action)) {
      const alongX=["left","right","centerX"].includes(action);
      for(const box of boxes) {
        const delta=targets[action]-box[action];
        move(box,alongX?delta:0,alongX?0:delta);
      }
    } else for(const position of arrange(boxes,action,targets)) move(...position);
  }
  if(ops.length>500) throw Error("排版超过 500 项，请缩小选区");
  return ops;
}
