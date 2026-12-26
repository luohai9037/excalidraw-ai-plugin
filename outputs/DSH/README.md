# DeepSeek Harness 本地版

## Mac 桌面版

双击桌面上的 `DeepSeek Harness.app`，或从「应用程序」启动。无需打开终端。进入会话后打开右侧栏，在开始页选择「SVG 画布」。如果已有标签，点击加号打开开始页。点击画布空白处按 `⌘V` 粘贴 SVG，或拖入文件。双击文字修改，按 `Esc` 结束。显示「已保存」后可用 `⌘Q` 退出。

桌面版 `0.3.0-rc.5` 使用 `dsh-plugin-canvas-1.3.1.tgz`，插件监听 `127.0.0.1:47633`，工程默认在 `~/.dsh/canvas/drawings/`。保留安装包供重新安装使用。两版各自保存工程与模型配置，通过导出和导入 SVG 交换图。AI 绘图需要在桌面版登录或配置模型，使用标准模式。

如需在同版本 Mac 上重新安装插件，先启动应用一次并按 `⌘Q` 退出。在 `outputs` 目录运行以下命令，然后重新启动应用。

```sh
"/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh" plugin --profile desktop add ./dsh-plugin-canvas-1.3.1.tgz
```

## 独立 Web 版

本目录已安装官方 npm 包 `@deepseek-ai/dsh` 0.3.0-rc.4、macOS Apple 芯片版 Node.js 24.24.0 和本地 SVG 画布插件 1.3.0。启动器将配置放在当前目录的 `data/` 内，保留系统 Node 环境以及 Codex 的画布和设置。

### 启动

1. 在 Finder 双击 `启动.command`，保持终端运行。浏览器会打开本地 DSH。启动时终端显示的登录地址含临时凭据，请勿分享。
2. 初次使用点击「继续」。要让 AI 绘图，可在 DSH 里登录 DeepSeek 或配置模型。只用画布时，选「添加 API Key」再选「稍后配置」即可，无需填写密钥。
3. 在会话右上角打开右侧边栏，选择「SVG 画布」。若侧栏已有其他标签，点击加号进入开始页。点画布空白处，按 `⌘V` 粘贴 SVG，或从 Finder 拖入文件。可用上级目录的 `山海字谱-多字体拖拽测试.svg` 试用。
4. 双击文字编辑，按 `Esc` 结束。单击文字可在底部选择本机字体。等到「已保存」后，可在终端按 `Ctrl+C` 停止服务。

## 让模型绘图

在配置好模型的标准模式会话里试试这句话。

> 调用 canvas_open 打开「集群」，读取版本后画三个 K3s 节点，文字用宋体，最后适应画布。

选中一个图形后可以继续说「把当前选中的节点改成浅蓝色，保留位置」。模型可使用的工具和调用示例见 `dsh-plugin-canvas/README.md`。

## Web 版文件与维护

- `./dsh --version` 查看版本。`./dsh web --host 127.0.0.1 --port 3080` 等同于启动器的主要命令。此目录没有改动全局命令搜索路径。
- `data/canvas/drawings/` 保存工程与导出的 SVG，第一次启动插件时创建。不同图名分开保存，同名导出会覆盖。若需和 Codex 交换图，使用「导出 SVG」后在另一端重新导入。
- `data/` 可能含本地会话和登录信息，请勿分享。单独分发插件时只需上级目录中的 `dsh-plugin-canvas-1.3.0.tgz`。
- DSH 使用本机 `3080` 端口，画布使用 `47632`。请只启动一个实例。若端口占用，先检查原终端是否仍在运行。
- Web 配置链接了 `dsh-plugin-canvas/`，移动整个目录后可在本目录执行 `./dsh plugin --profile web add ./dsh-plugin-canvas` 更新链接。插件管理需要 pnpm，本机已有该命令。
