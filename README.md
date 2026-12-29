# Excalidraw 画布

在 **Codex** 或 **DeepSeek Harness** 的会话右侧编辑 SVG。拖入或粘贴 SVG，双击文字就能改。也可以框选图形，在对话里说「把选中的三个框排成一行」。

## 下载安装

**Apple 芯片 Mac** 可直接[下载合集][mac]。退出目标应用，解压后双击 `安装画布.command`，选 `1` 装 Codex 插件、`2` 装 DeepSeek Harness 桌面插件、`3` 装 Web 插件。

如果想单独安装，按使用环境选一个包即可。

| 使用环境 | 插件下载 | 安装方法 |
| --- | --- | --- |
| Codex | [2.4.9 · ZIP][codex] | 解压后在目录中运行 `node install.mjs`，需要 Node.js 22.12+ |
| DeepSeek Harness Desktop `0.4.0-rc.1` | [2.2.0 · TGZ][desktop] | 打开「插件 → 我的 → 添加插件 → 安装第三方插件」，填入 `.tgz` 的本机绝对路径，无需解压 |
| DeepSeek Harness Web `0.3.0-rc.4` | [2.1.0 · TGZ][web] | 在下载目录运行 `dsh plugin --profile web add "$PWD/Canvas-DSH-Web.tgz"` |

## 打开画布

- **Codex** 直接说「打开右侧画布」。选中图形后，点「加入对话」引用选区。
- **DeepSeek Harness** 在会话右栏点「＋ → SVG 画布」。对话修改默认先预览，确认后生效。

[Codex 使用指南](outputs/Canvas/README.md) · [DeepSeek Harness 使用指南](outputs/DSH/README.md) · [全部下载与校验值][release]

<details>
<summary>兼容性与安装要求</summary>

- 桌面插件 2.2.0 的安装目标为 `0.4.0-rc.1` 和 `0.3.0-rc.5`。前者已在 Apple 芯片 Mac 用宿主模块验证加载、右栏注册和 10 个工具。后者已核对源码并模拟导航，待旧宿主实测，安装入口为「插件 → 已安装 → 添加插件」。
- 两版均未实测完整桌面安装、真实会话输入和模型对话。Web 版沿用原包，本轮未重测。详见[兼容性说明](outputs/DSH/README.md#兼容性依据与复测)。
- Mac 合集自带 Node.js，需先安装对应应用。桌面版先启动一次再退出。Codex 需支持 `codex plugin`。安装脚本未经 Apple 公证，请核对 `SHA256SUMS`，勿关闭系统安全保护。
- Web 版需要 `dsh`、`pnpm` 和符合 `^24.22.3 || >=26.13.1` 的 Node.js。安装后运行 `dsh web --host 127.0.0.1 --port 3080`。直接安装的 `.tgz` 请保留在原位置。

</details>

<details>
<summary>编辑、备份与升级</summary>

- 已转成路径或位图的文字无法直接改字。字体取自本机。Codex 内置网页显示「关联」时，可在当前对话中引用选区。
- 工程默认保存在 `~/.local-canvas/drawings/`（Codex）或 `~/.dsh/canvas/drawings/`（DeepSeek Harness）。升级前先备份并沿用原安装方式。自定义 `DSH_HOME` 时请沿用原目录。
- 使用 AI 改图时，读取的内容可能进入模型上下文。导出的 SVG 包含工程数据，分享前请检查。
- 在解压目录运行 `node install.mjs codex --check` 自检，换成 `--uninstall` 可卸载并保留工程。Mac 合集可用 `./安装画布.command` 替换 `node install.mjs`，目标可选 `codex`、`desktop` 或 `web`。单独安装的 DeepSeek Harness 插件请从插件管理器移除。

</details>

<details>
<summary>从源码构建与测试</summary>

使用[源码包][source]或仓库源码。准备 Node.js 24、npm、curl 和 zip，在仓库根目录运行以下命令。首次构建需要联网获取依赖和许可文本。

```sh
npm ci --prefix outputs/Canvas
node work/release.mjs
(cd release && shasum -a 256 -c SHA256SUMS)
```

- 加 `--source` 生成源码包。制作 Mac 合集需在 Apple 芯片 Mac 上将 `CANVAS_NODE_HOME` 指向含官方签名 `bin/node` 和 `LICENSE` 的 macOS arm64 Node.js 24 目录。两种操作均需 Python 3。
- `--desktop-only` 复用 Codex 和 Web 包，`--codex-only` 复用两个 DeepSeek Harness 包。需在 `release/` 放好受信任的对应归档及同一发行版的 `SHA256SUMS`。只分发本轮校验清单中的文件。
- `node work/verify.mjs` 检查 SVG、字体与粘贴，`node work/verify-sync.mjs` 检查多窗口同步，`node work/verify-panel.mjs` 检查模拟宿主中的选区引用。界面测试需要 Chrome。
- 在已安装桌面宿主和 Chrome 的 Mac 上运行 `node work/verify-dsh-compat.mjs release/Canvas-DSH-Desktop.tgz`，隔离验证加载与工具，不注册插件。完整构建后可用 `node work/verify-install.mjs` 在测试配置中验证 Codex 安装和卸载。

</details>

[mac]: https://github.com/luohai9037/excalidraw-ai-plugin/releases/download/deepseek-harness-v2.2.0/Canvas-Mac-arm64.zip
[codex]: https://github.com/luohai9037/excalidraw-ai-plugin/releases/download/deepseek-harness-v2.2.0/Canvas-Codex.zip
[desktop]: https://github.com/luohai9037/excalidraw-ai-plugin/releases/download/deepseek-harness-v2.2.0/Canvas-DSH-Desktop.tgz
[web]: https://github.com/luohai9037/excalidraw-ai-plugin/releases/download/deepseek-harness-v2.2.0/Canvas-DSH-Web.tgz
[release]: https://github.com/luohai9037/excalidraw-ai-plugin/releases/tag/deepseek-harness-v2.2.0
[source]: https://github.com/luohai9037/excalidraw-ai-plugin/releases/download/deepseek-harness-v2.2.0/Canvas-Source.zip
