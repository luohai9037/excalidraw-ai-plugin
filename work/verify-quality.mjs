import assert from "node:assert/strict";
import {reviewLayout} from "../outputs/Canvas/src/quality.js";

const box=(id,left=0,top=0,fields={})=>({id,type:"rectangle",x:left,y:top,width:100,height:60,...fields});
const text=(id,left=0,top=0,fields={})=>box(id,left,top,{type:"text",height:24,text:id,...fields});
const add=(item,fields={})=>({op:"add",type:item.type,id:item.id,...fields});
const update=(item,fields)=>({op:"update",id:item.id,...fields});
const report=(kind,id,other)=>({kind,id,other});
const binding=elementId=>({elementId,focus:0,gap:7,fixedPoint:null});

function freeze(value) {
  if(value&&typeof value==="object"&&!Object.isFrozen(value)) {
    Object.freeze(value);
    for(const child of Object.values(value)) freeze(child);
  }
  return value;
}

function review(before,after,ops,issues=[],repairs=[]) {
  const input=freeze([before,after,ops]);
  const result=reviewLayout(...input);
  assert.deepEqual(result.issues,issues);
  assert.deepEqual(result.repairs,repairs);
  assert.deepEqual(reviewLayout(...input),result);
  assert.deepEqual(result.elements.map(item=>item.id),after.map(item=>item.id));
  result.elements.forEach((item,index)=>{
    if(!repairs.some(change=>change.id===item.id)) assert.equal(item,after[index]);
  });
  return result.elements;
}

const title=text("title",-100,-40,{locked:true}),subtitle=text("subtitle",30,-40);
const overlap={...subtitle,x:-40};
const textIssue=report("text-overlap","subtitle","title");
review([title,subtitle],[title,overlap],[update(subtitle,{x:-40})],[textIssue]);
review([title],[title,overlap],[add(overlap,{x:-40})],[textIssue]);
review([title,overlap],[title,{...overlap,x:-60}],[update(overlap,{x:-60})]);
review([title,overlap],[title,{...overlap,text:"改字"}],[update(overlap,{text:"改字"})]);
const editableTitle={...title,locked:false};
review([editableTitle,subtitle],[{...editableTitle,strokeColor:"red"},overlap],
  [update(editableTitle,{strokeColor:"red"}),update(subtitle,{x:-40})],[textIssue]);
review([editableTitle,subtitle],[{...editableTitle,width:160},subtitle],[update(editableTitle,{width:160})],
  [report("text-overlap","title","subtitle")]);
review([title,subtitle],[title,{...subtitle,x:0}],[update(subtitle,{x:0})]);
review([title],[title,overlap,box("unrelated",500)],[add(box("unrelated"),{x:500})]);
for(const fields of [{containerId:"node"},{angle:Math.PI/4},{opacity:0},{isDeleted:true},{text:" "},{frameId:"frame"}]) {
  review([title],[title,{...overlap,...fields}],[add(overlap)]);
}
const groupedTitle={...title,groupIds:["first","outer"]};
review([groupedTitle],[groupedTitle,{...overlap,groupIds:["second","outer"]}],[add(overlap)]);
const [fixed,shifted]=review([title],[title,overlap],[add(overlap)],[],[report("move-node","subtitle","title")]);
assert(Math.abs(fixed.y-shifted.y)>=fixed.height||Math.abs(fixed.x-shifted.x)>=fixed.width);
review([title],[fixed,shifted],[add(shifted)]);

const original=box("original",0,0,{locked:true}),fresh=box("fresh");
const nodeIssue=report("node-overlap","fresh","original");
const shift=report("move-node","fresh","original");
const [,placed]=review([original],[original,fresh],[add(fresh)],[],[shift]);
assert.deepEqual(placed,{...fresh,y:76});
const another=box("another");
const separated=review([original],[original,fresh,another],[add(fresh),add(another)],[],
  [report("move-node","another","original"),shift]);
assert.notEqual(separated[1].y,separated[2].y);
review([original],separated,[add(fresh),add(another)]);
review([],[original,fresh],[add(original,{x:0,y:0}),add(fresh,{x:0,y:0})],[nodeIssue]);
review([original],[original,fresh],[add(fresh),update(fresh,{x:0})],[nodeIssue]);
review([original],[original,fresh],[add(fresh,{y:0})],[nodeIssue]);
review([original,box("fresh",250)],[original,fresh],[update(fresh,{x:0})]);
review([original,fresh],[original,fresh],[{op:"delete",id:fresh.id},add(fresh)]);
for(const fields of [{locked:true},{groupIds:["component"]},{boundElements:[{id:"edge",type:"arrow"}]}]) {
  review([original],[original,{...fresh,...fields}],[add(fresh)],[nodeIssue]);
}
review([original],[original,fresh,text("label",0,0,{containerId:"fresh"})],[add(fresh)],[nodeIssue]);
review([original],[original,fresh,{id:"link",type:"arrow",x:100,y:20,points:[[0,0],[100,0]],startBinding:binding("fresh")}],
  [add(fresh)],[nodeIssue]);
const page=box("page",-300,-300,{width:2000,height:1200});
review([page],[page,fresh],[add(fresh)]);
review([original],[original,{...fresh,customData:{layerName:"背景层"}}],[add(fresh)]);
review([original],[original,box("corner",90,52,{type:"ellipse"})],[add(box("corner"))]);
review([original],[original,box("corner",89,49,{type:"diamond"})],[add(box("corner"))]);
const wire={id:"wire",type:"line",x:-40,y:100,points:[[0,0],[220,0]]};
const moved=review([original,wire],[original,wire,fresh],[add(fresh)],[],[shift]).at(-1);
assert(moved.y+moved.height<100||moved.x>180);
const wall=box("wall",-200,-200,{type:"image",width:500,height:500});
review([original,wall],[original,wall,fresh],[add(fresh)],[nodeIssue]);

const start=box("start"),end=box("end",360),middle=box("middle",180);
const nodes=[start,end,middle];
const edge={type:"arrow",id:"edge",x:107,y:30,width:246,height:0,points:[[0,0],[246,0]],
  strokeWidth:2,startBinding:binding("start"),endBinding:binding("end")};
const connect=item=>add(item,{from:item.startBinding.elementId,to:item.endBinding.elementId});
const crosses=report("arrow-through-node","edge","middle");
const detour=report("reroute-arrow","edge","middle");

function checkRoute(scene,arrow) {
  const elements=review(scene,[...scene,arrow],[connect(arrow)],[],[detour]);
  const routed=elements.at(-1);
  assert.equal(routed.x,arrow.x);
  assert.equal(routed.y,arrow.y);
  assert.equal(routed.startBinding,arrow.startBinding);
  assert.equal(routed.endBinding,arrow.endBinding);
  assert.deepEqual(routed.points[0],arrow.points[0]);
  assert.deepEqual(routed.points.at(-1),arrow.points.at(-1));
  for(const [axis,size] of [[0,"width"],[1,"height"]]) {
    const coordinates=routed.points.map(point=>point[axis]);
    assert.equal(routed[size],Math.max(...coordinates)-Math.min(...coordinates));
    if(!arrow.points[1][axis]) assert.equal(coordinates[1],coordinates.at(-2));
  }
  review(scene,elements,[connect(arrow)]);
  return routed;
}

assert.deepEqual(checkRoute(nodes,edge).points,[[0,0],[24,0],[24,-50],[222,-50],[222,0],[246,0]]);
checkRoute(nodes,{...edge,x:353,points:[[0,0],[-246,0]],startBinding:edge.endBinding,endBinding:edge.startBinding});
checkRoute([start,box("end",0,300),box("middle",0,130)],{...edge,x:50,y:67,width:0,height:226,points:[[0,0],[0,226]]});
const above=box("above",180,-60),below=box("below",180,60);
assert.equal(checkRoute([...nodes,above],edge).points[2][1],50);
review([...nodes,above,below],[...nodes,above,below,edge],[connect(edge)],[crosses]);
review(nodes,[...nodes,edge],[{...connect(edge),points:edge.points}],[crosses]);
for(const fields of [{locked:true},{elbowed:true},{groupIds:["component"]},{startBinding:{...edge.startBinding,focus:0.2}},
  {startBinding:{...edge.startBinding,fixedPoint:[1,0.5]}},{x:108},{points:[[0,0],[140,0],[246,0]]}]) {
  review(nodes,[...nodes,{...edge,...fields}],[connect(edge)],[crosses]);
}
review([start,end,page],[start,end,page,edge],[connect(edge)]);
review(nodes,[...nodes,{...edge,angle:0.2}],[connect(edge)]);
review(nodes,[...nodes,{...edge,startBinding:null}],[add(edge)]);
review([start,end],[{...start,groupIds:["card"]},end,{...middle,groupIds:["card"]},edge],[connect(edge)]);
review([start,end],[start,end,{...middle,angle:0.5},edge],[connect(edge)]);
review([start,end],[start,end,{...middle,y:30},edge],[connect(edge)]);
review([start,end],[start,end,edge,middle],[add(middle,{x:180})],[crosses]);
review([...nodes,edge],[...nodes,{...edge,strokeWidth:3}],[update(edge,{strokeWidth:3})]);
review([start,end,{...middle,y:90},edge],[...nodes,edge],[update(middle,{y:0})],[crosses]);
review([{...start,y:100},{...end,y:100},middle,{...edge,y:130}],[...nodes,edge],
  [update(start,{y:0}),update(end,{y:0})],[crosses]);
const bends={...edge,points:[[0,0],[0,100],[246,100],[246,0]],height:100};
review(nodes,[...nodes,bends],[connect(bends)]);
review([start,end],[start,end,bends,{...middle,y:100}],[connect(bends)],[crosses]);

const batch=Array.from({length:45},(_,index)=>{
  const offset=index*200;
  const parts=nodes.map(item=>({...item,id:item.id+index,y:offset}));
  const arrow={...edge,id:edge.id+index,y:edge.y+offset,startBinding:binding(parts[0].id),endBinding:binding(parts[1].id)};
  return {parts,arrow};
});
const base=batch.flatMap(row=>row.parts),arrows=batch.map(row=>row.arrow);
review(base,[...base,...arrows],arrows.map(connect),
  batch.slice(0,20).map(({parts,arrow})=>report("arrow-through-node",arrow.id,parts[2].id)),
  batch.slice(-20).reverse().map(({parts,arrow})=>report("reroute-arrow",arrow.id,parts[2].id)));
const large=Array.from({length:20000},(_,index)=>text(`row${index}`,index%200*300,Math.floor(index/200)*100));
const edits=large.slice(0,500).map(item=>update(item,{y:item.y+12}));
review(large,large.map((item,index)=>edits[index]?{...item,y:edits[index].y}:item),edits);
const wide=text("wide",-20000,9900,{width:20060});
review(large,[...large,wide],[add(wide,{x:wide.x,y:wide.y})],[report("text-overlap","wide","row19800")]);
const dense=large.slice(0,8000).map(item=>({...item,x:0,y:0}));
const recolor=dense.slice(-500).map(item=>update(item,{strokeColor:"red"}));
review(dense,dense.map(item=>({...item,strokeColor:"red"})),recolor);
console.log("PASS layout quality, immutable inputs, protected elements, bindings, bounded repairs and large scenes");
