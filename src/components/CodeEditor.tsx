import CodeMirror from "@uiw/react-codemirror";
import { redo, undo } from "@codemirror/commands";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { openSearchPanel } from "@codemirror/search";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { useEffect, useRef, useState } from "react";
import type { CSSProperties, MouseEvent } from "react";

export type EditorAppearance = "dark" | "light";
export type EditorFont = "mono" | "system";

type EditorMenuPosition = { x: number; y: number };

const editorTheme = EditorView.theme({
  "&": {
    height: "100%",
    backgroundColor: "var(--editor-bg)",
    color: "var(--editor-text)",
    fontSize: "var(--editor-font-size)",
  },
  ".cm-content": {
    caretColor: "#e8a85e",
    padding: "22px 0 80px",
    color: "var(--editor-text)",
    fontFamily: "var(--editor-font-family)",
    lineHeight: "1.68",
  },
  ".cm-line": { padding: "0 12px" },
  ".cm-gutters": {
    backgroundColor: "var(--editor-gutter-bg)",
    color: "var(--editor-gutter-text)",
    borderRight: "1px solid var(--editor-border)",
    paddingLeft: "10px",
  },
  ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "var(--editor-active-line)" },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": {
    backgroundColor: "var(--editor-selection) !important",
  },
  ".cm-cursor": { borderLeftColor: "#e8a85e" },
  ".cm-foldPlaceholder": {
    backgroundColor: "var(--editor-active-line)",
    borderColor: "var(--editor-border)",
    color: "var(--editor-text)",
  },
});

const chineseEditorPhrases = EditorState.phrases.of({
  Find: "查找",
  Replace: "替换",
  next: "下一个",
  previous: "上一个",
  all: "全部选择",
  "match case": "区分大小写",
  regexp: "正则表达式",
  "by word": "全字匹配",
  replace: "替换",
  "replace all": "全部替换",
  close: "关闭",
  "current match": "当前匹配",
  "on line": "位于行",
  "replaced $ matches": "已替换 $ 处匹配",
  "replaced match on line $": "已替换第 $ 行的匹配",
});

const darkSyntax = HighlightStyle.define([
  { tag: [tags.keyword, tags.controlKeyword, tags.operatorKeyword, tags.modifier], color: "#f08a92", fontWeight: "600" },
  { tag: [tags.string, tags.special(tags.string), tags.character], color: "#a8d279" },
  { tag: [tags.number, tags.bool, tags.null], color: "#e4b46f" },
  { tag: [tags.function(tags.variableName), tags.definition(tags.function(tags.variableName)), tags.labelName], color: "#79b8e8" },
  { tag: [tags.typeName, tags.className, tags.namespace, tags.standard(tags.typeName)], color: "#c6a0f6" },
  { tag: [tags.propertyName, tags.attributeName], color: "#8ec9c1" },
  { tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment], color: "#73808b", fontStyle: "italic" },
  { tag: [tags.regexp, tags.escape, tags.special(tags.variableName)], color: "#e8a85e" },
  { tag: [tags.operator, tags.punctuation, tags.bracket], color: "#a8b0ba" },
  { tag: [tags.meta, tags.processingInstruction, tags.annotation], color: "#d8a66f" },
  { tag: tags.invalid, color: "#ffb4aa", textDecoration: "underline wavy #e46459" },
]);

const lightSyntax = HighlightStyle.define([
  { tag: [tags.keyword, tags.controlKeyword, tags.operatorKeyword, tags.modifier], color: "#9d3245", fontWeight: "600" },
  { tag: [tags.string, tags.special(tags.string), tags.character], color: "#3f7536" },
  { tag: [tags.number, tags.bool, tags.null], color: "#985c16" },
  { tag: [tags.function(tags.variableName), tags.definition(tags.function(tags.variableName)), tags.labelName], color: "#1f659d" },
  { tag: [tags.typeName, tags.className, tags.namespace, tags.standard(tags.typeName)], color: "#7146a0" },
  { tag: [tags.propertyName, tags.attributeName], color: "#21706b" },
  { tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment], color: "#6f7870", fontStyle: "italic" },
  { tag: [tags.regexp, tags.escape, tags.special(tags.variableName)], color: "#9a631f" },
  { tag: [tags.operator, tags.punctuation, tags.bracket], color: "#59636d" },
  { tag: [tags.meta, tags.processingInstruction, tags.annotation], color: "#87591f" },
  { tag: tags.invalid, color: "#a62f2a", textDecoration: "underline wavy #c94b43" },
]);

function editorVariables(appearance: EditorAppearance, font: EditorFont, fontSize: number) {
  const palette = appearance === "dark"
    ? {
        "--editor-bg": "#111418",
        "--editor-text": "#edf1f5",
        "--editor-gutter-bg": "#0d1013",
        "--editor-gutter-text": "#747d87",
        "--editor-border": "#272d33",
        "--editor-active-line": "#1b2026",
        "--editor-selection": "#40556b",
      }
    : {
        "--editor-bg": "#f7f8f6",
        "--editor-text": "#202428",
        "--editor-gutter-bg": "#ecefeb",
        "--editor-gutter-text": "#747b80",
        "--editor-border": "#d9ddda",
        "--editor-active-line": "#e9ede9",
        "--editor-selection": "#b8d6ec",
      };

  return {
    ...palette,
    "--editor-font-size": `${fontSize}px`,
    "--editor-font-family": font === "mono"
      ? '"SFMono-Regular", "SF Mono", Menlo, Consolas, monospace'
      : '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif',
  } as CSSProperties;
}

export async function languageFor(extension: string): Promise<Extension> {
  switch (extension.toLowerCase()) {
    case "md":
    case "markdown":
      return (await import("@codemirror/lang-markdown")).markdown();
    case "json":
      return (await import("@codemirror/lang-json")).json();
    case "html":
    case "htm":
      return (await import("@codemirror/lang-html")).html();
    case "css":
      return (await import("@codemirror/lang-css")).css();
    case "js":
    case "jsx":
    case "ts":
    case "tsx":
      return (await import("@codemirror/lang-javascript")).javascript({
        typescript: extension.startsWith("ts"),
        jsx: extension.endsWith("x"),
      });
    case "py":
    case "pyw":
    case "pyi":
      return (await import("@codemirror/lang-python")).python();
    case "java":
      return (await import("@codemirror/lang-java")).java();
    case "c":
    case "h":
    case "cc":
    case "cpp":
    case "cxx":
    case "hpp":
    case "hxx":
      return (await import("@codemirror/lang-cpp")).cpp();
    case "rs":
      return (await import("@codemirror/lang-rust")).rust();
    case "sql":
      return (await import("@codemirror/lang-sql")).sql();
    case "xml":
      return (await import("@codemirror/lang-xml")).xml();
    case "yaml":
    case "yml":
      return (await import("@codemirror/lang-yaml")).yaml();
    default:
      return [];
  }
}

export function CodeEditor({
  value,
  extension,
  appearance,
  font,
  fontSize,
  searchRequestToken,
  scrollTarget,
  onOpenAppearance,
  onScrollProgress,
  onError,
  onChange,
}: {
  value: string;
  extension: string;
  appearance: EditorAppearance;
  font: EditorFont;
  fontSize: number;
  searchRequestToken?: number;
  scrollTarget?: { progress: number; revision: number };
  onOpenAppearance: () => void;
  onScrollProgress?: (progress: number) => void;
  onError: (message: string) => void;
  onChange: (value: string) => void;
}) {
  const viewRef = useRef<EditorView | null>(null);
  const [editorView, setEditorView] = useState<EditorView | null>(null);
  const [languageExtension, setLanguageExtension] = useState<Extension>([]);
  const syncingScroll = useRef(false);
  const [menu, setMenu] = useState<EditorMenuPosition | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLanguageExtension([]);
    void languageFor(extension).then((loaded) => {
      if (!cancelled) setLanguageExtension(loaded);
    });
    return () => { cancelled = true; };
  }, [extension]);

  useEffect(() => {
    if (!editorView || !onScrollProgress) return;
    const scroll = editorView.scrollDOM;
    const reportProgress = () => {
      if (syncingScroll.current) return;
      const available = scroll.scrollHeight - scroll.clientHeight;
      onScrollProgress(available > 0 ? scroll.scrollTop / available : 0);
    };
    scroll.addEventListener("scroll", reportProgress, { passive: true });
    return () => scroll.removeEventListener("scroll", reportProgress);
  }, [editorView, onScrollProgress]);

  useEffect(() => {
    if (!editorView || !scrollTarget) return;
    const scroll = editorView.scrollDOM;
    syncingScroll.current = true;
    scroll.scrollTop = (scroll.scrollHeight - scroll.clientHeight) * scrollTarget.progress;
    window.requestAnimationFrame(() => { syncingScroll.current = false; });
  }, [editorView, scrollTarget]);

  useEffect(() => {
    if (!editorView || !searchRequestToken) return;
    openSearchPanel(editorView);
    editorView.focus();
  }, [editorView, searchRequestToken]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const closeOnEscape = (event: KeyboardEvent) => event.key === "Escape" && close();
    window.addEventListener("click", close);
    window.addEventListener("blur", close);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("blur", close);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [menu]);

  const openContextMenu = (event: MouseEvent) => {
    event.preventDefault();
    setMenu({ x: event.clientX, y: event.clientY });
  };

  const selectedRange = () => viewRef.current?.state.selection.main;
  const copySelection = async (cut: boolean) => {
    const view = viewRef.current;
    const range = selectedRange();
    if (!view || !range || range.empty) return;
    try {
      await navigator.clipboard.writeText(view.state.sliceDoc(range.from, range.to));
      if (cut) view.dispatch({ changes: { from: range.from, to: range.to } });
    } catch {
      onError("无法访问剪贴板，请使用键盘快捷键。");
    }
  };

  const pasteClipboard = async () => {
    const view = viewRef.current;
    if (!view) return;
    try {
      const text = await navigator.clipboard.readText();
      const range = view.state.selection.main;
      view.dispatch({
        changes: { from: range.from, to: range.to, insert: text },
        selection: { anchor: range.from + text.length },
        scrollIntoView: true,
      });
      view.focus();
    } catch {
      onError("无法读取剪贴板，请使用 Command+V。");
    }
  };

  const runMenuAction = (action: () => unknown) => {
    setMenu(null);
    void action();
  };

  const range = selectedRange();
  const hasSelection = Boolean(range && !range.empty);

  return (
    <div className="code-editor-shell" style={editorVariables(appearance, font, fontSize)}>
      <CodeMirror
        className="code-editor"
        value={value}
        height="100%"
        theme={appearance}
        extensions={[
          editorTheme,
          chineseEditorPhrases,
          EditorView.lineWrapping,
          languageExtension,
          syntaxHighlighting(appearance === "dark" ? darkSyntax : lightSyntax),
        ]}
        onCreateEditor={(view) => {
          viewRef.current = view;
          setEditorView(view);
        }}
        onContextMenu={openContextMenu}
        onChange={onChange}
        basicSetup={{
          lineNumbers: true,
          foldGutter: true,
          highlightActiveLine: true,
          highlightSelectionMatches: true,
          bracketMatching: true,
          closeBrackets: true,
          searchKeymap: true,
        }}
      />
      {menu && (
        <div
          className="editor-context-menu"
          style={{ left: Math.min(menu.x, window.innerWidth - 205), top: Math.min(menu.y, window.innerHeight - 292) }}
          onClick={(event) => event.stopPropagation()}
        >
          <button onClick={() => runMenuAction(() => viewRef.current && undo(viewRef.current))}>撤销 <kbd>⌘Z</kbd></button>
          <button onClick={() => runMenuAction(() => viewRef.current && redo(viewRef.current))}>重做 <kbd>⇧⌘Z</kbd></button>
          <div className="menu-separator" />
          <button disabled={!hasSelection} onClick={() => runMenuAction(() => copySelection(true))}>剪切 <kbd>⌘X</kbd></button>
          <button disabled={!hasSelection} onClick={() => runMenuAction(() => copySelection(false))}>复制 <kbd>⌘C</kbd></button>
          <button onClick={() => runMenuAction(pasteClipboard)}>粘贴 <kbd>⌘V</kbd></button>
          <button onClick={() => runMenuAction(() => {
            const view = viewRef.current;
            if (view) view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
          })}>全选 <kbd>⌘A</kbd></button>
          <div className="menu-separator" />
          <button onClick={() => runMenuAction(onOpenAppearance)}>字体与颜色…</button>
        </div>
      )}
    </div>
  );
}
