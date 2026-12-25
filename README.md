# <div align='center'><img src="https://github.com/laowus/Less-Reader/blob/main/public/icon.png" width="100" height="100"><br/>简书 Less Reader</div>

一款基于 **Tauri 2 + Vue 3 + TypeScript** 开发的电子书阅读器，同时支持**编辑电子书文件**。

> 本项目由 Electron 版 [Less-Reader](https://github.com/laowus/Less-Reader) 迁移重构而来，现已使用 Tauri 2（Rust）作为桌面框架。

支持格式：`epub`、`mobi`、`azw`、`azw3`、`fb2`、`fbz`、`cbz`、`txt`、`html`/`htm`、`pdf`。

**编辑功能**：可将电子书导入后编辑其目录与正文内容，支持新增 / 删除 / 重命名 / 升降层级 / 拖动排序章节，正文富文本编辑（格式、对齐、字号、颜色、插图），修改后可重新打包保存为 EPUB，或导出为 TXT / EPUB 另存新文件。详见下文「编辑与导出」。

## 界面预览

以下截图均为实际运行界面，按功能顺序排列。

**书架主界面** —— 支持多书混选导入，自动解析封面、标题与作者，并记录阅读进度。

![书架主界面](snapshot/00.jpg)

**阅读界面（夜间主题）** —— 双栏排版、字号行高可调，底部显示页码，支持目录与进度跳转。

![阅读界面·夜间](snapshot/01.jpg)

**目录导航** —— 左侧目录面板，按章节结构与嵌套层级展示，点击快速定位。

![目录导航](snapshot/02.jpg)

**主题切换** —— 提供白天 / 夜间 / 跟随系统三种模式，内置多套配色方案，可自定义主题。

![主题切换](snapshot/03.jpg)

**深色主题效果** —— 夜间阅读时的深色配色，降低长时间阅读的眼睛负担。

![深色主题](snapshot/04.jpg)

**字体与排版设置** —— 读取本机已安装字体，可分别调整字号、行距、字重、字间距、段间距、边距与分栏。

![字体与排版](snapshot/05.jpg)

**语音朗读** —— 可调节语速，支持暂停 / 继续 / 跳过 / 停止，可在多种音色间切换，并显示朗读进度。

![语音朗读](snapshot/06.jpg)

**编辑与导出** —— 左侧目录支持增删、层级升降与跨行拖动排序，右侧正文为富文本编辑器，可插入图片、切换源码视图，并提供独立的目录历史与正文历史撤销/重做。

![编辑与导出](snapshot/07-annotated.png)

> 标注说明（对应上图编号）：
>
> 1. **正文撤销 / 重做** —— 与目录历史互不影响，各自独立回退
> 2. **加粗 B** / 3. **斜体 I** / 4. **下划线 U** / 5. **删除线 S** —— 基础内联格式
> 3. **段落样式 H1 / H2 / H3 / 正文** —— 将当前段落设为标题或正文
> 4. **对齐方式 左 / 居中 / 右** —— 段落对齐
> 5. **字号 特小 ~ 超巨** —— 调整所选文字字号
> 6. **文字颜色** —— 打开取色板设置字色
> 7. **插入本地图片** —— 支持多选批量插入
> 8. **删除图片** —— 删除光标所在处图片
> 9. **源码切换** —— 在富文本视图与 HTML 源码之间切换
> 10. **目录撤销 / 重做** —— 仅作用于目录结构，不影响正文内容
> 11. **提升层级 ←** / 15. **降低层级 →** —— 按级缩进或提升当前章节
> 12. **新增同级章节 +** —— 在当前章节下方插入
> 13. **删除本章 ✕** —— 移除当前章节
> 14. **拖动把手** —— 按住可跨多行平移排序，自动跟随层级
> 15. **章节标题** —— 输入即同步到左侧目录
> 16. **正文编辑区** —— 富文本 contenteditable
> 17. **导出格式** —— TXT / EPUB 等
> 18. **包含书名 / 作者** —— 写入导出元信息
> 19. **保留空行** —— 空行视为分段
> 20. **行首前缀** —— 如全角空格缩进
> 21. **保存** —— 覆盖原书文件（会二次确认）
> 22. **导出** —— 另存为新文件，不修改原书

> 提示：预览图中书籍内容仅作演示，图片与文字版权归各自权利人所有。
>
> 语音朗读依赖在线语音服务，实际可用音色随服务方提供情况变化；如在线合成不可用，可切换为系统语音继续朗读。

## 功能

- **多格式**：一次可导入多本电子书，格式混选。
- **书架管理**：列表持久化在 `localStorage`，支持文件对话框选择、拖拽文件添加，并后台解析封面 / 标题 / 作者。
- **多窗口阅读**：每本书在独立窗口中打开（`reader-0`、`reader-1`…），可同时阅读多本；关闭最后一个阅读窗口时自动返回书架主窗口。
- **主题**：白天 / 夜间 / 跟随系统三种模式；内置多套配色主题，并支持自定义主题（背景、文字、强调色等）。
- **排版**：字号、行高、页边距、字体选择，字体列表读取系统已安装字体；翻页模式 / 滚动模式切换、单栏 / 双栏。
- **阅读辅助**：目录导航、阅读进度、CFI 定位、选中文本复制 CFI。
- **语音朗读**：
  - **Edge 语音**：在前端直接连接语音服务获取音频流，支持音色与语速设置，无需额外运行时。
  - **系统语音**：调用操作系统内置语音合成，离线可用。
  - 支持暂停 / 继续 / 跳过 / 停止，并显示朗读进度与当前朗读文本。
  - 朗读窗口可独立置顶显示，便于边阅读边听。
- **TXT / HTML**：自动转换为可阅读的内部书本，TXT 支持章节识别。
- **PDF**：基于 pdf.js 渲染，支持预览图、目录、页面定位。
- **编辑与导出**：
  - **目录编辑**：新增同级 / 子级章节、删除章节、修改章名；目录以扁平数组存储，通过 `level` 字段模拟树形层级。
  - **层级升降与拖动排序**：提升 / 降低层级调整缩进，按住拖动把手可跨多行平移，层级随目标位置自动调整。
  - **正文富文本编辑**：加粗 / 斜体 / 下划线 / 删除线、段落样式（H1 / H2 / H3 / 正文）、对齐、字号、文字颜色、插入与删除图片，并可切换 HTML 源码视图。
  - **两套独立撤销 / 重做**：目录结构历史与正文富文本历史互不干扰，可分别逐步回退。
  - **保存**：编辑结果会重新打包为 EPUB 写回原书文件，覆盖前二次确认；TXT 来源的书写入其派生的缓存副本，不改动原 `.txt`。
  - **导出**：另存为新文件，支持 TXT 与 EPUB；可选是否包含书名 / 作者、保留空行、设置行首前缀。
- **无边框窗口**：`decorations: false` + 自定义标题栏与窗口控制（拖动、最小化、最大化、关闭）。

## 技术栈

| 层         | 技术                                                     |
| ---------- | -------------------------------------------------------- |
| 桌面框架   | Tauri 2（Rust）                                          |
| 前端       | Vue 3（`<script setup>`）+ TypeScript                    |
| 构建       | Vite 8                                                   |
| 电子书渲染 | [foliate-js](https://github.com/johnfactotum/foliate-js) |
| PDF 渲染   | pdfjs-dist                                               |
| 图标       | lucide-vue-next                                          |
| 朗读       | 前端 WebSocket 语音合成 + Tauri 系统语音命令             |
| 系统字体   | font-enumeration（Rust）                                 |
| 打包       | Tauri CLI（NSIS / MSI）                                  |

## 环境要求

- [Node.js](https://nodejs.org/)（含 `npm`，仅构建需要；应用运行时不依赖 Node）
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
>
> - `npm run dev` 只在浏览器打开前端页面，涉及 Tauri API（文件对话框、多窗口、系统字体、朗读）的功能需在 `npm run tauri dev` 下使用。
> - `npm run dev` 与 `npm run build` 会先执行 `scripts/sync-pdfjs.mjs`，把 pdfjs-dist 的 `cmaps`、`standard_fonts` 复制到 `public/pdfjs`，缺失时该步骤会被跳过。

## 项目结构

```
lessreader/
├─ scripts/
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
│  │  ├─ edgeTts.ts           # 在线语音合成与音频流解析
│  │  ├─ txt.ts               # TXT 解析与章节识别
│  │  ├─ html.ts              # HTML 转内部书本
│  │  ├─ pdf.ts               # pdf.js 渲染、目录、预览
│  │  ├─ fonts.ts             # 读取系统字体列表
│  │  └─ windows.ts           # 多窗口创建、窗口标签分配、URL 参数解析
│  └─ types/foliate-js.d.ts   # foliate-js 类型声明
└─ src-tauri/
   ├─ src/
   │  ├─ lib.rs               # Tauri 命令注册、分片文件读取、窗口事件
   │  ├─ tts.rs               # 系统语音合成、事件回传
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

- 在线语音由前端 `edgeTts.ts` 直接与语音服务建立 WebSocket 连接，接收音频数据后转为可播放的本地资源，全程不启动外部进程。
- 合成结果带本地缓存与失败重试，减少重复请求；网络异常时给出可读的提示，并可由系统语音兜底。
- 系统语音走 `tts_system_voices` / `tts_system_speak` 命令，直接使用操作系统语音，离线可用。
- 在线语音依赖外部服务，其可用性、音色与响应速度不受本项目控制，可能随服务方调整而变化。

> 关于在线语音：本项目使用的是 Microsoft Edge 提供的语音合成能力。该能力主要面向其浏览器功能，未作为独立的公开接口对外承诺，因此**不保证长期可用**。如遇合成失败，可切换为系统语音继续朗读。

### 系统字体

读写窗口可枚举本机已安装字体：`fonts.rs` 使用 `font-enumeration` 遍历系统字体集合，Windows 下并用注册表做兜底，去重、排序后返回给前端填充字体列表。

### 编辑与写回

编辑逻辑集中在 `src/core/bookEdit.ts`，写盘统一走 Rust 命令：

- `save_export_bytes(path, bytes)`：保存 EPUB 字节流，重新打包后的书直接覆盖原路径。
- `save_export_text(path, content)`：导出纯文本时按 UTF-8 文本写入。
- TXT / HTML 这类单一文本来源不直接改写源文件，而是先生成派生的 EPUB 缓存副本（`saveDerivedEpub`），编辑保存作用在该副本上；导出时也可从副本回填。
- 保存前的覆盖确认与「未保存修改」拦截在 `BookEditPanel.vue` 中处理，避免误覆盖原书。

## 支持的格式

| 扩展名                     | 格式        | 说明                                  |
| -------------------------- | ----------- | ------------------------------------- |
| `.epub`                    | EPUB        | 基于 foliate-js                       |
| `.mobi` / `.azw` / `.azw3` | Kindle      | 基于 foliate-js                       |
| `.fb2` / `.fbz`            | FictionBook | 基于 foliate-js                       |
| `.cbz`                     | 漫画压缩包  | 基于 foliate-js                       |
| `.txt`                     | 纯文本      | 自动章节识别并转为内部书本            |
| `.html` / `.htm`           | 网页        | 转为内部书本                          |
| `.pdf`                     | PDF         | 基于 pdf.js，固定版式，排版设置不可用 |

## 与原 Electron 版的差异

| 项目       | Electron 版           | Tauri 版（本项目）          |
| ---------- | --------------------- | --------------------------- |
| 桌面框架   | Electron              | Tauri 2（Rust）             |
| 进程与权限 | 主进程 / 渲染进程 IPC | Rust 命令 + 事件            |
| 文件读取   | Node fs               | Rust 分片读取命令           |
| 系统字体   | Electron / 系统 API   | `font-enumeration` + 注册表 |
| 打包       | electron-builder      | Tauri CLI（NSIS / MSI）     |
| 新增格式   | —                     | `txt`、`html`、`pdf`        |

## 开发建议

- VS Code + [Vue - Official](https://marketplace.visualstudio.com/items?itemName=Vue.volar) + [Tauri](https://marketplace.visualstudio.com/items?itemName=tauri-apps.tauri-vscode) + [rust-analyzer](https://marketplace.visualstudio.com/items?itemName=rust-lang.rust-analyzer)。
- 修改 `src-tauri/capabilities/default.json` 时注意 `windows` 字段需包含 `reader-*`，否则阅读窗口会缺少窗口控制权限。
- 修改朗读引擎时注意 `src/core/edgeTts.ts` 中的连接参数与前端播放链路保持一致。
- 涉及 PDF 的改动请确认 `scripts/sync-pdfjs.mjs` 仍然把资源复制到 `public/pdfjs`。

## 联系方式

- 有兴趣可以加入 QQ 群：616712461（备注：Less Reader）
- 本人 QQ：37156760

## 许可证

未指定。