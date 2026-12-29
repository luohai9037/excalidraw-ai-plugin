# excalidraw-ai-plugin

在 Codex 或 DeepSeek Harness 右侧用 Excalidraw 画图。直接在对话中生成一张图，或拖入、粘贴 SVG。双击文字就能改，选中图形后也可以继续用对话修改。

**DeepSeek Harness Desktop 0.4.0-rc.1** 请下载 [桌面插件 2.2.0](https://github.com/luohai9037/excalidraw-ai-plugin/releases/download/deepseek-harness-v2.2.0/Canvas-DSH-Desktop.tgz)，保留 `.tgz`，无需解压。其他环境见[安装画布插件](#安装画布插件)。

打开「插件 → 我的 → 添加插件 → 安装第三方插件」，在「包名或地址」填写下载文件的本机绝对路径。核对来源和版本后点「安装」，按提示重启，在会话右栏点「＋ → SVG 画布」。菜单路径依据宿主源码，完整桌面安装流程尚未实测。

## 先试一次

1. 在 Codex 说「新建一张咖啡海报，标价 28 元」。空画布会直接显示并保存首图。新画布默认显示网格。
2. 在 Codex 原生面板选中价格，点带加号的对话气泡「加入对话」。即使点了空白处或选中别的图形，附件仍指向原来的价格。在「咖啡海报 · 1 项」旁输入「改成 22 元」。画布会保留已有文字，不会自动发送。
3. 在 Codex 说「把这几个标题换成宋体，再统一成墨绿色」。同一批改动直接保存，按一次 `⌘Z` 整批撤销。追加 SVG 和组件也直接生效。删除会先预览，其他操作可以说「先预览」。DeepSeek Harness 的对话写入仍默认先预览。

点图名 →「复制本机链接」，在同一台电脑的浏览器打开。Codex 右栏和浏览器可以同时编辑同一张图，选区和视角各自独立。作品默认保存在 `~/.local-canvas/drawings/`。不同对象的修改会自动合并，无法合并的手动修改会另存一份带「冲突」的工程。DSH 画布用「在此编辑」切换窗口。

顶栏「…」或 `⌘/Ctrl + Shift + K` 可搜索命令、恢复跟随或开启对话修改预览。Codex 会在当前浏览器来源记住预览偏好。布局、配色和字体的本地预览在「属性 → 样式预览」。组件库含 30 个可编辑图标和 3 套架构模板。

支持会话入口的客户端可从当前会话右上角「＋」打开「本地画布」。只有一个已保存的工程时面板会直接打开它。多个工程时点图名切换。仅打开画布不会创建工程文件。也可以用[快捷文件](outputs/Canvas/README.md#本地运行和维护)打开指定的已保存工程。

看到「关联」说明当前使用内置网页。点击会标记本窗口的选区，方便在当前对话里说「把这些改成墨绿色」。只有支持草稿或选区附件的原生面板才显示「加入对话」。

## 安装画布插件

在 [GitHub 发行页](https://github.com/luohai9037/excalidraw-ai-plugin/releases/tag/deepseek-harness-v2.2.0) 选择对应的安装包。本次更新 Desktop，Codex 2.4.9 和 Web 2.1.0 沿用原发行包。合集内的 Codex 插件和 Web 插件也沿用原构建。

| 使用环境 | 选一个文件 | 怎么用 |
| --- | --- | --- |
| DSH Desktop 0.4.0-rc.1 或 0.3.0-rc.5，插件 2.2.0 | [Canvas-DSH-Desktop.tgz](https://github.com/luohai9037/excalidraw-ai-plugin/releases/download/deepseek-harness-v2.2.0/Canvas-DSH-Desktop.tgz) | 通过桌面插件管理器填写压缩包的绝对路径。0.3.0-rc.5 从「插件 → 已安装 → 添加插件」进入，尚待实机验证 |
| Apple 芯片 Mac 合集 | [Canvas-Mac-arm64.zip](https://github.com/luohai9037/excalidraw-ai-plugin/releases/download/deepseek-harness-v2.2.0/Canvas-Mac-arm64.zip) | 完整解压，双击 `安装画布.command`。输入 2 安装 Desktop 2.2.0，输入 3 安装 Web，直接回车安装 Codex |
| Codex 插件 2.4.9，已有 Node.js 22.12+ | [Canvas-Codex.zip](https://github.com/luohai9037/excalidraw-ai-plugin/releases/download/deepseek-harness-v2.2.0/Canvas-Codex.zip) | 完整解压，在解压目录运行 `node install.mjs` |
| DSH Web 0.3.0-rc.4，插件 2.1.0 | [Canvas-DSH-Web.tgz](https://github.com/luohai9037/excalidraw-ai-plugin/releases/download/deepseek-harness-v2.2.0/Canvas-DSH-Web.tgz) | 保留压缩包，在文件所在目录运行 `dsh plugin --profile web add "$PWD/Canvas-DSH-Web.tgz"`。本轮未重测 Web |

在「图名 → 版本与兼容性」查看桌面插件的[验证范围](outputs/DSH/README.md)。0.4.0-rc.1 已在 Apple 芯片 Mac 用宿主模块隔离验证本地包识别、加载、右栏注册和 10 个工具。0.3.0-rc.5 保留安装目标，已核对上游接口并模拟右栏。两版的实际安装、真实会话和模型对话均未验证。其他桌面版本未纳入本包。旧合集中的 Desktop 插件 2.1.0 仅声明 0.3.0-rc.5。

使用安装器或命令行前请保存作品并退出目标宿主。桌面版先启动一次。Mac 合集带 Node.js，仍需自己安装对应宿主。Codex 必须支持 `codex plugin`。DSH Web 需要 `dsh` 和 `pnpm` 在 PATH 内，rc.4 声明的 Node.js 范围为 `^24.22.3 || >=26.13.1`，本项目测试用 Node.js 24。DSH 插件管理器可能需要联网解析依赖。尚未验证 Windows 和 Linux 安装。

```sh
"/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh" plugin --profile desktop add "$PWD/Canvas-DSH-Desktop.tgz"
```

Mac 合集的启动脚本未做 Apple 公证。请从可信来源取得文件并核对 `SHA256SUMS`。遇到系统拦截时停止并核实来源，勿关闭系统安全保护。解压后请保留目录结构和隐藏文件。通过安装器安装成功后，插件运行不依赖下载目录。直接用 DSH 命令安装时请保留原 `.tgz`。

## 第一次打开

- 在当前 Codex 会话说「打开右侧画布，我要粘贴 SVG」。也可以使用会话里的「本地画布」入口。若只能打开本机网页，仍可手动编辑和关联选区。
- 桌面版重新打开应用。Web 版运行 `dsh web --host 127.0.0.1 --port 3080`。在会话右侧栏点加号，选择「SVG 画布」。仅手动编辑可在初始化时选择稍后配置模型。
- 拖入 SVG，双击一段文字修改，按 `Esc` 结束编辑。源文件保持原样。只有路径轮廓或位图的文字无法直接改字。缺少对应字体时会使用替代字体。
- 配置模型后可说「新建一张订单流程图，用宋体标注下单、付款、发货」，再手动框选一组图形，说「把选中的节点对齐」。AI 读取的元素与文字可能进入模型上下文。

## 保存、隐私和升级

Codex 会自动保存修改。未保存、正在重连或只读时，画布底部会显示文字提示。

Codex 的工程在 `~/.local-canvas/drawings/`，DSH 的工程在 `$DSH_HOME/canvas/drawings/`，默认 `~/.dsh/canvas/drawings/`。不要让多个宿主同时编辑同一目录内的同名工程。导出的 SVG 含工程数据，分享前请检查内容。

在 Codex 原生面板中，选中标题点「加入对话」，再选价格点一次。你可以先在画布上改字、调色或移动标题，再说「第一组改成墨绿，第二组改成 22 元」。每组记住点按钮时的图形，对话读取它们的最新内容。取消高亮、改选和对话写入都不会用掉附件。等到提示已加入、作品保存完成后，刷新或重新打开同一工程，仍可在原对话中说「把刚才第一组再放大一点」。

锁定时仍能读取，解锁后再改。图形被删除或替换时，对话能读到该组剩余图形，暂停整组写入。恢复历史、发生同步冲突或本机索引已失效时，请重新加入受影响的组。每张图最多保留 64 组本机索引。网页「关联」和普通复制只跟随当前选区。

断线恢复时，插件核对最后一次保存回执与磁盘版本。如有外部程序改写文件或断线后一直提示未保存，请从画布菜单另存工程后再刷新。文字支持范围和接口参数见 `outputs/Canvas/README.md`。

从图名菜单进入「版本历史」手动留存版本。对话写入、接受预览和恢复旧版本之前，若已有工程，画布会保存旧文件的快照。在 `drawings/.versions/图名/` 内每张图最多保留 12 份，合计不超过 64 MiB。重要作品请另行备份。收藏、本地组件和外观存于当前浏览器及当前画布服务来源，换端口、切换宿主或清空站点数据后可能看不到。

再次运行同一宿主的安装器即可更新。已打开的画布在保存后重新打开即可加载新界面。若旧会话的菜单显示「未能显示 本地画布」，在原对话说「打开右侧画布」即可尝试从插件工具打开。若提示「关联暂未保存到本机」，保持面板开启并发送带附件的消息，插件可在读取时保存关联。完全退出并重新进入 Codex 后再打开画布，可让旧会话加载新版接口。若提示服务版本不兼容，请先保存画布，关闭对应的旧服务，再打开插件。

从旧版迁移前请备份原工程目录。旧版 Codex 可在两端都关闭时将原 `drawings/` 中的 `.excalidraw` 复制到新目录，跳过同名文件。停用旧版同名画布插件，避免工具冲突。DSH 请沿用原 `DSH_HOME`，先移除手动安装的旧插件。如果 Web 和 Desktop 使用不同目录，请在运行安装器及宿主时始终使用各自的目录。

在解压目录使用下面的命令。Mac 合集也可将 `node install.mjs` 换成 `./安装画布.command`。将 `codex` 换成 `web` 或 `desktop` 检查对应的合集安装。卸载保留工程，已启动的 Codex 后台服务需要单独停止或重启电脑。独立安装的 DSH 插件可在宿主插件管理中移除 `dsh-plugin-canvas`。

```sh
node install.mjs codex --check
node install.mjs codex --uninstall
```

## 从源码制作安装包

开发者可用 [Canvas-Source.zip](https://github.com/luohai9037/excalidraw-ai-plugin/releases/download/deepseek-harness-v2.2.0/Canvas-Source.zip) 或 GitHub 的 Source code 归档。源码含隐藏清单、锁文件、构建与验证脚本和多字体测试样例。源码中的 `work/安装画布.command` 需要随 Mac 合集打包后使用。

在仓库根目录执行，使用 Node.js 24、npm、curl 和 zip。首次构建需要联网下载锁定的依赖及两份按 SHA-256 校验的上游许可文本。安装包只包含白名单内的文件。制作 Mac 合集还需 Python 3 的 zipfile 模块来保留中文文件名，在 Apple 芯片 Mac 上将 `CANVAS_NODE_HOME` 指向含官方签名 `bin/node` 和 `LICENSE` 的 macOS arm64 Node.js 24 发行目录。省略该变量只生成独立包。安装和使用时无需 Python。

```sh
npm ci --prefix outputs/Canvas
node work/release.mjs
cd release && shasum -a 256 -c SHA256SUMS
```

如需同时生成源码包，将构建命令换成 `node work/release.mjs --source`，需要 Python 3。只分发本轮 `SHA256SUMS` 中列出的文件。不要直接压缩开发目录，它可能含有测试数据、本地工程和开发依赖。

如果 `release/` 已有受信任的 `Canvas-Codex.zip`、`Canvas-DSH-Web.tgz` 和同一发行版的 `SHA256SUMS`，用 `node work/release.mjs --desktop-only --source` 只更新桌面包。该命令需要 Python 3，会校验并复用 Codex 和 Web 归档。设置 `CANVAS_NODE_HOME` 时，合集也使用原 Codex 插件和 Web 包，更新桌面包、安装器和文档。

如果已有受信任的 DSH Desktop 2.2.0、Web 2.1.0 归档和对应 `SHA256SUMS`，可用 `node work/release.mjs --codex-only --source` 只更新 Codex。全新源码目录请使用完整构建命令。完整重编译会使用当前共享源码，构建标识可能与复用的旧版 Codex 不同。

完整构建后回到仓库根目录运行 `node work/verify-install.mjs` 验证 Codex 安装和卸载。该脚本会对照当前源码检查 Codex 构建标识，仅适用于本次重新编译的 Codex 包。`node work/verify.mjs` 验证 SVG、字体和剪贴板，`node work/verify-studio.mjs` 验证选区、预览、撤销、图层、历史、组件和窄屏。界面测试使用 Mac 快捷键及 Chrome。追加 `--screenshots` 到交互测试命令可在 `work/tmp-studio-*` 保留测试画面与样例工程。

运行 `node work/verify-panel.mjs`，用本机画布和模拟宿主检查多组附件、手改后重读、刷新、换窗、服务重启、旧版本拒写、快捷文件、草稿续写、拒绝、超时与跨窗口保护。真实客户端需另行验证。保留一段未发送的文字，在同一原生面板分两次选中不同图形并点「加入对话」。手改第一组后取消高亮，核对原文和两个附件，移除其中一个再加一次，确认会话未切换且没有发出消息。仅收到请求回执时还需核实输入框里的实际显示。

运行 `node work/verify-sync.mjs` 检查多窗口合并、冲突副本和磁盘保护。运行 `node work/verify-quality.mjs` 测试排版避让。用 `node work/verify-flow.mjs --baseline=/旧版目录/plugin` 对比 2.1.0 与本版的首图、选区、批量编辑、追加 SVG、主动预览和并发保护。脚本统计固定样例的强制确认次数，不调用模型。

只构建桌面包时依次运行 `node outputs/Canvas/build.mjs` 和 `node work/build-desktop.mjs`。已有 Mac 桌面宿主和 Chrome 时，运行 `node work/verify-dsh-compat.mjs release/Canvas-DSH-Desktop.tgz` 在临时目录验证该宿主的加载、工具和编辑器，不注册插件。测试边界见 `outputs/DSH/README.md`。

以下集成脚本会在独立测试配置中安装插件。Web 另需在 `outputs/DSH` 下提供 `@deepseek-ai/dsh` 和 `@deepseek-ai/dsh-tools` 两个 `0.3.0-rc.4` 包、pnpm 与 Chrome，再运行 `node work/verify-dsh.mjs`。Mac 桌面端的完整流程脚本为 `node work/verify-desktop.mjs`。有 Mac 合集时，`node work/verify-install.mjs --dsh` 可连测三个宿主。请避免占用 47639、47732、47733 和 3180 端口。

源码中的 `outputs/Canvas/README.md` 和 `outputs/DSH/README.md` 说明了导入范围、工具参数及自定义路径。归档内 `plugin/dist/THIRD-PARTY.txt` 或 `dist/THIRD-PARTY.txt` 列出第三方组件和字体来源。Mac 合集另含 `runtime/LICENSE`。
