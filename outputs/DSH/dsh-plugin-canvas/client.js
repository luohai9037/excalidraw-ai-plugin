window.__ModuleLoader__.load({
  id:"dsh-plugin-canvas",
  factory:require=>{
    const React=require("react");
    const origin="http://127.0.0.1:47632";
    const id="dsh-plugin-canvas";
    const kind="svg-canvas";
    function Canvas({useTabInfo,sessionId}) {
      const {tab}=useTabInfo();
      const storageKey=`canvas.board.${sessionId}`;
      const board=tab.navigation.params?.board||localStorage.getItem(storageKey)||"画布";
      React.useEffect(()=>{localStorage.setItem(storageKey,board)},[storageKey,board]);
      return React.createElement("iframe",{
        title:"SVG 画布",src:`${origin}/?board=${encodeURIComponent(board)}`,
        allow:"clipboard-read; clipboard-write",style:{display:"block",border:0,width:"100%",height:"100%"}
      });
    }
    function apply(ctx) {
      ctx.effect(()=>ctx.sidebarRightTabs.register({
        id,kind,keepMounted:true,title:()=>"SVG 画布",
        guide:[{id:"svg",order:20,title:()=>"SVG 画布",description:()=>"粘贴 SVG，双击改字，和 AI 一起绘图"}]
      }));
      ctx.effect(()=>ctx.slots.inject("sidebar.right.pane.tab",()=>ctx.slots.register({
        name:"sidebar.right.pane.tab",key:id
      },Canvas)));
      ctx.effect(()=>{
        const stream=new EventSource(`${origin}/panel`);
        stream.onmessage=event=>{
          const {session,board}=JSON.parse(event.data);
          if(session===ctx.sidebarRight.mounted.getSnapshot())
            ctx.sidebarRight.openTab(kind,{params:{board}});
        };
        return ()=>stream.close();
      });
    }
    return {inject:["slots","sidebarRight","sidebarRightTabs"],apply};
  }
});
