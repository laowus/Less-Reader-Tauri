# <div align='center'><img src="https://github.com/laowus/Less-Reader/blob/main/public/icon.png" width="100" height="100"><br/>简书 Less Reader</div>

一款基于 **Tauri 2 + Vue 3 + TypeScript** 开发的电子书阅读器。

> 本项目由 Electron 版 [Less-Reader](https://github.com/laowus/Less-Reader) 迁移重构而来，现已使用 Tauri 2（Rust）作为桌面框架。

支持格式：`epub`、`mobi`、`azw`、`azw3`、`fb2`、`fbz`、`cbz`、`txt`、`html`/`htm`、`pdf`。

## 功能

- **多格式**：一次可导入多本电子书，格式混选。
- **书架管理**：列表持久化在 `localStorage`，支持文件对话框选择、拖拽文件添加，并后台解析封面 / 标题 / 作者。
- **多窗口阅读**：每本书在独立窗口中打开（`reader-0`、`reader-1`…），可同时阅读多本；关闭最后一个阅读窗口时自动返回书架主窗口。
- **主题**：白天 / 夜间 / 跟随系统三种模式；内置多套配色主题，并支持自定义主题（背景、文字、强调色等）。
- **排版**：字号、行高、页边距、字体选择，字体列表读取系统已安装字体；翻页模式 / 滚动模式切换、单栏 / 双栏。
- **阅读辅助**：目录导航、阅读进度、CFI 定位、选中文本复制 CFI。
- **语音朗读**：
  - **Edge TTS**：通过独立 Node 子进程驱动 `msedge-tts`，流式返回音频，支持音色与语速设置。
  - **系统语音**：调用操作系统内置语音合成。
  - 支持暂停 / 继续 / 跳过 / 停止，并显示朗读进度与当前朗读文本。
  - 朗读窗口可独立置顶显示，便于边阅读边听。
- **TXT / HTML**：自动转换为可阅读的内部书本，TXT 支持章节识别。
- **PDF**：基于 pdf.js 渲染，支持预览图、目录、页面定位。
- **无边框窗口**：`decorations: false` + 自定义标题栏与窗口控制（拖动、最小化、最大化、关闭）。

## 技术栈

| 层 | 技术 |
|---|---|
| 桌面框架 | Tauri 2（Rust） |
| 前端 | Vue 3（`<script setup>`）+ TypeScript |
| 构建 | Vite 8 |
| 电子书渲染 | [foliate-js](https://github.com/johnfactotum/foliate-js) |
| PDF 渲染 | pdfjs-dist |
| 图标 | lucide-vue-next |
| 朗读 | msedge-tts（Node 子进程）+ Tauri 系统语音命令 |
| 系统字体 | font-enumeration（Rust） |
| 打包 | Tauri CLI（NSIS / MSI） |

## 环境要求

- [Node.js](https://nodejs.org/)（含 `npm`；朗读引擎依赖 `node` 可执行文件）
- [Rust](https://www.rust-lang.org/tools/install) 与 Cargo
- Tauri 的系统依赖（Windows 上为 WebView2 与 MSVC 构建工具）

## 快速开始

```bash
# 安装依赖
npm install

# 开发模式（自动启动 Vite 与 Tauri 窗口）
npm run tauri dev

# 仅启动前端（浏览器中调试 UI）
npm run dev

# 类型检查 + 生产构建（会先同步 pdfjs 资源）
npm run build

# 打包安装程序
npm run tauri build
```

> 注意：
> - `npm run dev` 只在浏览器打开前端页面，涉及 Tauri API（文件对话框、多窗口、系统字体、朗读）的功能需在 `npm run tauri dev` 下使用。
> - `npm run dev` 与 `npm run build` 会先执行 `scripts/sync-pdfjs.mjs`，把 pdfjs-dist 的 `cmaps`、`standard_fonts` 复制到 `public/pdfjs`，缺失时该步骤会被跳过。

## 项目结构

```
hreader/
├─ scripts/
│  ├─ tts-worker.mjs          # Edge TTS Node 子进程（stdin/stdout JSON 通信）
│  └─ sync-pdfjs.mjs          # 复制 pdfjs 的 cmaps / standard_fonts
├─ public/pdfjs/              # 运行时 PDF 资源（由 sync-pdfjs 生成）
├─ src/
│  ├─ main.ts                 # 入口：按 URL 参数决定挂载书架 App 还是 ReaderApp
│  ├─ App.vue                 # 主窗口：书架（LibraryView）
│  ├─ ReaderApp.vue           # 阅读窗口：渲染、翻页、目录、主题、排版、朗读控制
│  ├─ components/
│  │  ├─ LibraryView.vue      # 书架列表、导入、打开
│  │  └─ WindowControls.vue   # 无边框窗口的标题栏控制按钮
│  ├─ core/
│  │  ├─ reader.ts            # foliate-js 封装、文件选取、Tauri 文件读取
│  │  ├─ useLibrary.ts        # 书架状态与持久化
│  │  ├─ useReader.ts         # 阅读状态：目录、翻页、进度、CFI
│  │  ├─ useTts.ts            # 朗读控制与进度
│  │  ├─ txt.ts               # TXT 解析与章节识别
│  │  ├─ html.ts              # HTML 转内部书本
│  │  ├─ pdf.ts               # pdf.js 渲染、目录、预览
│  │  ├─ fonts.ts             # 读取系统字体列表
│  │  └─ windows.ts           # 多窗口创建、窗口标签分配、URL 参数解析
│  └─ types/foliate-js.d.ts   # foliate-js 类型声明
└─ src-tauri/
   ├─ src/
   │  ├─ lib.rs               # Tauri 命令注册、分片文件读取、窗口事件
   │  ├─ tts.rs               # 朗读子进程管理、事件回传、系统语音
   │  ├─ fonts.rs             # 系统字体枚举
   │  └─ main.rs              # 二进制入口
   ├─ capabilities/default.json # 窗口与插件权限（含 reader-* 窗口）
   └─ tauri.conf.json         # 产品名、窗口配置、打包资源
```

## 核心实现思路

### 单前端、双应用

`src/main.ts` 根据 URL 是否带 `book` 参数决定挂载哪个根组件：

- 无参 → `App.vue`（书架主窗口）
- 有 `book` 参数 → `ReaderApp.vue`（阅读窗口）

`src/core/windows.ts` 中的 `openReaderWindow` 会为每本书分配唯一窗口标签（`reader-0`、`reader-1`…），并以 URL 参数携带书籍路径与 id 打开新窗口；相同的书重复打开时会复用已有窗口。

### 大文件读取

前端不直接读取电子书内容，而是调用 Rust 命令：

1. `open_epub(path, token)`：Rust 侧读取文件字节，按 `token` 暂存于内存。
2. `read_opened_file(token)`：以二进制响应返回内容。
3. `release_opened_file(token)`：用完释放。

这样避免了前端对大文件路径的权限问题，也绕开了 WebView 的文件访问限制。

### 朗读架构

- `tts.rs` 启动 `node scripts/tts-worker.mjs` 子进程，通过 `stdin`/`stdout` 的 JSON 行通信。
- 子进程内使用 `msedge-tts` 合成音频，逐块返回 base64，Rust 通过 Tauri 事件推送给前端。
- 系统语音走 `tts_system_voices` / `tts_system_speak` 命令，直接使用操作系统语音。
- 打包时 `tts-worker.mjs` 与 `node_modules/msedge-tts`、`node_modules/ws` 作为资源随应用分发（见 `tauri.conf.json` 的 `bundle.resources`）。

### 系统字体

读写窗口可枚举本机已安装字体：`fonts.rs` 使用 `font-enumeration` 遍历系统字体集合，Windows 下并用注册表做兜底，去重、排序后返回给前端填充字体列表。

## 支持的格式

| 扩展名 | 格式 | 说明 |
|---|---|---|
| `.epub` | EPUB | 基于 foliate-js |
| `.mobi` / `.azw` / `.azw3` | Kindle | 基于 foliate-js |
| `.fb2` / `.fbz` | FictionBook | 基于 foliate-js |
| `.cbz` | 漫画压缩包 | 基于 foliate-js |
| `.txt` | 纯文本 | 自动章节识别并转为内部书本 |
| `.html` / `.htm` | 网页 | 转为内部书本 |
| `.pdf` | PDF | 基于 pdf.js，固定版式，排版设置不可用 |

## 与原 Electron 版的差异

| 项目 | Electron 版 | Tauri 版（本项目） |
|---|---|---|
| 桌面框架 | Electron | Tauri 2（Rust） |
| 进程与权限 | 主进程 / 渲染进程 IPC | Rust 命令 + 事件 |
| 文件读取 | Node fs | Rust 分片读取命令 |
| 系统字体 | Electron / 系统 API | `font-enumeration` + 注册表 |
| 打包 | electron-builder | Tauri CLI（NSIS / MSI） |
| 新增格式 | — | `txt`、`html`、`pdf` |

## 开发建议

- VS Code + [Vue - Official](https://marketplace.visualstudio.com/items?itemName=Vue.volar) + [Tauri](https://marketplace.visualstudio.com/items?itemName=tauri-apps.tauri-vscode) + [rust-analyzer](https://marketplace.visualstudio.com/items?itemName=rust-lang.rust-analyzer)。
- 修改 `src-tauri/capabilities/default.json` 时注意 `windows` 字段需包含 `reader-*`，否则阅读窗口会缺少窗口控制权限。
- 修改朗读引擎时同时更新 `tauri.conf.json` 的资源清单，否则打包后找不到脚本。
- 涉及 PDF 的改动请确认 `scripts/sync-pdfjs.mjs` 仍然把资源复制到 `public/pdfjs`。

## 联系方式

- 有兴趣可以加入 QQ 群：616712461（备注：Less Reader）
- 本人 QQ：37156760

## 许可证

未指定。