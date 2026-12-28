import {buildService,pack} from "./build-dsh.mjs";

await buildService();
await pack("desktop");
