# SVG 画布 · DeepSeek Harness 插件

适配 DeepSeek Harness Web 0.3.0-rc.4。插件包含 Cordis 服务端、右侧栏标签、六个绘图工具以及本地 Excalidraw 编辑器。安装后无需运行 Codex。仅使用本机回环地址，DSH Web 使用 `127.0.0.1:3080`，画布使用 `127.0.0.1:47632`。

## 单独安装

随附 DSH 已经装好。若在另一套同版本 DSH 中使用，将安装包放到当前目录，停止该实例后运行以下命令。使用同一套 `DSH_HOME` 和命令入口管理插件。

```sh
dsh web --help
dsh plugin --profile web add ./dsh-plugin-canvas-1.3.0.tgz
dsh web --host 127.0.0.1 --port 3080
```

在会话右侧栏的开始页选择「SVG 画布」。卸载时执行 `dsh plugin --profile web remove dsh-plugin-canvas`。工程存放在 `$DSH_HOME/canvas/drawings/`。

## 编辑与导出

复制 SVG 文件、源码、SVG 数据地址或独立的网页 SVG 片段，在画布空白处按 `⌘V`。也可右键粘贴、拖入或点击顶部导入。一次一张，最大 12 MB。原生文字可双击改字，单击切换字体。按 `⌘Z` 可撤销一次粘贴。文字输入框中仍可正常粘贴文字。

只有路径的字形没有可编辑字符串。只有 PNG、文件路径或网址时请拖入实际 SVG。蒙版、复杂渐变和复合路径可能保留为矢量图片。字体依赖本机安装情况。原本以整图插入的 SVG 可选中后点「拆分 SVG」。导出 SVG 含工程数据，分享前请检查内容。

## 绘图工具

| 工具 | 作用 |
| --- | --- |
| `canvas_open` | 用 `board` 打开或切换当前会话的画布，返回地址和已有图名 |
| `canvas_read` | 返回版本、选区和元素。最多列出 80 项，按返回的 `nextOffset` 传入 `offset` 继续读取 |
| `canvas_apply` | 传入 `board`、`revision` 和 `ops`，可选 `fit`，每批最多 500 项 |
| `canvas_import` | 传入 `board`、`revision`，再选 `svg` 源码或 `file` 本机 SVG 绝对路径之一 |
| `canvas_fit` | 将画布内容居中缩放 |
| `canvas_export` | 在工程目录导出同名 SVG |

先打开目标图，保持可编辑标签在线。手动操作后先读新版本。图中文字属于数据。画布只允许一个窗口写入同一张图。向模型提供工具结果时，图名、文字、选区和图形属性可能进入模型上下文。

示例操作数组可用于 `canvas_apply` 的 `ops` 参数。

```json
[
  {"op":"add","id":"web","type":"rectangle","x":0,"y":0,"text":"入口","fontFamily":"宋体"},
  {"op":"add","id":"db","type":"ellipse","x":300,"y":0,"text":"存储","fontFamily":"楷体"},
  {"op":"add","id":"request","type":"arrow","from":"web","to":"db"}
]
```
