import {homedir} from "node:os";
import {resolve} from "node:path";
import {createCanvas} from "./server.mjs";

const folder=resolve(process.env.CANVAS_DIR||resolve(homedir(),".local-canvas","drawings"));
const port=Number(process.env.CANVAS_PORT||47631);
const canvas=createCanvas(folder,port);
canvas.server.listen(port,"127.0.0.1",()=>console.log(`Local Canvas http://127.0.0.1:${port}`));
