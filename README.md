# AIShow

AIShow 是面向 macOS 的本地内容工作台，用于查看、编辑和渲染 Agent 生成或维护的真实本地文件。

项目位于 `AI合集/AIShow/`，开发与验证命令均在本目录执行。项目规则见 [AGENTS.md](AGENTS.md)，同级项目索引见 [../README.md](../README.md)。

核心原则：**Local File System is the Source of Truth**。应用直接读写用户授权的文件，不把正文导入数据库，也不内置 AI Chat、Agent Runtime、MCP 或云同步。

## 当前能力

- Multi-root Workspace：挂载多个本地文件夹，按需展开目录并监听外部变化。
- 临时打开文件：通过“打开文件”、Finder 文件关联或 `⌘O` 打开工作区外文件，不会自动把其父文件夹加入侧边栏。
- 源码编辑：Markdown、JSON、CSV、HTML、文本及常见代码格式使用 CodeMirror 6；JSON 仅提供源码编辑。
- 语法高亮：语言支持按扩展名延迟加载，覆盖 JavaScript、TypeScript、Python、Java、C/C++、Rust、SQL、XML、YAML 等。
- 内容预览：Markdown、CSV 表格、沙箱化 HTML、DOCX、XLSX/XLS、PDF 和常见图片。
- Markdown 阅读：文档大纲、标题跳转，以及 Source/Preview 分栏滚动同步。
- 可调布局：侧边栏和 Split 分栏可拖动、持久化，双击分隔线恢复默认；界面支持 `⌘+` / `⌘-` 缩放。
- 文件内查找：源码模式使用右上角紧凑查找框，可通过 `⌘F` 打开。
- 文件操作：新建、重命名、移动和移到废纸篓；所有已打开文件（工作区文件与临时文件）的工具栏均提供访达定位和复制绝对路径图标，复制成功后显示提示。
- 标签与快捷键：会话恢复、全部标签入口、`⌘P` 文件名搜索、`⌘B` 侧边栏、`⌘W` 关闭标签及标签切换。
- AIShow Clipper：浏览器扩展把网页正文转换为 Markdown，经 `aishow://clip` 写入指定的本地收件箱。

## 架构和安全边界

涉及文件定位的命令由 React 向 Rust 传递 `rootId + relativePath`。Rust 会 canonicalize 路径，拒绝 `..`、绝对路径和 Root 外路径，文件树不进入符号链接目录。

文本保存使用 revision compare-and-swap 与同目录 atomic replace。若文件在打开后被 Agent、Finder 或其他编辑器修改，保存会被拒绝，用户必须选择载入磁盘版本或明确覆盖。

HTML 会先净化；本地 CSS 和图片经校验后的 Rust 读取转换为 data URL，再放入带独立 CSP 的 sandboxed `srcdoc`。Preview 始终只读，内容修改只发生在源码模式。

## 开发与验证

要求：Node.js 20+、Rust stable、macOS Command Line Tools。

```bash
npm install
npm run tauri -- dev
```

提交或打包前运行：

```bash
npm test
npm run build
PATH=/opt/homebrew/opt/rustup/bin:$PATH cargo test --manifest-path src-tauri/Cargo.toml
```

生成本地 release `.app` 和 `.dmg`：

```bash
npm run tauri -- build
```

产物位置：

- `src-tauri/target/release/bundle/macos/AIShow.app`
- `src-tauri/target/release/bundle/dmg/AIShow_0.1.0_aarch64.dmg`

本机替换时先退出 AIShow，再从 DMG 将应用拖入「应用程序」并选择替换。验收需分别确认 `.app` 签名、DMG 校验、DMG 内应用与 release 构建一致，以及实际运行进程来自预期的应用路径；构建目录中的新应用不代表 `/Applications/AIShow.app` 已更新。

当前构建使用本机 ad-hoc 签名，可在本机安装和验证；尚未使用 Apple Developer ID 签名或完成 notarization，因此不是面向外部分发的正式安装包。

## 当前限制

- UTF-8 文本编辑上限为 10 MB；二进制预览上限为 40 MB。
- CSV 最多展示 2,000 行、50,000 个单元格；Excel 每个 Sheet 最多读取 2,000 行、200 列并展示 50,000 个单元格。
- DOCX 是流式内容预览，不保证 Word 像素级版式；不支持旧版 `.doc`。
- 文件搜索是文件名/路径搜索，不是正文全文索引。
- 暂无 App Sandbox/security-scoped bookmarks、notarization、自动更新、多窗口工作区和自动合并冲突。

浏览器扩展的实现和安装说明见 [`clipper/README.md`](clipper/README.md)。
