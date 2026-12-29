window.__ModuleLoader__.load({
  id:"dsh-plugin-canvas",
  factory:require=>{
    const React=require("react");
    const desktop=location.protocol==="dsh-app:";
    const origin=`http://127.0.0.1:${desktop?47733:47732}`;
    const id="dsh-plugin-canvas";
    const kind="svg-canvas";
    const events=new EventTarget();
    const boards=new WeakMap();
    let disconnected=false;
    function subscribe(update) {
      events.addEventListener("change",update);
      return ()=>events.removeEventListener("change",update);
    }
    function setConnection(value) {
      disconnected=value;
      events.dispatchEvent(new Event("change"));
    }
    function CanvasIcon({size=22,className}) {
      return React.createElement("svg",{
        width:size,height:size,className,viewBox:"0 0 24 24",fill:"none",stroke:"currentColor",
        strokeWidth:1.65,strokeLinecap:"round",strokeLinejoin:"round","aria-hidden":true
      },
        React.createElement("rect",{x:2,y:3,width:20,height:16,rx:2.5}),
        React.createElement("path",{d:"M12 19v3M8 22h8M8.4 9.4l3.2 3.2"}),
        React.createElement("circle",{cx:7,cy:8,r:2}),
        React.createElement("circle",{cx:13,cy:14,r:2}),
        React.createElement("path",{strokeWidth:1.35,d:"M17.5 5.25Q17.9 7.6 20.25 8Q17.9 8.4 17.5 10.75Q17.1 8.4 14.75 8Q17.1 7.6 17.5 5.25Z"})
      );
    }
    function CanvasTitle({useTabInfo}) {
      const {tab}=useTabInfo();
      const board=React.useSyncExternalStore(subscribe,()=>boards.get(tab.signal)?.board);
      return React.createElement(React.Fragment,null,React.createElement(CanvasIcon,{size:16}),
        board&&board!=="画布"?`${tab.title} · ${board}`:tab.title);
    }
    function validBoard(board) {
      return typeof board==="string"&&/^[\p{L}\p{N}_-]{1,64}$/u.test(board);
    }
    function validDraft(text) {
      return typeof text==="string"&&text.length<=8192&&text.trim()!==""&&!/[\0\uE100-\uE11D\uFFFC]/u.test(text);
    }
    function savedBoard(storageKey) {
      try {
        const board=localStorage.getItem(storageKey);
        if(validBoard(board)) return board;
      } catch {}
      return "画布";
    }
    function sessionBridge(ctx,sessionId) {
      const currentBinding=()=>typeof ctx.sessions?.binding==="function"?ctx.sessions.binding(sessionId):undefined;
      let binding=currentBinding();
      const seen=new Set();
      const isCurrent=()=>typeof sessionId==="string"&&sessionId.length>0&&ctx.sidebarRight.mounted.getSnapshot()===sessionId;
      const canWrite=()=>{
        if(!isCurrent()) return false;
        const current=currentBinding();
        if(current?.sessionId!==sessionId) return false;
        binding??=current;
        return current===binding;
      };
      function requestDraft(requestId,text) {
        if(seen.has(requestId)||!validDraft(text)) return false;
        if(seen.size>=256) seen.delete(seen.values().next().value);
        seen.add(requestId);
        let applied=false;
        try {
          if(!canWrite()) return false;
          const input=binding.ctx.get("conversation")?.input;
          if(typeof input?.for!=="function"||typeof input.requestDraftInitialization!=="function") return false;
          const composer=input.for(binding.ctx);
          if(!composer?.canInsertReferences?.()||!canWrite()) return false;
          applied=input.requestDraftInitialization(binding,{prompt:text,whenDraftExists:"keep"})==="applied";
          if(applied&&canWrite()) composer.focus?.();
        } catch { return applied; }
        return applied;
      }
      return {isCurrent,requestDraft};
    }
    function Canvas({useTabInfo,sessionId,isCurrent,requestDraft}) {
      const offline=React.useSyncExternalStore(subscribe,()=>disconnected);
      const {tab}=useTabInfo();
      const {signal,visible,navigation}=tab;
      const {revision,params}=navigation;
      const requested=params?.board;
      const storageKey=`canvas.board.${sessionId}`;
      const iframe=React.useRef(null);
      const [source,setSource]=React.useState(null);
      React.useLayoutEffect(()=>{
        const active=()=>visible&&!signal.aborted&&isCurrent();
        function trackBoard(board) {
          const changed=boards.get(signal)?.board!==board;
          boards.set(signal,{revision,board});
          if(changed) events.dispatchEvent(new Event("change"));
        }
        if(active()) {
          const previous=boards.get(signal);
          const board=previous?.revision!==revision&&validBoard(requested)
            ?requested:previous?.board??savedBoard(storageKey);
          setSource(current=>current?.signal===signal&&previous?.board===board
            ?current:{signal,revision,board});
          trackBoard(board);
        }
        function receive(event) {
          if(!event.isTrusted||event.origin!==origin||!event.source||event.source!==iframe.current?.contentWindow) return;
          const message=event.data;
          if(!message||typeof message!=="object"||Array.isArray(message)) return;
          if(message.type==="canvas:board") {
            if(!active()||!validBoard(message.board)) return;
            trackBoard(message.board);
            try { localStorage.setItem(storageKey,message.board); } catch {}
            return;
          }
          const {id:requestId,text}=message;
          if(message.type!=="canvas:draft"||typeof requestId!=="string"||!/^[\w.:-]{1,128}$/.test(requestId)) return;
          const ok=active()&&requestDraft(requestId,text);
          event.source.postMessage({type:"canvas:draft-result",id:requestId,ok},origin);
        }
        window.addEventListener("message",receive);
        return ()=>window.removeEventListener("message",receive);
      },[signal,visible,revision,requested,storageKey,isCurrent,requestDraft]);
      return React.createElement("div",{style:{height:"100%",display:"flex",flexDirection:"column"}},
        offline&&React.createElement("div",{role:"alert",style:{padding:"8px 12px"}},
          desktop?"画布正在重连，请确认桌面插件已启用。":"画布正在重连，请检查插件状态和 DSH 的本机访问地址。"),
        source&&source.signal===signal&&React.createElement("iframe",{
          key:`${sessionId}:${tab.id}:${source.revision}`,ref:iframe,
          title:"SVG 画布",src:`${origin}/?board=${encodeURIComponent(source.board)}`,
          allow:"clipboard-read; clipboard-write",style:{display:"block",border:0,width:"100%",flex:1,minHeight:0}
        }));
    }
    function apply(ctx) {
      if(typeof ctx.effect!=="function"||typeof ctx.sidebarRightTabs?.register!=="function"||typeof ctx.sidebarRight?.mounted?.getSnapshot!=="function"||
        typeof ctx.slots?.register!=="function"||typeof ctx.slots?.inject!=="function")
        throw Error("SVG 画布需要 DSH 的会话右栏和标签插槽。");
      ctx.effect(()=>ctx.sidebarRightTabs.register({
        id,kind,keepMounted:true,title:()=>"SVG 画布",
        guide:[{id:"svg",order:20,icon:CanvasIcon,title:()=>"SVG 画布",description:()=>"粘贴 SVG，双击改字，和 AI 一起绘图"}]
      }));
      ctx.effect(()=>ctx.slots.inject("sidebar.right.pane.tab",()=>ctx.slots.register({
        name:"sidebar.right.pane.tab",key:id,inject:sessionId=>sessionBridge(ctx,sessionId)
      },Canvas)));
      ctx.effect(()=>ctx.slots.inject("sidebar.right.pane.tab.title",()=>ctx.slots.register({
        name:"sidebar.right.pane.tab.title",key:id
      },CanvasTitle)));
      ctx.effect(()=>{
        if(typeof ctx.sidebarRight.openTab!=="function"||typeof EventSource!=="function") return;
        const stream=new EventSource(`${origin}/panel`);
        stream.onopen=()=>setConnection(false);
        stream.onerror=()=>setConnection(true);
        stream.onmessage=event=>{
          let message;
          try { message=JSON.parse(event.data); } catch { return; }
          const {session,board}=message??{};
          if(typeof session==="string"&&session&&session===ctx.sidebarRight.mounted.getSnapshot()&&validBoard(board))
            ctx.sidebarRight.openTab(kind,{params:{board}});
        };
        return ()=>stream.close();
      });
    }
    return {inject:["slots","sidebarRight","sidebarRightTabs","sessions"],apply};
  }
});
