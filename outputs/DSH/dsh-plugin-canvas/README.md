# SVG 画布 2.1.0

按宿主版本选择安装包，保留压缩包作为本地安装源。

| 宿主 | 插件文件 | 画布端口 |
| --- | --- | --- |
| DSH Web 0.3.0-rc.4 | `Canvas-DSH-Web.tgz` | 47732 |
| DSH Desktop 0.3.0-rc.5 | `Canvas-DSH-Desktop.tgz` | 47733 |

打开「插件 → 添加插件 → 安装第三方插件」，填写压缩包的本机绝对路径。也可退出宿主后在下载目录使用对应的命令。

```sh
dsh plugin --profile web add ./Canvas-DSH-Web.tgz
```

```sh
"/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh" plugin --profile desktop add ./Canvas-DSH-Desktop.tgz
```

桌面版要先启动一次再完全退出。Web 版在安装和运行时使用同一个 `DSH_HOME`，用 `dsh web --host 127.0.0.1 --port 3080` 启动，从 `127.0.0.1` 访问。改用其他本机端口时，将 `CANVAS_WEB_ORIGIN` 设为一致的 `http://127.0.0.1:端口号`。

打开会话右侧栏，点加号选择「SVG 画布」。粘贴或拖入一张 SVG，双击原生文字修改，按 Esc 后悬停在图名旁的锁上确认「已保存」。路径化文字不能直接改字。字体取自本机。Web rc.4 需要 pnpm 和符合 `^24.22.3 || >=26.13.1` 的 Node.js。

新画布默认显示网格。用「图层」定位和锁定对象，切到「文字」批量替换或更换字体。框选多个节点可在浮动工具栏排版和连线。「属性 → 样式预览」可预览布局、字体和配色。组件库含 30 个图标和三套模板，支持拖放、收藏及保存原生图形选区。个人组件和收藏保存在当前宿主的浏览器站点数据。按 `⌘/Ctrl + Shift + K` 搜索更多操作。

选中节点，在宿主对话里直接提出修改要求。「… → 在对话中引用选区」可把图名和选区填入空白草稿，已有草稿保留，由你发送。通过对话改图、插入组件或导入 SVG 默认先预览。收到 `preview.pending=true` 后要等用户确认或放弃，再重新读取。确认后默认跟随修改区域，手动平移或缩放会暂停跟随。「…」中可恢复跟随或临时关闭预览。手动编辑直接生效。

点图名 →「复制本机链接」，在本机浏览器打开后点闭锁「在此编辑」切换编辑窗口。原窗口同步显示已保存内容。切换前请先完成当前编辑和预览。点开锁可临时锁定本窗口，暂停手动和对话修改。`canvas_read` 返回 `editingLocked=true` 时，点击锁解锁后再读取。刷新或交接后临时锁定解除。

本地工程位于 `$DSH_HOME/canvas/drawings/`，未指定时使用 `~/.dsh/canvas/drawings/`。两个实例同时运行时请分开 `DSH_HOME`，避免同时覆盖同名画布。卸载时在插件管理器中移除 `dsh-plugin-canvas`，保留工程目录。

在图名菜单点「版本历史」可手动保存和恢复。AI 写入、接受预览和恢复旧版本之前，已有工程会保存在 `drawings/.versions/图名/`，每张图限 12 份、共 64 MiB。

配置模型后可在标准模式说「打开画布，画三个服务节点，标注用宋体」。可用工具为 `canvas_open`、`canvas_read`、`canvas_locate`、`canvas_apply`、`canvas_preview`、`canvas_library`、`canvas_insert`、`canvas_import`、`canvas_fit` 和 `canvas_export`。写入前读取当前版本，每页最多 80 项，按 `nextOffset` 分页。定位会改变选区。只改选区时读、预览和批量应用都用 `selectedOnly=true`。导入时传入 SVG 或本机文件绝对路径，最多 12 MB。导出会覆盖同名 SVG，文件内包含工程数据。AI 工具读取的文字和选区可能进入模型上下文。
