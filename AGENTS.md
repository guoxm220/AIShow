# AIShow Agent Guide

## 项目定位

AIShow 是 macOS 本地内容工作台。真实本地文件是唯一数据源；应用负责浏览、源码编辑、安全渲染和感知外部变化。

## 常用命令

```bash
npm install
npm run tauri -- dev
npm test
npm run build
PATH=/opt/homebrew/opt/rustup/bin:$PATH cargo test --manifest-path src-tauri/Cargo.toml
npm run tauri -- build
```

## 技术栈

- Tauri 2、Rust、React 19、TypeScript、Vite
- CodeMirror 6
- Markdown/CSV/HTML/Office/PDF/图片渲染

## 目录和约定

- `src/`：React UI、编辑器、Renderer 和前端服务。
- `src-tauri/src/`：文件系统、Watcher、Trash、atomic write、临时文件和 Clipper 后端。
- `clipper/src/`：浏览器扩展源码；`clipper/dist/` 由 `npm run clipper:build` 生成。
- `audit/`：历史审查证据，不是现役需求清单。
- 不直接编辑 `dist/`、`src-tauri/target/` 或 `clipper/dist/` 生成文件。
- Preview 只读；内容修改只能写回 Source。
- JSON 是 Editor 且仅显示 Source；DOCX、XLSX/XLS、PDF 和图片是 Viewer。
- 文件定位命令使用 `rootId + relativePath` 并 canonicalize；文本写入另须 revision 校验和 atomic replace。
- 删除必须进入 macOS 废纸篓；移除 Root 不得删除本地目录。
- 不引入内容数据库、AI Chat、Agent Runtime、MCP 或云同步。

## 当前状态

- macOS release 产物位于 `src-tauri/target/release/bundle/`。
- 本机构建使用 ad-hoc 签名，尚未 Developer ID 签名和 notarize。
- 改动后至少运行前端测试、前端 build 和 Rust 测试；涉及发布时再验证 `.app` 签名、DMG 校验及其中应用、真实 release 窗口与运行进程路径，单独核对 `/Applications/AIShow.app` 是否已替换。
