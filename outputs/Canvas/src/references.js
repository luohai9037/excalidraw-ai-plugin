const shortId=()=>crypto.randomUUID().replaceAll("-","").slice(0,12);
const maxDrafts=64;

function indexTargets(elements) {
  const targets=new Map(),labels=new Map();
  for(const item of elements) {
    if(item.isDeleted) continue;
    if(item.containerId) labels.set(item.containerId,labels.has(item.containerId)?null:item);
    else targets.set(item.id,targets.has(item.id)?null:item);
  }
  for(const [id,item] of targets) {
    if(!item) continue;
    const label=labels.get(id);
    if(label===null) {
      targets.set(id,null);
      continue;
    }
    const locked=!!(item.locked||label?.locked);
    const version=JSON.stringify([item.version,item.versionNonce,locked,label?.id,label?.version,label?.versionNonce]);
    targets.set(id,{type:item.type,seed:item.seed,labelId:label?.id,labelSeed:label?.seed,version,locked});
  }
  return targets;
}

function replaced(previous,next) {
  return !next||next.type!==previous.type||next.seed!==previous.seed||
    previous.labelId&&(next.labelId!==previous.labelId||next.labelSeed!==previous.labelSeed);
}

function refreshScope(scope,targets) {
  for(const [index,id] of scope.ids.entries()) {
    const previous=scope.versions[index];
    if(!previous) continue;
    const next=targets.get(id);
    if(replaced(previous,next)) {
      scope.versions[index]=null;
      scope.missing.add(id);
    } else if(previous.version!==next.version) {
      scope.versions[index]=next;
    } else continue;
    scope.generation++;
  }
}

export function selectionStatus(scope) {
  const changedIds=[],lockedIds=[];
  for(const [index,target] of scope.versions.entries()) {
    if(!target) continue;
    if(target.version!==scope.original[index]) changedIds.push(scope.ids[index]);
    if(target.locked) lockedIds.push(scope.ids[index]);
  }
  return {originalCount:scope.count,changedIds,missingIds:[...scope.missing],lockedIds};
}

export function attachmentRecord(scope) {
  const targets=scope.versions.map((target,index)=>target&&[
    target.type,target.seed,target.labelId??null,target.labelSeed??null,scope.original[index]
  ]);
  return {selectionRef:scope.selectionRef,ids:scope.ids,targets};
}

export class DraftReferences {
  route=shortId();
  entries=new Map();
  removed=[];
  reset=0;

  observe(elements) {
    const targets=indexTargets(elements);
    if(this.previous) for(const [id,prior] of this.previous) {
      if(prior&&replaced(prior,targets.get(id)))
        this.removed.push([id,prior.type,prior.seed,prior.labelId,prior.labelSeed]);
    }
    this.previous=targets;
    this.refresh(elements,targets);
  }

  newRoute() {
    this.route=shortId();
  }

  refresh(elements,targets) {
    if(!this.entries.size) return;
    targets??=indexTargets(elements);
    for(const [key,scope] of this.entries) {
      refreshScope(scope,targets);
      if(!scope.attachment&&scope.generation) this.entries.delete(key);
    }
  }

  has(scope) {
    return this.entries.get(scope.selectionRef)===scope;
  }

  reserve(inContext) {
    if(this.entries.size<maxDrafts) return;
    const oldest=[...this.entries.values()].find(scope=>scope.requestStatus!=="pending"&&!inContext?.(scope.selectionRef));
    if(!oldest) throw Error("选区引用已满，请先移除一组或发送当前消息");
    this.entries.delete(oldest.selectionRef);
  }

  restore(record,elements,inContext) {
    const {ids,selectionRef,targets}=record;
    const existing=this.entries.get(selectionRef);
    if(existing) {
      if(!existing.attachment||existing.count!==ids.length||existing.ids.some((id,index)=>id!==ids[index]))
        throw Error("原选区与本机记录不符，请重新加入对话");
      for(const [index,target] of targets.entries()) {
        if(!target&&existing.versions[index]) {
          existing.missing.add(ids[index]);
          existing.versions[index]=null;
          existing.generation++;
        }
      }
      return existing;
    }
    const missing=new Set();
    const versions=targets.map((target,index)=>{
      if(!target) {
        missing.add(ids[index]);
        return null;
      }
      const [type,seed,labelId,labelSeed]=target;
      return {type,seed,labelId:labelId??undefined,labelSeed:labelSeed??undefined};
    });
    const scope={selectionRef,ids:Object.freeze([...ids]),count:ids.length,versions,missing,
      original:targets.map(target=>target?.[4]),generation:0,attachment:true,retained:true,restored:true,
      instance:shortId()};
    refreshScope(scope,indexTargets(elements));
    this.reserve(inContext);
    this.entries.set(selectionRef,scope);
    return scope;
  }

  capture(ids,elements,revision,attachment,inContext) {
    const targets=indexTargets(elements);
    this.refresh(elements,targets);
    const taken=new Set();
    for(const [key,scope] of this.entries) {
      if(scope.restored||scope.attachment!==attachment||scope.count!==ids.length) continue;
      if(attachment&&inContext&&!inContext(key)) continue;
      taken.add(scope.ordinal);
      if(scope.missing.size||ids.some((id,index)=>scope.ids[index]!==id)) continue;
      this.entries.delete(key);
      this.entries.set(key,scope);
      scope.revision=revision;
      return scope;
    }
    const versions=ids.map(id=>targets.get(id));
    if(versions.some(target=>!target)) throw Error("选区已变化，请重新点击");
    this.reserve(inContext);
    let selectionRef;
    do {selectionRef=this.route+shortId()} while(this.entries.has(selectionRef));
    let ordinal=1;
    while(taken.has(ordinal)) ordinal++;
    const scope={selectionRef,ids:Object.freeze(ids),count:ids.length,revision,versions,attachment,ordinal,
      original:versions.map(target=>target.version),missing:new Set(),generation:0};
    this.entries.set(selectionRef,scope);
    return scope;
  }
}
