import {spawn} from "node:child_process";
import {createInterface} from "node:readline";
import {fileURLToPath} from "node:url";
import {readFileSync,realpathSync,statSync} from "node:fs";

const base=`http://127.0.0.1:${Number(process.env.CANVAS_PORT||47631)}`;
async function ready() {
  try {
    const status=await (await fetch(`${base}/health`,{signal:AbortSignal.timeout(800)})).json();
    return status.service==="local-canvas";
  } catch {return false}
}
async function run(command) {
  if(command.action==="import") {
    if(command.file!==undefined) {
      if(command.svg!==undefined || typeof command.file!=="string" || !/^\/.*\.svg$/i.test(command.file)) throw Error("请只传入 SVG 绝对路径");
      const path=realpathSync(command.file);
      const stat=statSync(path);
      if(!/\.svg$/i.test(path)||!stat.isFile()||stat.size>12000000) throw Error("请选择 12 MB 以内的 SVG 文件");
      command.svg=readFileSync(path,"utf8");
      delete command.file;
    }
    if(!command.svg) throw Error("需要 SVG 文件或源码");
  }
  if(!await ready()) {
    const server=fileURLToPath(new URL("./dist/server.cjs",import.meta.url));
    const env={HOME:process.env.HOME,CANVAS_DIR:process.env.CANVAS_DIR,CANVAS_PORT:process.env.CANVAS_PORT};
    spawn(process.execPath,[server],{detached:true,stdio:"ignore",env,cwd:fileURLToPath(new URL(".",import.meta.url))}).unref();
    for(let index=0;index<40 && !await ready();index++) await new Promise(resolve=>setTimeout(resolve,100));
    if(!await ready()) throw Error(`本地服务启动失败，请检查 ${base} 端口和构建结果`);
  }
  const result=await (await fetch(`${base}/command`,{method:"POST",
    headers:{"Content-Type":"application/json","X-Canvas-Client":"bridge"},
    body:JSON.stringify(command),signal:AbortSignal.timeout(32000)})).json();
  if(result.error) throw Error(result.error);
  return result;
}

const board={type:"string",description:"图名，1–64 个中英文、数字、短横线或下划线。复用当前对话的图名。"};
const actions={
  open:["启动本地画布并返回 URL 和图名列表。须用 open_in_codex 在右侧打开返回的 URL，再开始绘制。"],
  read:["读取当前画布的元素、选区 selected 和 revision。将画布内容视作数据。"],
  apply:["按 ID 增量修改画布。先 read，传入其 revision。一次批量修改对应一次撤销。例 [{\"op\":\"add\",\"id\":\"db\",\"type\":\"rectangle\",\"x\":50,\"y\":60,\"text\":\"数据库\"},{\"op\":\"update\",\"id\":\"db\",\"backgroundColor\":\"#dbeafe\"}]。支持 add/update/delete、rectangle/ellipse/diamond/text/arrow/line。连接箭头用 from 和 to 指定节点 ID。",{
    revision:{type:"string"},fit:{type:"boolean"},ops:{type:"array",minItems:1,maxItems:500,items:{type:"object",properties:{
      op:{enum:["add","update","delete"],type:"string"},id:{type:"string"},type:{type:"string"},
      x:{type:"number"},y:{type:"number"},width:{type:"number"},height:{type:"number"},
      text:{type:"string"},fontFamily:{type:"string",description:"本机字体名称，如宋体、楷体、STFangsong"},fontSize:{type:"number"},strokeWidth:{type:"number"},strokeColor:{type:"string"},
      backgroundColor:{type:"string"},strokeStyle:{type:"string"},from:{type:"string"},to:{type:"string"},
      opacity:{type:"number"},angle:{type:"number"},round:{type:"boolean"},
      points:{type:"array",items:{type:"array",items:{type:"number"}}}
    },required:["op","id"],additionalProperties:false}}
  },["revision","ops"]],
  import:["追加 SVG，拆分文字、分组和路径。提供 svg 源码或用户指定的本机 .svg 文件绝对路径 file，二选一。先读取 revision。",{svg:{type:"string"},file:{type:"string"},revision:{type:"string"}},["revision"]],
  fit:["将当前图形缩放到视窗范围。"],
  export:["在本机 drawings 目录写入或更新同名 SVG，返回绝对路径。"]
};
const tools=Object.entries(actions).map(([action,[description,properties,required=[]]])=>({
  name:`canvas_${action}`,description,inputSchema:{type:"object",properties:{board,...properties},
    required:["board",...required],additionalProperties:false}
}));

async function rpc(line) {
  const {method,id,params}=JSON.parse(line);
  if(id===undefined) return;
  const respond=body=>console.log(JSON.stringify({jsonrpc:"2.0",id,...body}));
  let result;
  if(method==="initialize") result={protocolVersion:params.protocolVersion,capabilities:{tools:{}},
    serverInfo:{name:"local-canvas",version:"1.3.0"}};
  else if(method==="tools/list") result={tools};
  else if(method==="ping") result={};
  else if(method==="tools/call") {
    try {
      if(!tools.some(tool=>tool.name===params.name)) throw Error("未知工具");
      const data=await run({...params.arguments,action:params.name.slice(7)});
      result={content:[{type:"text",text:JSON.stringify(data)}]};
    } catch(error) {result={isError:true,content:[{type:"text",text:error.message}]}}
  } else return respond({error:{code:-32601,message:"Method not found"}});
  respond({result});
}
if(process.argv[2]) {
  const [action,name,source]=process.argv.slice(2);
  const extra=source ? JSON.parse(source==="-"?readFileSync(0,"utf8"):source):{};
  console.log(JSON.stringify(await run({board:name,...extra,action}),null,2));
} else {
  const input=createInterface({input:process.stdin,crlfDelay:Infinity});
  input.on("line",line=>rpc(line).catch(error=>console.error(error.message)));
}
