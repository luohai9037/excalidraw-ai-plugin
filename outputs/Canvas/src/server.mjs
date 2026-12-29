import {createServer} from "node:http";
import {readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, readdirSync, lstatSync, unlinkSync} from "node:fs";
import {join, extname} from "node:path";
import {WebSocketServer} from "ws";
import {createHash,randomUUID} from "node:crypto";
import {mergeScenes} from "./sync.js";

const digest=data=>createHash("sha256").update(data).digest("hex");
const validSurface=value=>typeof value==="string"&&/^[0-9a-f-]{36}$/.test(value);

export function createCanvas(folder,port,webOrigin="'none'",subscribe,pluginInfo) {
const host = `127.0.0.1:${port}`;
const origin = `http://${host}`;
const version=pluginInfo?.version??(typeof __CANVAS_VERSION__==="undefined"?"2.1.0":__CANVAS_VERSION__);
const build=subscribe||typeof __CANVAS_BUILD__==="undefined"?null:__CANVAS_BUILD__;
const limit = 32 * 1024 * 1024;
mkdirSync(folder,{recursive:true,mode:0o700});
const rooms = new Map();
const pending = new Map();
const transfers = new Map();
const panelAccess = new Map();
const valid = name => typeof name === "string" && /^[\p{L}\p{N}_-]{1,64}$/u.test(name);
const filePath = (name,ext="excalidraw") => join(folder,`${name}.${ext}`);
const save = (target, data) => {
  const temp = `${target}.${randomUUID()}.tmp`;
  writeFileSync(temp,data,{mode:0o600,flag:"wx"});
  renameSync(temp,target);
};
const list = () => readdirSync(folder).filter(name => name.endsWith(".excalidraw"))
  .map(name=>name.slice(0,-11)).filter(valid);
const load = name => {
  const path=filePath(name);
  const info=lstatSync(path,{throwIfNoEntry:false});
  if(!info) return {scene:{type:"excalidraw",version:2,elements:[],files:{},appState:{}},disk:null};
  if(!info.isFile()||info.size>=limit) throw Error("工程文件类型或大小不符合要求");
  const data=readFileSync(path,"utf8");
  const scene=JSON.parse(data);
  if(scene.type!=="excalidraw"||!Array.isArray(scene.elements)) throw Error("工程格式无效");
  return {scene,disk:build?digest(data):null};
};
function receipts(scene) {
  return Array.isArray(scene.canvasCommits)?scene.canvasCommits.filter(value=>typeof value==="string"&&/^[a-f0-9]{64}:[a-f0-9]{64}$/.test(value)).slice(-24):[];
}
function versions(name) {
  let directory=folder;
  for(const segment of [".versions",name]) {
    directory=join(directory,segment);
    if(!existsSync(directory)) mkdirSync(directory,{mode:0o700});
    if(!lstatSync(directory).isDirectory()) throw Error("历史目录不可用");
  }
  const list=()=>readdirSync(directory,{withFileTypes:true})
    .filter(entry=>entry.isFile()&&/^\d{13}-[0-9a-f-]{36}\.json$/.test(entry.name))
    .map(entry=>entry.name).sort().reverse().map(key=>({
      key,time:Number(key.slice(0,13)),size:lstatSync(join(directory,key)).size
    }));
  return {
    list,
    add(scene) {
      const data=JSON.stringify(scene);
      if(Buffer.byteLength(data)>=limit) throw Error("版本过大");
      save(join(directory,`${Date.now()}-${randomUUID()}.json`),data);
      let bytes=0;
      list().forEach(({key,size},index)=>{
        bytes+=size;
        if(index>=12||bytes>64*1024*1024) unlinkSync(join(directory,key));
      });
    },
    load(key) {
      const item=list().find(entry=>entry.key===key);
      if(!item||item.size>=limit) throw Error("版本已过期或过大");
      const scene=JSON.parse(readFileSync(join(directory,key),"utf8"));
      if(scene.type!=="excalidraw"||!Array.isArray(scene.elements)) throw Error("历史版本格式无效");
      return scene;
    }
  };
}
const send = (client,message) => client.send(JSON.stringify(message));
function offer(client,snapshot) {
  if(client.offered||client.readyState!==1) return;
  client.offered=snapshot;
  send(client,{type:"mirror",...snapshot});
}
function preserveCopy(name,scene) {
  const suffix=`-冲突-${randomUUID().slice(0,8)}`;
  const copy=[...name].slice(0,64-suffix.length).join("")+suffix;
  const {canvasCommits,canvasWrite,...content}=scene;
  const data=JSON.stringify(content);
  if(Buffer.byteLength(data)>=limit) throw Error("冲突副本过大，请另存工程");
  const path=filePath(copy);
  if(rooms.has(copy)||existsSync(path)) throw Error("副本名称冲突，请另存工程");
  writeFileSync(path,data,{mode:0o600,flag:"wx"});
  return copy;
}
function editor(name) {
  for(const client of rooms.get(name)??[]) if(client.supportsTransfer) return client;
}
function surface(key) {
  if(key) for(const [board,room] of rooms) {
    for(const client of room) if(client.surfaceId===key) return {board,client};
  }
}
function finishTransfer(name,error) {
  const transfer=transfers.get(name);
  if(!transfer) return;
  transfers.delete(name);
  clearTimeout(transfer.timer);
  if(!error) return;
  const {owner,target,key}=transfer;
  if(target.readyState===1) send(target,{type:"transfer-error",error});
  if(owner.readyState===1) send(owner,{type:"retain",key});
}
function metadata(name) {
  const current=editor(name);
  const connected=!!current;
  const surfaceId=build?current?.surfaceId??randomUUID():undefined;
  const refresh=!connected&&rooms.has(name)?`&v=${version}`:"";
  return {board:name,surfaceId,url:`${origin}/?board=${encodeURIComponent(name)}${refresh}${surfaceId?`&surface=${surfaceId}`:""}`,
    path:filePath(name),connected,boards:list()};
}

function finish(id,result) {
  const task = pending.get(id);
  if (!task) return;
  clearTimeout(task.timer);
  pending.delete(id);
  task.resolve(result);
}

async function run(command) {
  let {board}=command;
  const {action,surfaceId,intentId,selectionRef}=command;
  const referenced=!subscribe&&selectionRef!==undefined;
  if(build&&action==="open"&&board===undefined) {
    const saved=list();
    if(saved.length===1) board=saved[0];
    else {
      const used=new Set([...saved,...rooms.keys()]);
      board="画布";
      for(let index=2;used.has(board);index++) board=`画布-${index}`;
    }
  }
  if (!valid(board)) throw Error("图名限 1–64 个汉字、字母、数字、下划线或短横线");
  if(referenced) {
    if(!build||!["read","apply","preview"].includes(action)) throw Error("选区引用仅支持 Codex 的 read、apply 和 preview");
    if(typeof selectionRef!=="string"||!/^[a-f0-9]{12}$/.test(selectionRef)) throw Error("选区引用应为 12 位小写十六进制短码");
    command={...command,selectedOnly:true};
  }
  if (action==="open") return metadata(board);
  if (action==="panel-access"&&build&&!subscribe) {
    if(!validSurface(surfaceId)) throw Error("面板窗口无效");
    const now=Date.now();
    for(const [key,entry] of panelAccess) if(entry.expires<=now) panelAccess.delete(key);
    if(panelAccess.size>=64) throw Error("面板连接过多");
    const ticket=randomUUID();
    panelAccess.set(ticket,{board,surfaceId,expires:now+15000});
    return {ticket,origin,build};
  }
  if (!["read","apply","export","fit","import","preview","locate","library","insert"].includes(action)) throw Error("未知操作");
  if(surfaceId!==undefined&&(!build||!validSurface(surfaceId))) throw Error("窗口标识无效，请重新读取画布");
  if(intentId!==undefined&&(typeof intentId!=="string"||!/^[a-zA-Z0-9_-]{1,96}$/.test(intentId))) throw Error("操作标识无效");
  for (let attempt=0; !referenced && !(surfaceId?surface(surfaceId):editor(board)) && attempt<80; attempt++) {
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  let client;
  if(surfaceId) {
    const active=surface(surfaceId);
    if(!active||!active.client.supportsTransfer) throw Error("原窗口已关闭或变为只读，请重新读取编辑窗口");
    if(active.board!==board&&(referenced||action!=="read")) throw Error("窗口已切换画布，原操作已停止");
    board=active.board;
    client=active.client;
  }
  if(referenced) {
    const matches=[...rooms.get(board)??[]].filter(peer=>peer.selectionRef===selectionRef);
    if(matches.length!==1||client&&matches[0]!==client) throw Error("选区引用已失效或窗口不符，请重新选中并加入对话");
    client=matches[0];
  }
  client??=editor(board);
  if (!client) throw Error(referenced?"选区引用的编辑窗口已关闭，请重新复制引用":`请在右栏或本机浏览器打开「${board}」`);
  if (transfers.has(board)) throw Error("正在切换编辑窗口，请稍后重新读取");
  if ([...pending.values()].some(task=>task.client===client)) throw Error("上次操作尚未结束，请读取画布后重试");
  let receipt;
  if(build&&intentId&&["apply","import","insert"].includes(action)&&!command.previewOnly&&!command.checkOnly) {
    const signature=digest(JSON.stringify(command,(_key,value)=>value&&typeof value==="object"&&!Array.isArray(value)?
      Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]])):value));
    const key=digest(intentId);
    receipt=`${key}:${signature}`;
    const prior=receipts(rooms.get(board).head.scene).find(entry=>entry.startsWith(`${key}:`));
    if(prior) {
      if(prior!==receipt) throw Error("同一操作已提交且参数不同，请先读取画布");
      return {board,surfaceId:client.surfaceId,alreadyCommitted:true,intentId};
    }
  }
  const prefix=`${client.epoch}:${referenced?`ref-${selectionRef}:`:""}`;
  if(build&&["apply","preview","import","insert"].includes(action)) {
    if(client.offered) throw Error("其他窗口已修改画布，请等待同步后重新读取");
    if(typeof command.revision!=="string"||!command.revision.startsWith(prefix))
      throw Error(referenced?"选区引用与版本不匹配，请停止修改并重新复制引用":"画布版本或编辑窗口已变化，请重新读取");
    const revision=command.revision.slice(prefix.length);
    if(revision.startsWith("ref-")) throw Error("选区引用缺失或版本无效，请停止修改并重新复制引用");
    command={...command,revision};
  }
  const id = randomUUID();
  return new Promise(resolve=>{
    const timer = setTimeout(()=>finish(id,{error:"画布未响应，请先读取状态再决定是否重试"}),20000);
    pending.set(id,{client,timer,receipt,action,resolve:result=>{
      if(!build||result.error) return resolve(result);
      if(result.revision) result.revision=`${prefix}${result.revision}`;
      if(action==="read"&&(client.disk===null||client.offered)) result.saved=false;
      if(action==="read") result.connectedWindows=[...rooms.get(board)??[]].filter(peer=>peer.supportsTransfer).length;
      resolve({...result,board,surfaceId:client.surfaceId});
    }});
    send(client,{type:"command",id,command:{...command,board}});
  });
}

const types = {".html":"text/html; charset=utf-8",".js":"text/javascript",".css":"text/css",".woff2":"font/woff2",".svg":"image/svg+xml"};
const server = createServer(async (request,response)=>{
  const json = (data,status=200)=>{
    response.writeHead(status,{"Content-Type":"application/json"});
    response.end(JSON.stringify(data));
  };
  response.setHeader("Cache-Control","no-store");
  response.setHeader("X-Content-Type-Options","nosniff");
  response.setHeader("Cross-Origin-Resource-Policy","same-origin");
  response.setHeader("Content-Security-Policy",`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws://${host} data: blob:; img-src 'self' data: blob:; font-src 'self' data: blob:; worker-src 'self' blob:; frame-ancestors ${webOrigin}; object-src 'none'; base-uri 'none'`);
  try {
    if (request.headers.host!==host) return json({error:"host"},403);
    const path = new URL(request.url,origin).pathname;
    if (!subscribe && request.method==="POST" && path==="/command") {
      if (request.headers.origin || request.headers["content-type"]!=="application/json" ||
          request.headers["x-canvas-client"]!=="bridge") return json({error:"仅允许本机绘图工具"},403);
      let size=0;
      const chunks=[];
      for await (const chunk of request) {
        size+=chunk.length;
        if (size>limit) throw Error("指令过大");
        chunks.push(chunk);
      }
      return json(await run(JSON.parse(Buffer.concat(chunks))));
    }
    if (request.method!=="GET") return json({},405);
    if (subscribe && path==="/panel") return subscribe(request,response);
    if (path==="/health") return json({service:"local-canvas",version,build,folder,host:subscribe?"dsh":"codex"});
    if (path==="/boards") return json(list());
    if (path!=="/" && !/^\/dist\/(editor\.(css|js)|mark\.svg|fonts\/[\w-]+\/[\w.-]+\.woff2)$/.test(path)) return json({},404);
    const target=path==="/"? join(__dirname,"../index.html"):join(__dirname,path.slice(6));
    const data=readFileSync(target);
    if(build&&path.startsWith("/dist/")) {
      response.setHeader("Access-Control-Allow-Origin","*");
      response.setHeader("Cross-Origin-Resource-Policy","cross-origin");
    }
    response.writeHead(200,{"Content-Type":types[extname(target)]});
    response.end(data);
  } catch(error) {json({error:error.message},400)}
});
const sockets=new WebSocketServer({noServer:true,maxPayload:limit});
server.on("upgrade",(request,socket,head)=>{
  if(request.headers.host!==host) return socket.destroy();
  const url=new URL(request.url,origin);
  const name=url.searchParams.get("board");
  if(url.pathname!=="/live" || !valid(name)) return socket.destroy();
  const protocols=request.headers["sec-websocket-protocol"];
  if(request.headers.origin!==origin||protocols) {
    const ticket=/^canvas-v1,\s*([a-f0-9-]{36})$/.exec(protocols??"")?.[1];
    const access=panelAccess.get(ticket);
    if(!build||!access||access.expires<=Date.now()||access.board!==name||
        access.surfaceId!==url.searchParams.get("surface")||url.searchParams.get("build")!==build||
        url.searchParams.get("handoff")!=="1") return socket.destroy();
    panelAccess.delete(ticket);
  }
  sockets.handleUpgrade(request,socket,head,client=>{
    const room=rooms.get(name) || new Set();
    rooms.set(name,room);
    client.supportsTransfer=url.searchParams.get("handoff")==="1"&&(!build||url.searchParams.get("build")===build);
    if(build&&client.supportsTransfer) {
      const candidate=url.searchParams.get("surface");
      client.surfaceId=validSurface(candidate)&&!surface(candidate)?candidate:randomUUID();
    }
    room.add(client);
    const init=target=>{
      const {scene,disk}=load(name);
      target.epoch=randomUUID();
      target.disk=disk;
      if(build&&target.supportsTransfer) {
        if(!room.head) room.head={scene,disk};
        if(room.head.disk!==disk) throw Error("磁盘上的画布已更改，请保存草稿并关闭旧窗口后再打开");
        target.base=room.head;
      }
      return {type:"init",scene,boards:list(),parentOrigin:subscribe?webOrigin:null,pluginInfo,build,disk,surfaceId:target.surfaceId};
    };
    const sync=target=>{
      try {send(target,{...init(target),writer:build?target.supportsTransfer:target===editor(name)})}
      catch(error){
        target.supportsTransfer=false;
        send(target,{type:"error",error:`工程无法读取，已停止写入。${error.message}`});
      }
    };
    function requestTransfer() {
      const owner=editor(name);
      const deny=error=>send(client,{type:"transfer-error",error});
      if(owner===client) return;
      if(!owner||!client.supportsTransfer) return deny("请先保存并刷新窗口");
      if(transfers.has(name)||[...pending.values()].some(task=>task.client===owner))
        return deny("画布正在处理其他操作，请稍后重试");
      const key=randomUUID();
      const timer=setTimeout(()=>finishTransfer(name,"原窗口未响应，请保存后关闭原窗口"),4000);
      transfers.set(name,{owner,target:client,key,timer});
      send(owner,{type:"transfer",key});
    }
    function grantTransfer(message) {
      const transfer=transfers.get(name);
      if(transfer?.owner!==client||transfer.key!==message.key) return;
      const {target}=transfer;
      if(message.ready!==true) return finishTransfer(name,"请先在原窗口完成编辑、保存或处理预览");
      if(!room.has(target)||target.readyState!==1) return finishTransfer(name,"目标窗口已断开");
      let payload;
      try {payload=init(target)} catch {return finishTransfer(name,"读取画布失败，已保留原窗口的编辑权")}
      finishTransfer(name);
      const others=[...room].filter(other=>other!==target);
      room.clear();
      room.add(target);
      for(const other of others) room.add(other);
      send(client,{type:"released",key:message.key});
      send(target,{...payload,writer:true});
    }
    sync(client);
    client.on("error",()=>client.terminate());
    client.on("close",()=>{
      const first=editor(name)===client;
      room.delete(client);
      const transfer=transfers.get(name);
      if(transfer&&(first||transfer.target===client)) finishTransfer(name,"窗口已断开");
      for (const [id,task] of pending) if(task.client===client) finish(id,{error:"画布已断开，请重读工程"});
      if (!room.size) rooms.delete(name);
      else if (!build&&first&&editor(name)) sync(editor(name));
      else if (build&&!editor(name)) room.head=null;
    });
    client.on("message",raw=>{
      let message;
      try {
        if(!client.supportsTransfer) return;
        message=JSON.parse(raw);
        if(!build) {
          if(message.type==="takeover") return requestTransfer();
          if(editor(name)!==client) return;
          if(message.type==="transfer") return grantTransfer(message);
        } else if(message.type==="synced") {
          if(client.offered&&message.disk===client.offered.disk) {
            client.base=client.offered;
            client.disk=client.base.disk;
            client.epoch=randomUUID();
            client.offered=null;
            client.selectionRef=null;
            if(client.disk!==room.head.disk) offer(client,room.head);
          }
          return;
        } else if(message.type==="reference") {
          client.selectionRef=/^[0-9a-f]{12}$/.test(message.selectionRef)?message.selectionRef:null;
          return;
        } else if(message.type==="boards") {
          send(client,{type:"boards",boards:list()});
          return;
        }
        const {id,result,svg}=message;
        let {scene}=message;
        if(id && pending.get(id)?.client!==client) {
          if(scene) send(client,{type:"error",writeId:message.writeId,error:"本次操作已过期，未提交。请核对本地修改。"});
          return;
        }
        if(message.history) {
          const store=versions(name);
          if(message.history==="list") send(client,{type:"versions",entries:store.list()});
          if(message.history==="load") send(client,{type:"revision",scene:store.load(message.key),key:message.key});
          return;
        }
        if(scene) {
          const task=pending.get(id);
          if(message.type==="stage"&&(!build||!task||task.committed||!["apply","import","insert"].includes(task.action)))
            throw Error("保存请求无效或已完成，请重新读取");
          if(!Array.isArray(scene.elements) || scene.type!=="excalidraw") throw Error("工程数据无效");
          const previous=load(name);
          const local=scene;
          const concurrent=build&&client.base!==room.head;
          if(build) {
            if(previous.disk!==room.head.disk) throw Error("磁盘上的画布已更改，已保留本地草稿");
            if(message.baseDisk!==client.disk) throw Error("保存版本已变化，请先核对本地草稿");
            if(concurrent) {
              if(id) throw Error("其他窗口已修改画布，请同步后重试");
              try {
                if(message.checkpoint==="before") throw Error("预览版本已变化");
                scene=mergeScenes(client.base.scene,local,previous.scene);
              }
              catch {
                const copy=preserveCopy(name,local);
                client.offered=room.head;
                send(client,{type:"conflict",copy,seq:message.seq,writeId:message.writeId,...room.head});
                return;
              }
            }
          }
          const receipt=task?.receipt;
          if(build) {
            const prior=receipts(previous.scene);
            if(receipt) prior.push(receipt);
            scene.canvasCommits=prior.slice(-24);
            scene.canvasWrite=message.writeId;
          }
          const data=JSON.stringify(scene);
          if(Buffer.byteLength(data)>=limit) throw Error("工程过大，未保存");
          if(message.checkpoint==="before"&&existsSync(filePath(name))) versions(name).add(previous.scene);
          if(message.checkpoint==="now") versions(name).add(scene);
          save(filePath(name),data);
          if(build) {
            client.disk=digest(data);
            room.head={scene,disk:client.disk};
            client.base=concurrent?{scene:local,disk:client.disk}:room.head;
            client.offered=null;
            if(result) result.saved=true;
          }
          for(const other of room) if(other!==client) {
            if(build&&other.supportsTransfer) offer(other,room.head);
            else if(other.readyState===1) send(other,{type:"mirror",scene});
          }
          send(client,{type:"saved",seq:message.seq,writeId:message.writeId,disk:client.disk,merged:!!concurrent});
          if(concurrent) offer(client,room.head);
          if(message.type==="stage") {
            task.committed=true;
            return;
          }
          if(message.checkpoint) send(client,{type:"versions",entries:versions(name).list(),manual:message.checkpoint==="now"});
        }
        if(svg) {
          if(!svg.startsWith("<svg")) throw Error("SVG 数据无效");
          const path=filePath(name,"svg");
          save(path,svg);
          if(id) result.svg=path;
          send(client,{type:"exported",path});
        }
        if(id) finish(id,result);
      } catch(error) {
        if(message?.id) finish(message.id,{error:error.message});
        send(client,{type:message?.history?"history-error":"error",writeId:message?.writeId,error:error.message});
      }
    });
  });
});
return {run,server,close(){
  for(const client of sockets.clients) client.terminate();
  sockets.close();
  server.close();
  server.closeAllConnections();
}};
}
