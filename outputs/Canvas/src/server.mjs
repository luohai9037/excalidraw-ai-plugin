import {createServer} from "node:http";
import {readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, readdirSync} from "node:fs";
import {join, extname} from "node:path";
import {WebSocketServer} from "ws";
import {randomUUID} from "node:crypto";

const port = Number(process.env.CANVAS_PORT || 47631);
const host = `127.0.0.1:${port}`;
const origin = `http://${host}`;
const folder = process.env.CANVAS_DIR || DRAWINGS;
const limit = 32 * 1024 * 1024;
mkdirSync(folder,{recursive:true});
const rooms = new Map();
const pending = new Map();
const valid = name => typeof name === "string" && /^[\p{L}\p{N}_-]{1,64}$/u.test(name);
const filePath = (name,ext="excalidraw") => join(folder,`${name}.${ext}`);
const save = (target, data) => {
  const temp = `${target}.${randomUUID()}.tmp`;
  writeFileSync(temp,data,{mode:0o600,flag:"wx"});
  renameSync(temp,target);
};
const list = () => readdirSync(folder).filter(name => name.endsWith(".excalidraw"))
  .map(name=>name.slice(0,-11)).filter(valid);
const read = name => existsSync(filePath(name)) ?
  JSON.parse(readFileSync(filePath(name),"utf8")) : {type:"excalidraw",version:2,elements:[],files:{},appState:{}};
const send = (client,message) => client.send(JSON.stringify(message));
const editor = name => rooms.get(name)?.values().next().value;
const metadata = name => ({board:name,url:`${origin}/?board=${encodeURIComponent(name)}`,
  path:filePath(name),connected:!!editor(name),boards:list()});

function finish(id,result) {
  const task = pending.get(id);
  if (!task) return;
  clearTimeout(task.timer);
  pending.delete(id);
  task.resolve(result);
}

async function run(command) {
  const {board,action} = command;
  if (!valid(board)) throw Error("图名限 1–64 个汉字、字母、数字、下划线或短横线");
  if (action==="open") return metadata(board);
  if (!["read","apply","export","fit","import"].includes(action)) throw Error("未知操作");
  for (let attempt=0; !editor(board) && attempt<80; attempt++) {
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  const client = editor(board);
  if (!client) throw Error(`请先在 Codex 右侧打开 ${metadata(board).url}`);
  if ([...pending.values()].some(task=>task.client===client)) throw Error("上次操作尚未结束，请读取画布后重试");
  const id = randomUUID();
  return new Promise(resolve=>{
    const timer = setTimeout(()=>finish(id,{error:"画布未响应，请先读取状态再决定是否重试"}),20000);
    pending.set(id,{client,timer,resolve});
    send(client,{type:"command",id,command});
  });
}

const types = {".html":"text/html; charset=utf-8",".js":"text/javascript",".css":"text/css",".woff2":"font/woff2"};
const server = createServer(async (request,response)=>{
  const json = (data,status=200)=>{
    response.writeHead(status,{"Content-Type":"application/json"});
    response.end(JSON.stringify(data));
  };
  response.setHeader("Cache-Control","no-store");
  response.setHeader("X-Content-Type-Options","nosniff");
  response.setHeader("Cross-Origin-Resource-Policy","same-origin");
  response.setHeader("Content-Security-Policy",`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws://${host} data: blob:; img-src 'self' data: blob:; font-src 'self' data: blob:; worker-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'`);
  try {
    if (request.headers.host!==host) return json({error:"host"},403);
    const path = new URL(request.url,origin).pathname;
    if (request.method==="POST" && path==="/command") {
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
    if (path==="/health") return json({service:"local-canvas",folder});
    if (path==="/boards") return json(list());
    if (path!=="/" && !/^\/dist\/(editor\.(css|js)|fonts\/[\w-]+\/[\w.-]+\.woff2)$/.test(path)) return json({},404);
    const target=path==="/"? join(__dirname,"../index.html"):join(__dirname,path.slice(6));
    const data=readFileSync(target);
    response.writeHead(200,{"Content-Type":types[extname(target)]});
    response.end(data);
  } catch(error) {json({error:error.message},400)}
});
const sockets=new WebSocketServer({noServer:true,maxPayload:limit});
server.on("upgrade",(request,socket,head)=>{
  if(request.headers.host!==host || request.headers.origin!==origin) return socket.destroy();
  const url=new URL(request.url,origin);
  const name=url.searchParams.get("board");
  if(url.pathname!=="/live" || !valid(name)) return socket.destroy();
  sockets.handleUpgrade(request,socket,head,client=>{
    const room=rooms.get(name) || new Set();
    rooms.set(name,room);
    room.add(client);
    const sync=target=>{
      try {send(target,{type:"init",scene:read(name),writer:target===editor(name),boards:list()})}
      catch(error){send(target,{type:"error",error:`工程无法读取，已停止写入。${error.message}`})}
    };
    sync(client);
    client.on("error",()=>client.terminate());
    client.on("close",()=>{
      const first=editor(name)===client;
      room.delete(client);
      for (const [id,task] of pending) if(task.client===client) finish(id,{error:"画布已断开，请重读工程"});
      if (!room.size) rooms.delete(name);
      else if (first) sync(editor(name));
    });
    client.on("message",raw=>{
      if (editor(name)!==client) return;
      let message;
      try {
        message=JSON.parse(raw);
        const {scene,id,result,svg}=message;
        if(id && pending.get(id)?.client!==client) return;
        if(scene) {
          if(!Array.isArray(scene.elements) || scene.type!=="excalidraw") throw Error("工程数据无效");
          save(filePath(name),JSON.stringify(scene));
          for(const other of room) if(other!==client) send(other,{type:"mirror",scene});
          send(client,{type:"saved",seq:message.seq});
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
        send(client,{type:"error",error:error.message});
      }
    });
  });
});
server.listen(port,"127.0.0.1",()=>console.log(`Local Canvas ${origin}`));
