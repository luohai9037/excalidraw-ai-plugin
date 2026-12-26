import {execFileSync} from "node:child_process";
import {cp, mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";

const output = fileURLToPath(new URL("../outputs/", import.meta.url));
const source = join(output, "DSH/dsh-plugin-canvas");
const desktop = await mkdtemp(join(tmpdir(), "dsh-canvas-"));
const runtime = "0.3.0-rc.5";
const port = 47633;

async function adapt(file, replacements) {
  const target = join(desktop, file);
  let text = await readFile(target, "utf8");
  for (const [pattern, expected, replacement] of replacements) {
    if (text.split(pattern).length !== expected + 1) throw Error(`${file} 中的 ${pattern} 已变更`);
    text = text.replaceAll(pattern, replacement);
  }
  await writeFile(target, text);
}

try {
  const manifest = JSON.parse(await readFile(join(source, "package.json"), "utf8"));
  for (const file of manifest.files) {
    await cp(join(source, file), join(desktop, file), {recursive:true});
  }
  manifest.version = "1.3.1";
  manifest.engines.dsh = runtime;
  manifest.peerDependencies["@deepseek-ai/dsh-tools"] = runtime;
  manifest.description = "DeepSeek Harness 桌面版右侧栏的本地 SVG 画布";
  await writeFile(join(desktop, "package.json"), JSON.stringify(manifest, null, 2) + "\n");
  await adapt("client.js", [["47632", 1, String(port)]]);
  await adapt("dist/server.cjs", [[" Codex ", 1, " DeepSeek Harness "]]);
  await adapt("index.js", [
    ["47632", 2, String(port)],
    ["http://127.0.0.1:3080", 1, "dsh-app://app"]
  ]);
  const manual = await readFile(join(source, "README.md"), "utf8");
  const section = manual.indexOf("## 编辑与导出");
  if (section < 0) throw Error("找不到画布操作说明");
  await writeFile(join(desktop, "README.md"), `# SVG 画布 · DeepSeek Harness Desktop

适配 Mac 桌面版 ${runtime}。首次启动应用后按 ⌘Q 完全退出，在安装包所在目录运行

\`\`\`sh
"/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh" plugin --profile desktop add ./dsh-plugin-canvas-${manifest.version}.tgz
\`\`\`

重新启动应用，打开右侧栏，选择「SVG 画布」。仅监听本机 127.0.0.1 的 ${port} 端口。默认在 ~/.dsh/canvas/drawings/ 保存工程。

${manual.slice(section)}`);
  execFileSync("npm", ["pack", "--ignore-scripts", "--silent", "--pack-destination", output],
    {cwd:desktop, stdio:"inherit"});
} finally {
  await rm(desktop, {recursive:true, force:true});
}
