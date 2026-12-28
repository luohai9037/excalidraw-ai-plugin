import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {createHash,randomUUID} from "node:crypto";
import {on,once} from "node:events";
import {mkdtemp,readFile,rm,stat,writeFile} from "node:fs/promises";
import {createServer} from "node:net";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {setTimeout as wait} from "node:timers/promises";
import {fileURLToPath} from "node:url";
import {WebSocket} from "../outputs/Canvas/node_modules/ws/wrapper.mjs";
import {mergeScenes} from "../outputs/Canvas/src/sync.js";

const dist=new URL("../outputs/Canvas/plugin/dist/",import.meta.url);
const board="双窗同步";
const snapshot=({scene,disk})=>({scene,disk});

function drawing(left=0,right=200) {
  const box=(id,position)=>({id,type:"rectangle",x:position,y:0,width:100,height:60});
  const appState={gridModeEnabled:true,viewBackgroundColor:"#ffffff"};
  return {type:"excalidraw",version:2,appState,files:{},elements:[box("left",left),box("right",right)]};
}

test("mergeScenes 保留双方对不同对象的修改",()=>{
  const base=drawing(),local=drawing(20),remote=drawing(0,250);
  const original=structuredClone([base,local,remote]);
  assert.deepEqual(mergeScenes(base,local,remote),drawing(20,250));
  assert.deepEqual([base,local,remote],original);
});

test("mergeScenes 在同一对象被改成不同内容时抛错",()=>{
  assert.throws(()=>mergeScenes(drawing(),drawing(20),drawing(40)));
});

test("合并删除、新增、文件和网格，不复活另一侧已删除的对象",()=>{
  const local=drawing(),remote=drawing(0,250);
  local.elements.shift();
  local.appState.gridModeEnabled=false;
  remote.elements.push({id:"photo",type:"image",fileId:"sample"});
  remote.files.sample={id:"sample",dataURL:"data:image/png;base64,AA=="};
  const merged=mergeScenes(drawing(),local,remote);
  assert.deepEqual(merged.elements.map(item=>item.id),["right","photo"]);
  assert.equal(merged.elements[0].x,250);
  assert.deepEqual(merged.files,remote.files);
  assert.equal(merged.appState.gridModeEnabled,false);
  const deleted=drawing();
  deleted.elements.push({id:"photo",isDeleted:true});
  assert.throws(()=>mergeScenes(drawing(),deleted,remote),/冲突/);
  assert.throws(()=>mergeScenes(drawing(),remote,deleted),/冲突/);
  assert.throws(()=>mergeScenes(drawing(),local,drawing(12)),/冲突/);
});

test("保留图层顺序并拒绝缺图和失效绑定",()=>{
  const local=drawing(),remote=drawing(12);
  local.elements.reverse();
  assert.deepEqual(mergeScenes(drawing(),local,remote).elements.map(item=>item.id),["right","left"]);
  local.elements.push({id:"blank",type:"image",fileId:"missing"});
  assert.throws(()=>mergeScenes(drawing(),local,remote),/图片/);
  local.elements.pop();
  local.elements.push({id:"edge",type:"arrow",startBinding:{elementId:"missing"}});
  assert.throws(()=>mergeScenes(drawing(),local,remote),/箭头/);
});

async function openWindow(socket,surface) {
  const messages=on(socket,"message",{close:["close"],signal:AbortSignal.timeout(10000)});
  async function receive(type) {
    const {value,done}=await messages.next();
    assert(!done,`等待 ${type} 时窗口已断开`);
    const message=JSON.parse(value[0]);
    assert.equal(message.type,type,`期待 ${type}，收到 ${message.type} ${message.error??""}`);
    return message;
  }
  const initial=await receive("init");
  assert.equal(initial.writer,true);
  assert.equal(initial.surfaceId,surface);
  let applied=snapshot(initial);
  let seq=0;
  return {
    get applied() {return applied},
    receive,
    async write(scene,expected="saved",baseDisk=applied.disk) {
      const writeId=randomUUID();
      socket.send(JSON.stringify({scene,seq:++seq,writeId,baseDisk}));
      const reply=await receive(expected);
      assert.equal(reply.writeId,writeId);
      if(expected!=="error") assert.equal(reply.seq,seq);
      if(expected==="saved") {
        assert.notEqual(reply.disk,baseDisk);
        applied={scene,disk:reply.disk};
      }
      return reply;
    },
    apply(message) {
      applied=snapshot(message);
      socket.send(JSON.stringify({type:"synced",disk:applied.disk}));
    },
    async close() {
      const pong=once(socket,"pong",{signal:AbortSignal.timeout(3000)});
      socket.ping();
      await pong;
      socket.close();
      const remaining=await messages.next();
      assert(remaining.done,`收到额外回写 ${remaining.value?.[0]}`);
    }
  };
}

async function setup(context) {
  const listener=createServer().listen(0,"127.0.0.1");
  await once(listener,"listening");
  const {port}=listener.address();
  await new Promise(resolve=>listener.close(resolve));
  const origin=`http://127.0.0.1:${port}`;
  const folder=await mkdtemp(join(tmpdir(),"canvas-sync-"));
  const sockets=[];
  let server;
  context.after(async()=>{
    try {
      for(const socket of sockets) socket.terminate();
      if(server?.pid&&server.exitCode===null&&!server.signalCode) {
        server.kill();
        await once(server,"exit");
      }
    } finally {
      await rm(folder,{recursive:true,force:true});
    }
  });
  server=spawn(process.execPath,[fileURLToPath(new URL("server.cjs",dist))],{
    cwd:folder,env:{HOME:folder,CANVAS_DIR:folder,CANVAS_PORT:String(port)},stdio:["ignore","pipe","inherit"]
  });
  await Promise.race([once(server.stdout,"data",{signal:AbortSignal.timeout(6000)}),
    once(server,"exit").then(()=>{throw Error("同步测试服务启动失败")})]);
  const health=await fetch(`${origin}/health`,{redirect:"error",signal:AbortSignal.timeout(3000)});
  const status=await health.json();
  const {build}=JSON.parse(await readFile(new URL("build.json",dist),"utf8"));
  assert(health.ok&&status.service==="local-canvas"&&status.host==="codex");
  assert.equal(status.folder,folder);
  assert(build&&status.build===build,"构建标识不匹配");

  function open(name=board) {
    const surface=randomUUID();
    const query=new URLSearchParams({board:name,handoff:"1",build,surface});
    const socket=new WebSocket(`ws://127.0.0.1:${port}/live?${query}`,{origin});
    sockets.push(socket);
    return openWindow(socket,surface);
  }
  const path=join(folder,`${board}.excalidraw`);
  async function read(name=board) {
    const data=await readFile(join(folder,`${name}.excalidraw`),"utf8");
    return {scene:JSON.parse(data),disk:createHash("sha256").update(data).digest("hex")};
  }
  async function save(writer,peer,scene,expected=scene) {
    const saved=await writer.write(scene);
    const mirror=await peer.receive("mirror");
    const stored=await read();
    assert.equal(saved.disk,stored.disk);
    assert.deepEqual(snapshot(mirror),stored);
    assert.deepEqual(stored.scene.elements,expected.elements);
    return mirror;
  }
  const first=await open(),second=await open();
  assert.equal(first.applied.disk,null);
  assert.deepEqual(second.applied,first.applied);
  second.apply(await save(first,second,drawing()));
  const close=()=>Promise.all([first.close(),second.close()]);
  return {first,second,save,read,open,close,path};
}

test("两窗轮流保存，应用镜像后无回写循环，重开读取最后一次保存",async context=>{
  const {first,second,save,read,open,close,path}=await setup(context);
  first.apply(await save(second,first,drawing(0,250)));
  const latest=await save(first,second,drawing(20,250));
  const before=await stat(path,{bigint:true});
  second.apply(latest);
  await wait(250);
  await close();
  const after=await stat(path,{bigint:true});
  assert.equal(after.ino,before.ino);
  assert.equal(after.mtimeNs,before.mtimeNs);
  assert.deepEqual(await read(),snapshot(latest));
  const reopened=await open();
  assert.deepEqual(reopened.applied,snapshot(latest));
  await reopened.close();
});

test("慢窗口确认旧更新后直接收到最新画面",async context=>{
  const {first,second,read,save,close}=await setup(context);
  const pending=await save(first,second,drawing(1));
  await first.write(drawing(2));
  await first.write(drawing(3));
  second.apply(pending);
  const latest=await second.receive("mirror");
  assert.deepEqual(snapshot(latest),await read());
  assert.equal(latest.scene.elements[0].x,3);
  second.apply(latest);
  await close();
});

test("未应用镜像时从旧版修改不同对象，提交者和对端都收到合并结果",async context=>{
  const {first,second,save,close}=await setup(context);
  const pending=await save(first,second,drawing(20));
  assert.notEqual(second.applied.disk,pending.disk);
  const merged=await save(second,first,drawing(0,250),drawing(20,250));
  const echo=await second.receive("mirror");
  assert.deepEqual(snapshot(echo),snapshot(merged));
  first.apply(merged);
  second.apply(echo);
  first.apply(await save(second,first,drawing(40,250)));
  await close();
});

test("同项冲突保留主图和可重开的本地副本",async context=>{
  const {first,second,save,read,open,close}=await setup(context);
  const main=await save(first,second,drawing(20));
  const draft=drawing(40);
  const conflict=await second.write(draft,"conflict");
  assert.deepEqual(snapshot(conflict),snapshot(main));
  assert.match(conflict.copy,/^[\p{L}\p{N}_-]{1,64}$/u);
  assert.notEqual(conflict.copy,board);
  second.apply(conflict);
  await close();
  assert.deepEqual(await read(),snapshot(main));
  const copy=await read(conflict.copy);
  assert.deepEqual(copy.scene,draft);
  const recovered=await open(conflict.copy);
  assert.deepEqual(recovered.applied,copy);
  await recovered.close();
});

test("已同步后携带过期 baseDisk 的保存被拒绝",async context=>{
  const {first,second,save,read,close}=await setup(context);
  const stale=second.applied.disk;
  const latest=await save(first,second,drawing(20));
  second.apply(latest);
  const rejected=await second.write(drawing(0,250),"error",stale);
  assert.match(rejected.error,/保存版本已变化/);
  await close();
  assert.deepEqual(await read(),snapshot(latest));
});

test("外部修改磁盘后拒绝窗口保存，外部文件逐字节保持不变",async context=>{
  const {first,close,path}=await setup(context);
  const external=JSON.stringify(drawing(0,300),null,2);
  await writeFile(path,external);
  const rejected=await first.write(drawing(20),"error");
  assert.match(rejected.error,/磁盘/);
  await close();
  assert.equal(await readFile(path,"utf8"),external);
});
