# AIShow 代码审查与 Finder 入口验收

日期：2026-09-09。对象：当前工作目录源码；目录无 `.git`，无法比较分支或既有未提交改动。

## 本次实现

`src/App.tsx:1204` 在当前文件工具栏增加“在 Finder 中显示”，复用 `revealInFinder(rootId, relativePath)`；覆盖工作区文件与临时文件，失败显示现有错误提示。沿用响应式标签，小窗口保留图标和可访问名称。没有改动内容、保存逻辑或文件权限。

## 初审发现

后续状态：以下 7 项已修复，详见 [修复结果](fixes.md)。下文保留初审时的触发条件与证据；源码行号为初审时位置。

### P1：退出或移除 Root 会丢失未保存修改

位置：`src/App.tsx:589-595`、`src/App.tsx:398-408`、`src-tauri/src/lib.rs` 的事件处理。

编辑文件但不保存，再从工作区移除所属文件夹，确认文案只提示磁盘文件不会删除，随后直接过滤掉全部相关标签，内存中的修改丢失。窗口关闭和应用退出也没有 `onCloseRequested` / `CloseRequested` 拦截；会话存储仅保存路径与模式，不保存草稿。现有单标签关闭检查无法覆盖这些路径。

建议：将未保存内容检查统一用于标签关闭、Root 移除、窗口关闭和应用退出，提供保存、放弃、取消。此项为源码确认，未对用户文档执行破坏性复现。

### P1：Watcher 防抖丢失同一 Root 内较早的变更

位置：`src/App.tsx:489-497`。

220 ms 内 A.md、B.md 先后发生变化时，后一个事件取消前一个计时器，但只保留 B 的 payload；A 的内容不会被重读。大量文件批量更新时尤其容易出现，后台还有无关文件变化时也可能发生。

已在真实 React 验收页、mock Tauri 事件环境复现：打开 A、B 后依次发出各自变更事件，最终 `read_text_file` 调用只有 B.md。

建议：按 rootId 累积并合并 paths，再批量重读；对读取请求增加代次控制，避免较旧结果覆盖较新状态。

### P1：小体积、多行 CSV 可以使渲染崩溃

位置：`src/services/csv.ts:40`、`src/components/RendererHost.tsx` 的 CsvPreview。

`Math.max(...records.map(...))` 将每行作为一个函数参数；20 万行、400,000 字节的 `a\n` 文件在本机 Node 中实际触发 `RangeError: Maximum call stack size exceeded`。数据量低于允许的 10 MB；预览的 2,000 行限制在调用 toCsvTable 之后才生效，无法保护这一过程。当前没有包住 Renderer 的错误边界。

建议：用循环/reduce 计算最大宽度；在构建二维数组之前限制行列与单元格数，增加文件级错误边界。具体浏览器的参数数量上限可能不同。

### P2：临时文件出现在快速打开列表中，但无法选择

位置：`src/App.tsx:416-424`、`src/App.tsx:809-811`。

空搜索会列出所有已打开标签，包括临时文件；选择时却必须在持久化 roots 数组中找到 Root。临时 Root 不在该数组中，因此直接 return，无法切换且不关闭搜索框。

建议：先通过 rootId + relativePath 查找已打开标签并激活；不存在时才查 roots 并读取文件。源码确认。

### P2：快速重复点击同一文件可以创建重复标签

位置：`src/App.tsx:601-615`。

两次读取完成前，`tabsRef` 中均没有目标；两次异步请求完成后都执行 append，产生重复 id、React key 及联动保存/关闭异常。临时文件入口已做 in-flight 与写入时去重，文件树入口未采用同样保护。

建议：读取中按 tabId 去重，并在 setTabs 回调内再次检查。源码确认。

### P2：文件恢复为相同内容后，missing 标记不会清除

位置：`src/App.tsx:451`、`src/App.tsx:469`。

文件被删除或一次读取失败会设置 missing=true。之后文件恢复且内容 hash 与原版本相同，函数直接 continue，永远不执行 missing=false，界面仍称文件无法读取。

建议：成功读取后先恢复文件可用状态，再决定是否更新正文。源码确认。

### P2：Excel 在数据被截断时可能不提示

位置：`src/services/office.ts:30-48`、`src/components/OfficeRenderer.tsx:96-102` 及截断提示。

worksheetRows 提前裁掉超过 2,000 行或 200 列的内容；UI 用裁剪后的 rows.length 与 visibleRows.length 比较。比如 3,000 行、1 列的表，UI 会显示“2,000 行”，但没有截断提示，用户会以为已看完。

建议：返回原始范围、可见范围及明确的 truncated 标记，行列裁剪都要提示。源码确认。

## 优化点与后续检查

- OfficeRenderer 构建 chunk 为 874.91 kB（gzip 255.39 kB），同时包含 Word 与 Excel。可拆分两种 renderer 并按文件类型加载；大 Excel 解析可转入 Worker，避免阻塞界面。
- `Registry::save` 直接 fs::write 配置，异常中断可能留下不完整配置，而 load 会静默回退默认值。建议沿用同目录临时文件和原子替换，并保留可恢复副本。
- `write_text_file` 的 revision 检查与 persist 之间存在外部写入窗口；atomic replace 保证整文件替换，但不等于与其他进程的修改互斥。建议明确冲突保证边界，再针对并发外部写入做专门验证。
- 本轮现有自动测试主要覆盖工具函数、路径与 Clipper；欠缺标签状态、窗口生命周期、Watcher 事件合并、Renderer 失败隔离等交互回归测试。

## 验证结果与边界

- `npm test`：8 个测试文件、32 项测试通过。
- `npm run build`：通过；存在上述 Office chunk 大小警告。
- `cargo test --manifest-path src-tauri/Cargo.toml`（rustup PATH）：12 项 Rust 测试通过。
- `ui-check.html` 是隔离的 mock Tauri IPC 验收页，运行实际 App 源码。已检查实际截图 `finder-button.png`，按钮无重叠。
- 点击普通文件按钮收到 `reveal_in_finder {rootId: "review-root", relativePath: "A.md"}`；临时文件收到 `reveal_in_finder {rootId: "transient:review", relativePath: "临时 文件.md"}`。
- mock 后端返回文件不存在错误后，页面显示“验收：文件已不存在”。
- 本轮未替换已安装的 `.app`，未重新打包 DMG；未完成新按钮到真实 Finder 选中文件的原生端到端验收。已有 Rust 命令仍使用经过 root 路径验证后的 `open -R`。
- 审查覆盖 App 状态、文件树、编辑器、各类预览、Rust 文件命令/Watcher/配置、Clipper 与 Tauri 配置；不是所有输入与竞态场景均已动态测试，不等同于完整安全审计。
