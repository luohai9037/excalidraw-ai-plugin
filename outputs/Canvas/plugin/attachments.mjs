import {createHash,randomUUID} from "node:crypto";
import {lstatSync,mkdirSync,readFileSync,readdirSync,renameSync,unlinkSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {setTimeout as wait} from "node:timers/promises";

const reference=/^[0-9a-f]{24}$/;
const routing=/^[0-9a-f]{12}$/;
const surface=/^[0-9a-f-]{36}$/;
const limit=4*1024*1024;
const digest=text=>createHash("sha256").update(text).digest("hex");
const status=path=>lstatSync(path,{throwIfNoEntry:false});
const identifier=value=>typeof value==="string"&&value.length>0&&value.length<=512;
const invalid=()=>Error("本机选区记录异常，请重新选中并加入对话");

function validTarget(target) {
  if(target===null) return true;
  if(!Array.isArray(target)||target.length!==5) return false;
  const [type,seed,labelId,labelSeed,baseline]=target;
  if(typeof type!=="string"||!/^[a-zA-Z]{1,40}$/.test(type)||!Number.isSafeInteger(seed)||
    !(labelId===null&&labelSeed===null||identifier(labelId)&&Number.isSafeInteger(labelSeed))) return false;
  if(typeof baseline!=="string"||baseline.length>4096) return false;
  let fields;
  try {fields=JSON.parse(baseline)} catch {return false}
  return Array.isArray(fields)&&fields.length===6&&typeof fields[2]==="boolean"&&
    (fields[3]===null||fields[3]===labelId)&&[0,1,4,5].every(index=>fields[index]===null||Number.isSafeInteger(fields[index]));
}

function validate(record,ref) {
  if(!record) throw invalid();
  const {selectionRef,ids,targets}=record;
  if(selectionRef!==ref||!Array.isArray(ids)||!ids.length||!ids.every(identifier)||
     new Set(ids).size!==ids.length||!Array.isArray(targets)||targets.length!==ids.length||
     !targets.every(validTarget)) throw invalid();
  return {selectionRef,ids,targets};
}

export function attachmentStore(folder,board) {
  if(typeof board!=="string"||!/^[\p{L}\p{N}_-]{1,64}$/u.test(board)) throw invalid();
  const root=join(folder,".attachments");
  const directory=join(root,board);
  function ready(create=false) {
    for(const path of [root,directory]) {
      if(create) mkdirSync(path,{recursive:true,mode:0o700});
      const info=status(path);
      if(!info) return false;
      if(!info.isDirectory()) throw invalid();
    }
    return true;
  }
  function load(name) {
    const path=join(directory,name);
    const info=status(path);
    if(!info) return;
    if(!info.isFile()||info.size>limit) throw invalid();
    let payload;
    try {payload=JSON.parse(readFileSync(path,"utf8"))} catch {throw invalid()}
    const {body,checksum}=payload??{};
    if(body?.board!==board||body.format!==1||digest(JSON.stringify(body))!==checksum||
      !routing.test(body.route)||!surface.test(body.surfaceId)) throw invalid();
    return body;
  }
  async function withLock(update) {
    ready(true);
    const path=join(directory,".lock");
    for(let attempt=0;;attempt++) {
      try {
        writeFileSync(path,"",{flag:"wx",mode:0o600});
        break;
      } catch(error) {
        if(error.code!=="EEXIST"||attempt>=80) throw Error("选区记录正忙，请稍后重读");
        const info=status(path);
        if(info?.isFile()&&Date.now()-info.mtimeMs>60000) {
          try {unlinkSync(path)} catch {}
        }
        await wait(15);
      }
    }
    try {return update()}
    finally {unlinkSync(path)}
  }
  function list(pattern) {
    return readdirSync(directory,{withFileTypes:true}).filter(entry=>entry.isFile()&&pattern.test(entry.name))
      .map(({name})=>{
        const info=status(join(directory,name));
        return {name,size:info?.size??0,time:info?.mtimeMs??0};
      }).sort((first,second)=>second.time-first.time);
  }
  function store(name,owner,record) {
    const {route,surfaceId}=owner;
    if(!routing.test(route)||!surface.test(surfaceId)) throw invalid();
    const body={format:1,board,route,surfaceId,record};
    const data=JSON.stringify({body,checksum:digest(JSON.stringify(body))});
    if(Buffer.byteLength(data)>limit) throw Error("选区过大，本次仅在当前面板保留");
    const path=join(directory,name);
    const existing=status(path);
    if(existing&&!existing.isFile()) throw invalid();
    const temp=join(directory,`${randomUUID()}.tmp`);
    writeFileSync(temp,data,{mode:0o600,flag:"wx"});
    try {renameSync(temp,path)}
    finally {if(status(temp)) unlinkSync(temp)}
    let bytes=Buffer.byteLength(data),count=1;
    const pattern=record?/^[a-f0-9]{24}\.json$/:/^[a-f0-9]{12}\.panel$/;
    for(const item of list(pattern)) {
      if(item.name===name) continue;
      bytes+=item.size;
      if(++count>(record?64:16)||bytes>16*1024*1024) {
        try {unlinkSync(join(directory,item.name))}
        catch(error) {if(error.code!=="ENOENT") throw error}
      }
    }
  }
  function get(ref) {
    if(!reference.test(ref)) throw invalid();
    if(!ready()) return;
    const body=load(`${ref}.json`);
    if(body) return {...body,record:validate(body.record,ref)};
  }
  function saveLocked(owner,value,prior) {
    const ref=value.selectionRef;
    const current=get(ref);
    const record=validate(value,ref);
    if(prior&&!current) throw invalid();
    if(current) {
      const previous=current.record;
      if(current.route!==owner.route&&current.route!==prior?.route||
         current.route===owner.route&&current.surfaceId!==owner.surfaceId||
         JSON.stringify(previous.ids)!==JSON.stringify(record.ids)) throw invalid();
      for(const [index,before] of previous.targets.entries()) {
        const next=record.targets[index];
        if(!before&&next||before&&next&&(before[0]!==next[0]||before[1]!==next[1]||
           before[2]&&(before[2]!==next[2]||before[3]!==next[3])||before[4]!==next[4])) throw invalid();
      }
      if(current.route===owner.route&&JSON.stringify(previous.targets)===JSON.stringify(record.targets)) return;
    }
    store(`${ref}.json`,owner,record);
  }
  function register(owner,removed=[],reset=false) {
    if(!routing.test(owner.route)||!surface.test(owner.surfaceId)||!Array.isArray(removed)) throw invalid();
    if(removed.length||reset) {
      const lost=new Map();
      for(const [id,type,seed,labelId,labelSeed] of removed) {
        const keys=lost.get(id)??[];
        keys.push({type,seed,labelId,labelSeed});
        lost.set(id,keys);
      }
      for(const {name} of list(/^[a-f0-9]{24}\.json$/)) {
        const current=get(name.slice(0,24));
        if(!current) continue;
        const {record}=current;
        let changed=false;
        for(const [index,target] of record.targets.entries()) {
          if(!target) continue;
          if(reset||lost.get(record.ids[index])?.some(item=>item.type===target[0]&&item.seed===target[1]&&
              (!target[2]||item.labelId===target[2]&&item.labelSeed===target[3]))) {
            record.targets[index]=null;
            changed=true;
          }
        }
        if(changed) store(name,current,record);
      }
    }
    store(`${owner.route}.panel`,owner);
  }
  return {
    get,
    save(owner,value,prior) {return withLock(()=>saveLocked(owner,value,prior))},
    register(owner,removed,reset) {return withLock(()=>register(owner,removed,reset))},
    panels() {
      if(!ready()) return [];
      return list(/^[a-f0-9]{12}\.panel$/).flatMap(({name})=>{
        try {
          const panel=load(name);
          return panel&&name===`${panel.route}.panel`?[panel]:[];
        } catch {return []}
      });
    }
  };
}
