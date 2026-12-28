import {getCommonBounds} from "@excalidraw/excalidraw";
import {convert,restore} from "./scene.js";
import {fontName} from "./fonts.js";

export const catalog=[];
const icons=new Map();
const templates=new Map();
const uuid=()=>crypto.randomUUID();
const paper="#ffffff";
const outline={roughness:0,fillStyle:"solid",strokeWidth:2.4};

function family(category,ink,wash,shade,draw) {
  function add(key,name,keywords,...parts) {
    catalog.push({key,name,category,keywords});
    icons.set(key,{ink,wash,parts:parts.map(part=>({...outline,strokeColor:ink,...part}))});
  }
  function box(left,top,width,height,backgroundColor=wash,radius=4) {
    return {type:"rectangle",x:left,y:top,width,height,backgroundColor,
      roundness:radius?{type:3,value:radius}:null};
  }
  function oval(centerX,centerY,radiusX,radiusY=radiusX,backgroundColor=wash) {
    return {type:"ellipse",x:centerX-radiusX,y:centerY-radiusY,
      width:radiusX*2,height:radiusY*2,backgroundColor};
  }
  function dot(centerX,centerY,radius=2) {
    return {...oval(centerX,centerY,radius,radius,ink),strokeWidth:1};
  }
  function line(...coords) {
    const [left,top]=coords;
    const points=[];
    for(let index=0;index<coords.length;index+=2) points.push([coords[index]-left,coords[index+1]-top]);
    return {type:"line",x:left,y:top,points,backgroundColor:"transparent"};
  }
  function polygon(backgroundColor,...coords) {
    return {...line(...coords,coords[0],coords[1]),backgroundColor};
  }
  draw({add,box,oval,dot,line,polygon,wash,shade});
}

family("网络","#2463bf","#e5f1ff","#91c9ff",({add,box,oval,dot,line,polygon,wash,shade})=>{
  add("gateway","API 网关","入口 ingress proxy nginx gateway",
    polygon(wash,12,9,24,4,36,9,36,39,24,44,12,39),
    line(4,18,28,18),line(23,13,28,18,23,23),
    line(20,30,44,30),line(39,25,44,30,39,35));
  add("load-balancer","负载均衡","lb slb alb elb haproxy 分流",
    line(24,13,24,30),line(8,31,8,23,40,23,40,31),
    box(15,4,18,12,shade),box(2,31,12,11),box(18,31,12,11),box(34,31,12,11));
  add("internet","互联网","公网 globe internet wan dns 域名",
    oval(24,24,19),oval(24,24,8,19,paper),line(7,16,41,16),line(7,32,41,32),
    oval(38,13,5,5,shade));
  add("firewall","防火墙","waf 安全 防护 firewall",
    box(4,10,40,28),line(4,19,44,19),line(4,29,24,29),line(15,10,15,19),
    line(33,10,33,19),line(23,19,23,29),line(15,29,15,38),
    polygon(shade,34,21,45,25,44,35,40,40,34,44,28,40,24,35,23,25),
    line(29,32,33,36,39,29));
  add("router","路由器","交换机 switch 路由 router wifi",
    line(10,29,10,8),line(38,29,38,8),dot(10,7),dot(38,7),
    box(4,25,40,15),dot(12,33),dot(19,33),line(29,33,37,33),
    line(17,15,31,15),line(27,11,31,15,27,19));
  add("cdn","边缘网络","cdn 加速 分发 edge 节点",
    line(24,8,8,36,40,36,24,8),line(24,8,24,26,8,36),line(24,26,40,36),
    oval(24,8,5),oval(8,36,5),oval(40,36,5),oval(24,26,7,7,shade),dot(24,26));
});

family("计算","#5849b7","#efedff","#b7afff",({add,box,oval,dot,line,polygon,wash,shade})=>{
  add("server","服务器","主机 裸机 server vps host",
    ...[5,26].flatMap(top=>[box(5,top,38,17),oval(13,top+8.5,3,3,shade),
      line(26,top+8.5,36,top+8.5)]));
  add("container","容器","docker container 镜像 pod",
    polygon(wash,5,12,33,12,43,19,43,37,15,37,5,30),
    polygon(shade,5,12,15,19,15,37,5,30),line(15,19,43,19),
    ...[22,29,36].map(left=>line(left,24,left,32)));
  add("kubernetes","容器编排","k8s k3s kubernetes 编排 集群",
    polygon(wash,24,3,42,13,42,35,24,45,6,35,6,13),
    line(24,14,24,24,14,30),line(24,24,34,30),
    box(19,8,10,10,shade),box(9,25,10,10,paper),box(29,25,10,10,paper));
  add("cluster","计算集群","cluster 节点 多机 分布式 worker",
    line(24,14,24,33),line(11,33,11,23,37,23,37,33),
    box(15,4,18,13,shade),box(2,30,18,13),box(28,30,18,13),
    dot(21,11),dot(8,37),dot(34,37));
  add("vm","虚拟机","vm 虚拟化 virtual machine 实例",
    box(4,6,40,30),line(24,36,24,42),line(16,42,32,42),
    polygon(paper,24,10,34,15,34,26,24,31,14,26,14,15),
    polygon(shade,24,20,34,15,34,26,24,31),line(14,15,24,20));
  add("function","云函数","serverless faas lambda function 无服务器",
    line(12,12,3,24,12,36),line(36,12,45,24,36,36),
    polygon(wash,27,4,13,27,23,27,20,44,35,20,25,20));
});

family("数据","#087c77","#ddf6f0","#79daca",({add,box,oval,dot,line,polygon,wash,shade})=>{
  const cylinder=()=>[
    polygon(wash,7,11,41,11,41,36,39,39,33,42,24,43,15,42,9,39,7,36),
    oval(24,11,17,7,shade)
  ];
  add("database","数据库","db sql mysql postgres postgresql 关系型 database 存储",
    ...cylinder(),line(7,23,9,26,15,29,24,30,33,29,39,26,41,23),dot(15,23),dot(15,35));
  add("cache","缓存","redis cache 内存 键值 kv memcached",
    ...cylinder(),polygon(paper,31,15,18,30,26,30,23,44,39,25,30,25));
  add("storage","对象存储","存储桶 bucket 对象 oss s3 文件 blob storage",
    polygon(wash,5,10,43,10,38,38,32,42,16,42,10,38),oval(24,10,19,6,shade),
    box(17,21,14,13,paper),line(24,21,24,26));
  add("queue","消息队列","mq kafka 消息流 rabbitmq pubsub queue 异步",
    line(2,24,46,24),line(41,19,46,24,41,29),
    box(7,13,8,22,shade),box(19,13,8,22),box(31,13,8,22,paper));
  add("search","搜索引擎","elasticsearch 全文检索 索引 search es",
    box(6,5,29,35),line(13,13,28,13),line(13,20,20,20),line(13,27,17,27),
    oval(30,29,10,10,paper),line(37,36,44,43),line(26,29,34,29));
  add("backup","数据备份","归档 快照 backup snapshot 灾备",
    box(7,13,34,28),box(4,6,40,10,shade),line(19,22,29,22),
    line(24,44,24,28),line(18,34,24,28,30,34));
});

family("智能","#a23f94","#fbe9fa","#e8a9e0",({add,box,oval,dot,line,polygon,wash,shade})=>{
  add("llm","大语言模型","ai 人工智能 llm 推理 大模型 model 生成式 gpt",
    polygon(wash,21,5,26,19,40,24,26,29,21,43,16,29,2,24,16,19),
    polygon(shade,38,3,40,9,46,11,40,13,38,19,36,13,30,11,36,9),dot(38,38,2.5));
  add("agent","智能体","ai agent 机器人 助手 对话 bot",
    line(24,13,24,7),oval(24,5,3,3,shade),
    box(3,21,42,10,shade),box(8,13,32,27,wash,8),
    box(13,20,22,10,paper),dot(19,25),dot(29,25),line(21,35,27,35));
  add("embedding","嵌入模型","ai embedding 编码 向量化 网络 encoder",
    line(8,10,24,17,8,24,24,31,8,38),line(24,17,40,24,24,31),
    ...[10,24,38].map(top=>oval(8,top,4)),oval(24,17,4,4,shade),
    oval(24,31,4,4,shade),oval(40,24,5,5,paper));
  add("vector-db","向量库","ai vector database 向量数据库 相似度 milvus rag",
    polygon(wash,6,11,42,11,42,36,37,41,24,44,11,41,6,36),
    oval(24,11,18,7,shade),line(14,33,23,24,33,33),
    ...[[14,33],[23,24],[33,33]].map(([left,top])=>oval(left,top,3,3,paper)));
  add("gpu","算力芯片","ai gpu cpu 加速卡 显卡 芯片 训练",
    ...[15,24,33].flatMap(offset=>[line(offset,3,offset,45),line(3,offset,45,offset)]),
    box(8,8,32,32),box(15,15,18,18,shade),line(21,21,27,21,27,27));
  add("knowledge","知识库","ai 文档 语料库 知识检索 rag 知识库 knowledge",
    polygon(wash,4,8,15,8,24,13,33,8,44,8,44,36,33,36,24,41,15,36,4,36),
    line(24,13,24,41),line(10,17,17,19),line(10,24,17,26),
    polygon(shade,34,15,36,21,41,23,36,25,34,31,32,25,27,23,32,21));
});

family("应用","#b35919","#fff1dd","#ffc57c",({add,box,oval,dot,line,polygon,wash,shade})=>{
  add("user","用户","访客 用户端 person user 人员",
    oval(24,13,9,9,shade),polygon(wash,5,41,6,35,10,30,16,27,32,27,38,30,42,35,43,41));
  add("client","移动端","客户端 手机 ios android app client",
    box(11,3,26,42,wash,6),line(20,8,28,8),dot(24,39),
    polygon(shade,18,16,31,23,18,30));
  add("web","网页应用","浏览器 客户端 前端 web browser http",
    box(4,7,40,34),line(4,17,44,17),dot(10,12,1.2),dot(16,12,1.2),
    line(17,24,12,29,17,34),line(31,24,36,29,31,34),line(26,23,22,35));
  add("auth","身份认证","授权 登录 鉴权 iam oauth sso 密钥 auth",
    oval(24,18,11,13,paper),box(7,19,34,24),oval(24,29,4,4,shade),line(24,33,24,37));
  add("monitor","监控面板","告警 可观测 监控指标 grafana prometheus dashboard monitor",
    box(4,6,40,30),line(24,36,24,42),line(16,42,32,42),
    line(9,23,15,23,20,13,27,30,32,19,35,23,39,23));
  add("logs","日志服务","日志采集 日志分析 log logging elk",
    polygon(wash,9,4,30,4,40,14,40,43,9,43),polygon(shade,30,4,40,14,30,14),
    ...[20,28,36].flatMap(top=>[dot(16,top,1.2),line(22,top,33,top)]));
});

function template(key,name,description,keywords,nodes,edges) {
  catalog.push({key,name,category:"模板",description,keywords});
  templates.set(key,{nodes,edges});
}

template("template-web","双实例 Web 服务","负载均衡分发请求，两个实例共享数据库。","网站 web lb 高可用 负载均衡 数据库",[
  ["web","浏览器",0,0],["load-balancer","负载均衡",1,0],
  ["server","应用实例 A",2,-0.5],["server","应用实例 B",2,0.5],["database","业务数据库",3,0]
],[[0,1],[1,2],[1,3],[2,4],[3,4]]);

template("template-rag","知识库问答","文档和问题分别向量化，检索后生成回答。","ai rag 检索增强 向量库 大模型",[
  ["knowledge","知识文档",0,0],["embedding","文档向量化",1,0],["vector-db","向量库",2,0],
  ["user","用户提问",0,1],["embedding","问题向量化",1,1],["search","检索片段",2,1],
  ["llm","大模型生成",3,1],["agent","智能回答",3,0]
],[[0,1],[1,2],[2,5],[3,4],[4,5],[5,6],[6,7]]);

template("template-events","订单事件分发","订单服务写库并发布事件，通知和分析分别消费。","异步 消息队列 mq kafka 微服务 发布订阅",[
  ["client","下单请求",0,0],["container","订单服务",1,0],["database","订单库",2,0],
  ["function","通知服务",0,1],["queue","订单事件",1,1],["monitor","数据分析",2,1]
],[[0,1],[1,2],[1,4],[4,3],[4,5]]);

function placeIcon(key,centerX,centerY,scale,groupId) {
  return icons.get(key).parts.map(part=>{
    const item={...part,id:uuid(),groupIds:[groupId],strokeWidth:part.strokeWidth*scale,
      x:centerX+(part.x-24)*scale,y:centerY+(part.y-24)*scale};
    if(part.points) {
      item.points=part.points.map(([left,top])=>[left*scale,top*scale]);
    } else {
      item.width=part.width*scale;
      item.height=part.height*scale;
      if(part.roundness) item.roundness={type:3,value:part.roundness.value*scale};
    }
    return item;
  });
}

function symbol(key) {
  const groupId=uuid();
  const label=convert([{type:"text",text:catalog.find(item=>item.key===key).name,
    x:0,y:61,fontSize:18,fontFamily:2,textAlign:"center",verticalAlign:"middle",
    strokeColor:"#273750",groupIds:[groupId]}]);
  return [...placeIcon(key,0,0,2,groupId),...label];
}

function connect(source,target) {
  const gap=7;
  const deltaX=target.x-source.x, deltaY=target.y-source.y;
  const inset=0.5/Math.max(Math.abs(deltaX)/source.width,Math.abs(deltaY)/source.height)
    +gap/Math.hypot(deltaX,deltaY);
  const binding=card=>({elementId:card.id,focus:0,gap,fixedPoint:null});
  return {...outline,id:uuid(),type:"arrow",strokeColor:"#61738d",strokeWidth:2.5,
    x:source.x+source.width/2+deltaX*inset,y:source.y+source.height/2+deltaY*inset,
    points:[[0,0],[deltaX*(1-2*inset),deltaY*(1-2*inset)]],elbowed:false,endArrowhead:"arrow",
    startBinding:binding(source),endBinding:binding(target)};
}

function diagram(key,preview=false) {
  const {nodes,edges}=templates.get(key);
  const blocks=nodes.map(([icon,text,column,row])=>{
    const centerX=column*220, centerY=row*184, groupId=uuid();
    const {ink,wash}=icons.get(icon);
    const card={...outline,id:uuid(),type:"rectangle",x:centerX-72,y:centerY-56,width:144,height:112,
      roundness:{type:3,value:15},groupIds:[groupId],strokeWidth:2,strokeColor:ink,backgroundColor:wash};
    const parts=preview?[card]:convert([{...card,label:{text,fontFamily:2,fontSize:18,
      verticalAlign:"bottom",strokeColor:"#23334c",groupIds:[groupId]}}]);
    return [...parts,...placeIcon(icon,centerX,centerY-(preview?0:14),preview?1.9:1.45,groupId)];
  });
  return [...edges.map(([from,to])=>connect(blocks[from][0],blocks[to][0])),...blocks.flat()];
}

function assemble(parts) {
  const items=parts.map(part=>({...part,index:null,boundElements:[]}));
  const nodes=new Map(items.map(item=>[item.id,item]));
  for(const item of items) {
    const targets=new Set([item.containerId,item.startBinding?.elementId,item.endBinding?.elementId]);
    for(const target of targets) {
      if(target) nodes.get(target)?.boundElements.push({id:item.id,type:item.type});
    }
  }
  return restore(items);
}

export function componentPreview(item) {
  const icon=icons.get(item.key);
  if(icon) return {viewBox:"0 0 48 48",parts:icon.parts};
  const parts=assemble(templates.has(item.key)?diagram(item.key,true):item.parts);
  const [left,top,right,bottom]=getCommonBounds(parts);
  const padding=Math.max(4,(right-left)*0.035,(bottom-top)*0.035);
  return {viewBox:`${left-padding} ${top-padding} ${right-left+padding*2} ${bottom-top+padding*2}`,parts};
}

export function makeComponent(key,{x:centerX=0,y:centerY=0}={}) {
  if(!Number.isFinite(centerX)||!Number.isFinite(centerY)) throw Error("组件插入位置无效");
  let parts;
  if(icons.has(key)) parts=symbol(key);
  else if(templates.has(key)) parts=diagram(key);
  else if(typeof key==="string"&&key.startsWith("local-")) {
    const local=readLibrary().items.find(item=>item.key===key);
    if(local) parts=copyParts(local.parts,true);
  }
  if(!parts) throw Error("找不到这个组件，请重新选择");
  const items=assemble(parts);
  const [left,top,right,bottom]=getCommonBounds(items);
  const shiftX=centerX-(left+right)/2, shiftY=centerY-(top+bottom)/2;
  return items.map(item=>({...item,index:null,x:item.x+shiftX,y:item.y+shiftY}));
}

export const libraryKey="canvas.component-library.v1";
const shapes=["rectangle","ellipse","diamond"];
const supported=[...shapes,"text","arrow","line","freedraw"];
const heads=["arrow","bar","dot","circle","circle_outline","triangle","triangle_outline",
  "diamond","diamond_outline","crowfoot_one","crowfoot_many","crowfoot_one_or_many"];
const option=(value,allowed,fallback)=>allowed.includes(value)?value:fallback;
const number=(value,fallback)=>Number.isFinite(value)?value:fallback;

function color(value,fallback) {
  if(typeof value!=="string"||value.length>64) return fallback;
  if(!/^(?:#[\da-f]{3,8}|[a-z]+|(?:rgba?|hsla?)\([\d.,+\s/%-]+\))$/i.test(value)) return fallback;
  return CSS.supports("color",value)?value:fallback;
}

function pair(point) {
  if(!Array.isArray(point)||point.length!==2||!point.every(Number.isFinite)) throw Error("组件的坐标无效");
  return [point[0],point[1]];
}

function textFields(part,targets) {
  const {text,originalText,fontFamily}=part;
  if(typeof text!=="string"||!text||text.length>10000||/data:image\//i.test(text.replace(/\s/g,""))) {
    throw Error("请检查选区中的空文字、超长文字或图片数据");
  }
  const sameText=typeof originalText==="string"&&originalText.length<=10000
    &&originalText.replace(/\s/g,"")===text.replace(/\s/g,"");
  const parent=targets.get(part.containerId);
  return {text,originalText:sameText?originalText:text,
    fontFamily:Number.isInteger(fontFamily)&&fontName(fontFamily)?fontFamily:2,
    fontSize:number(part.fontSize,18),lineHeight:number(part.lineHeight,1.25),
    textAlign:option(part.textAlign,["left","center","right"],"left"),
    verticalAlign:option(part.verticalAlign,["top","middle","bottom"],"top"),
    containerId:parent&&(shapes.includes(parent.type)||parent.type==="arrow")?parent.id:null,
    autoResize:part.autoResize!==false};
}

function strokeFields(part,targets) {
  if(!Array.isArray(part.points)||part.points.length<2||part.points.length>10000) {
    throw Error("单条线需要 2–10000 个点");
  }
  const points=part.points.map(pair);
  if(part.type==="freedraw") {
    const pressures=Array.isArray(part.pressures)?part.pressures.slice(0,points.length).map(value=>number(value,0.5)):[];
    return {points,pressures,simulatePressure:part.simulatePressure!==false};
  }
  const fields={points,startArrowhead:option(part.startArrowhead,heads,null),
    endArrowhead:option(part.endArrowhead,heads,null)};
  if(part.type==="line") return fields;
  function binding(link) {
    const target=targets.get(link?.elementId);
    if(!target||!shapes.includes(target.type)&&target.type!=="text") return null;
    return {elementId:target.id,focus:number(link.focus,0),gap:number(link.gap,0),
      fixedPoint:link.fixedPoint?pair(link.fixedPoint):null};
  }
  const startBinding=binding(part.startBinding), endBinding=binding(part.endBinding);
  const elbowed=part.elbowed===true&&[startBinding,endBinding].every(link=>!link||link.fixedPoint);
  if(elbowed) {
    fields.startIsSpecial=part.startIsSpecial===true;
    fields.endIsSpecial=part.endIsSpecial===true;
    fields.fixedSegments=Array.isArray(part.fixedSegments)?part.fixedSegments
      .filter(segment=>Number.isInteger(segment.index)&&segment.index>0&&segment.index<points.length)
      .map(segment=>({index:segment.index,start:pair(segment.start),end:pair(segment.end)})):null;
  }
  return {...fields,startBinding,endBinding,elbowed};
}

function copyParts(source,fresh=false) {
  if(!Array.isArray(source)||!source.length) throw Error("请先选中要保存的图形");
  if(source.length>300) throw Error("单个组件最多包含 300 个元素，请缩小选区");
  const targets=new Map(), groups=new Map();
  source.forEach((part,index)=>{
    if(!supported.includes(part.type)) throw Error("只能保存图形、连线和文字，请移除图片、画框或嵌入内容");
    if(typeof part.id!=="string"||!part.id||targets.has(part.id)) throw Error("组件元素编号无效");
    targets.set(part.id,{id:fresh?uuid():`element-${index}`,type:part.type});
  });
  function groupId(previous) {
    if(!groups.has(previous)) groups.set(previous,fresh?uuid():`group-${groups.size}`);
    return groups.get(previous);
  }
  return source.map(part=>{
    const {type,width,height}=part;
    if(![part.x,part.y,width,height].every(Number.isFinite)) throw Error("组件尺寸无效");
    const roundness=part.roundness;
    const item={id:targets.get(part.id).id,type,x:part.x-source[0].x,y:part.y-source[0].y,width,height,
      angle:number(part.angle,0),opacity:number(part.opacity,100),roughness:number(part.roughness,0),seed:number(part.seed,1),
      strokeWidth:number(part.strokeWidth,2),strokeColor:color(part.strokeColor,"#334155"),
      backgroundColor:color(part.backgroundColor,"transparent"),
      strokeStyle:option(part.strokeStyle,["solid","dashed","dotted"],"solid"),
      fillStyle:option(part.fillStyle,["solid","hachure","cross-hatch","zigzag"],"solid"),
      roundness:[1,2,3].includes(roundness?.type)?{type:roundness.type,value:number(roundness.value,undefined)}:null,
      groupIds:Array.isArray(part.groupIds)?part.groupIds.filter(value=>typeof value==="string").map(groupId):[]};
    if(type==="text") Object.assign(item,textFields(part,targets));
    if(["line","arrow","freedraw"].includes(type)) Object.assign(item,strokeFields(part,targets));
    return item;
  });
}

function componentName(value) {
  const name=typeof value==="string"?value.trim():"";
  if(!name||name.length>32||/data:image\//i.test(name)) throw Error("请输入 1–32 个字符作为组件名");
  return name;
}

export function readLibrary() {
  try {
    const raw=localStorage.getItem(libraryKey);
    if(!raw) return {items:[],favorites:[]};
    const state=JSON.parse(raw);
    const keys=new Set(catalog.map(item=>item.key));
    const items=state.items.map(item=>{
      if(typeof item.key!=="string"||!/^local-[0-9a-f-]{36}$/.test(item.key)||keys.has(item.key)) {
        throw Error("无效的本地组件");
      }
      keys.add(item.key);
      return {key:item.key,name:componentName(item.name),parts:copyParts(item.parts)};
    });
    return {items,favorites:[...new Set(state.favorites.filter(key=>keys.has(key)))]};
  } catch {
    throw Error("无法读取浏览器本地组件库，内置组件仍可使用");
  }
}

export function updateLibrary(action) {
  const state=readLibrary();
  const {key}=action;
  if(action.type==="save") {
    const name=componentName(action.name);
    const selected=new Set(action.ids);
    const parts=copyParts(action.elements.filter(item=>!item.isDeleted&&
      (selected.has(item.id)||item.type==="text"&&selected.has(item.containerId))));
    const roots=parts.filter(item=>!item.containerId);
    const shared=roots[0]?.groupIds.at(-1);
    if(roots.length>1&&(!shared||!roots.every(item=>item.groupIds.at(-1)===shared))) {
      for(const part of parts) part.groupIds.push("selection");
    }
    if(new Blob([JSON.stringify(parts)]).size>256*1024) throw Error("组件超过 256 KB，请缩小选区");
    state.items.unshift({key:`local-${uuid()}`,name,parts});
  } else if(action.type==="remove") {
    state.items=state.items.filter(item=>item.key!==key);
    state.favorites=state.favorites.filter(value=>value!==key);
  } else if(action.type==="favorite") {
    if(!catalog.some(item=>item.key===key)&&!state.items.some(item=>item.key===key)) throw Error("组件已被移除");
    state.favorites=state.favorites.includes(key)
      ?state.favorites.filter(value=>value!==key):[key,...state.favorites];
  } else throw Error("未知的组件库操作");
  try {
    localStorage.setItem(libraryKey,JSON.stringify(state));
  } catch {
    throw Error("无法保存，请检查浏览器存储权限或清理本地组件");
  }
  return state;
}
