import {readFile,readdir,writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {join} from "node:path";

export async function notices(builds) {
  const packages=new Set();
  for(const build of builds) {
    for(const path of Object.keys(build.metafile.inputs)) {
      const directory=path.match(/^.*node_modules\/(?:@[^/]+\/)?[^/]+(?=\/)/)?.[0];
      if(directory) packages.add(directory);
    }
  }
  const sections=["Bundled software and font notices. See also the legal comments in editor.js and server.cjs."];
  let radix=false;
  for(const directory of [...packages].sort()) {
    const info=JSON.parse(await readFile(join(directory,"package.json")));
    const file=(await readdir(directory)).find(name=>/^licen[cs]e(?:\.md|\.txt|-MIT)?$/i.test(name));
    sections.push(`${info.name} ${info.version} (${info.license||"see license text"})`);
    if(info.name==="@excalidraw/excalidraw") {
      if(info.version!=="0.18.1") throw Error("请更新 Excalidraw 许可来源");
      const source="https://raw.githubusercontent.com/excalidraw/excalidraw/a2ec2889babf7d2295469c6d90ebe77fae57df84/LICENSE";
      const cache="plugin/dist/EXCALIDRAW-LICENSE.txt";
      const text=await readFile(cache,"utf8").catch(()=>execFileSync("curl",["-fsSL","--max-time","30",source],{encoding:"utf8"}));
      if(createHash("sha256").update(text).digest("hex")!=="1352d204fdb90d5e482c13139d848bc2c9300a9a7de358a0a558a23e72d0d8be") throw Error("Excalidraw 许可校验失败");
      await writeFile(cache,text);
      const fonts=await readdir(join(directory,"dist/prod/fonts"));
      sections.push(source,text,`Font assets from the upstream distribution (unchanged): ${fonts.join(", ")}. See individual font metadata and https://github.com/excalidraw/excalidraw/tree/v0.18.1/packages/excalidraw/fonts`);
    } else if(file) sections.push(await readFile(join(directory,file),"utf8"));
    else if(info.name==="fastdom") sections.push((await readFile(join(directory,"README.md"),"utf8")).split("## License").at(-1));
    else if(info.name.startsWith("@radix-ui/")) radix=true;
    else throw Error(`缺少许可文件 ${info.name}`);
  }
  if(radix) {
    const source="https://raw.githubusercontent.com/radix-ui/primitives/main/LICENSE";
    const cache="plugin/dist/RADIX-LICENSE.txt";
    const text=await readFile(cache,"utf8").catch(()=>execFileSync("curl",["-fsSL","--max-time","30",source],{encoding:"utf8"}));
    if(createHash("sha256").update(text).digest("hex")!=="0e80a2d229d2fd4fc7e8636142ec5d0ff0bc031f14c15b682e2ac01dfd5b5138") throw Error("Radix 许可校验失败");
    await writeFile(cache,text);
    sections.push("@radix-ui/*",source,text);
  }
  await writeFile("plugin/dist/THIRD-PARTY.txt",sections.join("\n\n")+"\n");
}
