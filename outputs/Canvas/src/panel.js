export const canvasOrigin=new URL(import.meta.url).origin;
const contextKey="openai/modelContext";
const capability=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const compatibleServers=__CANVAS_COMPATIBLE_SERVERS__;

export async function browserConnection() {
  if(compatibleServers.length&&parent===window&&location.origin===canvasOrigin) {
    try {
      const response=await fetch("/health",{redirect:"error",signal:AbortSignal.timeout(1200)});
      const status=await response.json();
      if(status.service==="local-canvas"&&status.host==="codex"&&
          compatibleServers.some(server=>status.version===server.version&&status.build===server.build)) return {build:status.build};
    } catch {}
  }
  return {build:__CANVAS_BUILD__};
}

export function connectPanel() {
  const entry=document.getElementById("canvas-panel");
  if(parent===window||!entry) return null;
  return entry.connection??=initializePanel();
}

function contextGroups(request) {
  const seen=new Map();
  let batch;
  function reset() {
    batch={active:new Map(),queued:new Set(),tail:Promise.resolve()};
  }
  reset();
  function remember(updateId,entries) {
    if(typeof updateId!=="string"||!updateId.trim()) return;
    seen.set(updateId,new Set(entries.keys()));
    if(seen.size>128) seen.delete(seen.keys().next().value);
  }
  function changed(value) {
    if(value===null) return reset();
    const prior=seen.get(value?.updateId);
    if(!Array.isArray(value?.content)) return prior?undefined:reset();
    const texts=new Set(value.content.filter(block=>block?.type==="text"&&typeof block.text==="string").map(block=>block.text.trim()));
    const retain=entries=>new Map([...entries].filter(([key,block])=>
      prior&&!prior.has(key)||texts.has(block.text.trim())));
    if(!prior) remember(value.updateId,batch.pending??batch.active);
    batch.active=retain(batch.active);
    if(batch.pending) batch.pending=retain(batch.pending);
    if(!(batch.pending??batch.active).size) reset();
  }
  function forget(key) {
    batch.active.delete(key);
    batch.pending?.delete(key);
    batch.queued.delete(key);
  }
  function append(key,block,available) {
    const current=batch;
    current.queued.add(key);
    const cancelled=()=>new DOMException("当前附件已移除","AbortError");
    const task=current.tail.then(async()=>{
      if(current!==batch||!current.queued.has(key)||!available(key)) throw cancelled();
      const next=new Map([...current.active].filter(([id])=>available(id)));
      next.set(key,block);
      current.pending=next;
      const result=await request("ui/update-model-context",{content:[...next.values()]});
      const updateId=result._meta?.[contextKey]?.updateId;
      if(typeof updateId!=="string"||!updateId.trim()) throw new DOMException("缺少引用回执","DataError");
      remember(updateId,next);
      if(current!==batch||!current.pending.has(key)||!available(key)) throw cancelled();
      current.active=current.pending;
      return {groups:current.active.size};
    }).finally(()=>{
      current.queued.delete(key);
      current.pending=null;
    });
    current.tail=task.catch(()=>{});
    return task;
  }
  return {append,changed,forget,reset,has:key=>batch.active.has(key)||batch.queued.has(key)};
}

async function initializePanel() {
  const pending=new Map();
  let hostOrigin;
  let groups;
  let receiveTool;
  let earlyResult;
  const tool=new Promise(resolve=>{receiveTool=resolve});
  function acceptTool(params) {
    if(params?.isError) return receiveTool(null);
    let data=params?.structuredContent;
    if(!data?.board||!(data.panelSurfaceId||data.surfaceId)) {
      try {data=JSON.parse(params.content[0].text)}
      catch {return}
    }
    const surfaceId=data?.panelSurfaceId??data?.surfaceId;
    if(typeof data?.board==="string"&&/^[\p{L}\p{N}_-]{1,64}$/u.test(data.board)&&
      typeof surfaceId==="string"&&/^[0-9a-f-]{36}$/.test(surfaceId)) receiveTool({board:data.board,surfaceId});
  }
  function post(packet) {
    parent.postMessage({jsonrpc:"2.0",...packet},hostOrigin&&hostOrigin!=="null"?hostOrigin:"*");
  }
  function request(method,params) {
    return new Promise((resolve,reject)=>{
      const id=crypto.randomUUID();
      const timer=setTimeout(()=>{
        pending.delete(id);
        reject(new DOMException("未收到面板回执","TimeoutError"));
      },5000);
      pending.set(id,{resolve,reject,timer});
      post({id,method,params});
    });
  }
  window.addEventListener("message",event=>{
    if(event.source!==parent||hostOrigin!==undefined&&event.origin!==hostOrigin) return;
    const packet=event.data;
    if(packet?.jsonrpc!=="2.0") return;
    if(packet.method==="ui/notifications/host-context-changed"&&hostOrigin!==undefined) {
      if(Object.hasOwn(packet.params??{},contextKey)) groups?.changed(packet.params[contextKey]);
      return;
    }
    if(packet.method==="ui/notifications/tool-result") {
      if(hostOrigin===undefined) earlyResult={origin:event.origin,params:packet.params};
      else acceptTool(packet.params);
      return;
    }
    const task=pending.get(packet.id);
    if(!task||packet.method!==undefined) return;
    clearTimeout(task.timer);
    pending.delete(packet.id);
    const result=packet.result;
    if(packet.error||!result||typeof result!=="object"||Array.isArray(result)||result.isError||
        result.ok===false||result.accepted===false||result.success===false) {
      task.reject(Error("面板请求未被接受"));
      return;
    }
    hostOrigin=event.origin;
    task.resolve(result);
  });
  const {hostCapabilities:capabilities}=await request("ui/initialize",{
    protocolVersion:"2025-11-21",appInfo:{name:"local-canvas",version:__CANVAS_VERSION__},
    appCapabilities:{availableDisplayModes:["fullscreen","inline"]}
  });
  post({method:"ui/notifications/initialized",params:{}});
  if(earlyResult&&earlyResult.origin===hostOrigin) acceptTool(earlyResult.params);
  earlyResult=undefined;
  const startupTimer=setTimeout(()=>receiveTool(null),10000);
  const opened=await tool;
  clearTimeout(startupTimer);
  if(!opened) throw Error("画布面板未取得当前会话的窗口");
  const {board,surfaceId}=opened;
  const extensions=capabilities?.experimental;
  const context=capability(capabilities?.updateModelContext?.text)&&capability(extensions?.[contextKey]);
  const messaging=extensions?.["openai/message"];
  const draft=capability(capabilities?.message?.text)&&capability(messaging)&&
    (capability(messaging.draft)||(!context&&Object.keys(messaging).length===0));
  const selectionAction=draft?"draft":context?"context":"clipboard";
  if(selectionAction==="context") groups=contextGroups(request);
  return {
    board,surfaceId,selectionAction,groups,panelVersion:__CANVAS_VERSION__,
    async access(name,surface) {
      const uri=`canvas://panel/${surface}/${encodeURIComponent(name)}`;
      const result=await request("resources/read",{uri});
      const resource=result.contents?.find(item=>item.uri===uri);
      const access=JSON.parse(resource.text);
      if(access.origin!==canvasOrigin||!(access.build===__CANVAS_BUILD__||compatibleServers.some(server=>access.build===server.build))||
          !/^[a-f0-9-]{36}$/.test(access.ticket)) throw Error("请重新打开本地画布面板");
      return {build:access.build,bridgeVersion:access.bridgeVersion,protocols:["canvas-v1",access.ticket]};
    },
    async receipt(name,surface,ref) {
      const uri=`canvas://selection/${surface}/${encodeURIComponent(name)}/${ref}`;
      const result=await request("resources/read",{uri});
      const resource=result.contents?.find(item=>item.uri===uri);
      return JSON.parse(resource.text).persisted===true;
    },
    async append(text,title,selectionRef,available) {
      const content=[{type:"text",text,annotations:{audience:["user","assistant"]},
        _meta:{"openai/title":title,"openai/group":{title},"openai/description":"保留这组图形，读取时跟随手动修改"}}];
      if(groups) return groups.append(selectionRef,content[0],available);
      if(!draft) throw Error("当前面板不支持追加草稿");
      return request("ui/message",{role:"user",content,_meta:{"openai/message":{target:"active",send:false}}});
    }
  };
}
