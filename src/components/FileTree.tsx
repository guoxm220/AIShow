import { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  File,
  FileBraces,
  FileCode2,
  FileImage,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderOpen,
  Link2,
  MoreHorizontal,
  FilePlus,
  FolderPlus,
  Pencil,
  MoveRight,
  Trash2,
  ExternalLink,
  Copy,
  RefreshCw,
  X,
} from "lucide-react";
import { asApiError, listDirectory } from "../services/workspace";
import type { DirectoryEntry, WorkspaceRoot } from "../types/workspace";

type FileTreeProps = {
  roots: WorkspaceRoot[];
  refreshToken: number;
  collapseToken: number;
  onOpen: (root: WorkspaceRoot, entry: DirectoryEntry) => void;
  onRemoveRoot: (root: WorkspaceRoot) => void;
  onError: (message: string) => void;
  onCreateItem: (root: WorkspaceRoot, parentRelativePath: string, kind: "file" | "directory") => void;
  onRenameItem: (root: WorkspaceRoot, entry: DirectoryEntry) => void;
  onMoveItem: (root: WorkspaceRoot, entry: DirectoryEntry) => void;
  onTrashItem: (root: WorkspaceRoot, entry: DirectoryEntry) => void;
  onRevealItem: (root: WorkspaceRoot, entry: DirectoryEntry) => void;
  onCopyPath: (root: WorkspaceRoot, entry: DirectoryEntry) => void;
};

type ContextTarget = {
  root: WorkspaceRoot;
  entry: DirectoryEntry;
  x: number;
  y: number;
};

function EntryIcon({ entry }: { entry: DirectoryEntry }) {
  if (entry.kind === "symlink") return <Link2 size={14} />;
  if (entry.kind === "directory") return <Folder size={14} />;
  if (["png", "jpg", "jpeg", "gif", "webp", "svg"].includes(entry.extension ?? "")) {
    return <FileImage size={14} />;
  }
  if (entry.extension === "json") return <FileBraces size={14} />;
  if (["csv", "xlsx", "xls"].includes(entry.extension ?? "")) return <FileSpreadsheet size={14} />;
  if (["html", "htm", "css", "js", "ts", "tsx", "jsx"].includes(entry.extension ?? "")) {
    return <FileCode2 size={14} />;
  }
  if (["md", "txt", "pdf", "docx", "doc"].includes(entry.extension ?? "")) return <FileText size={14} />;
  return <File size={14} />;
}

function FolderBranch({
  root,
  entry,
  depth,
  refreshToken,
  onOpen,
  onError,
  onContextMenu,
}: {
  root: WorkspaceRoot;
  entry: DirectoryEntry;
  depth: number;
  refreshToken: number;
  onOpen: FileTreeProps["onOpen"];
  onError: FileTreeProps["onError"];
  onContextMenu: (event: React.MouseEvent, root: WorkspaceRoot, entry: DirectoryEntry) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [children, setChildren] = useState<DirectoryEntry[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!expanded) return;
    let cancelled = false;
    setLoading(true);
    listDirectory(root.id, entry.relativePath)
      .then((next) => !cancelled && setChildren(next))
      .catch((error) => !cancelled && onError(asApiError(error).message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [expanded, entry.relativePath, onError, refreshToken, root.id]);

  return (
    <>
      <button
        className="tree-row"
        role="treeitem"
        aria-expanded={expanded}
        aria-level={depth + 2}
        style={{ paddingLeft: 12 + depth * 16 }}
        onClick={() => setExpanded((value) => !value)}
        onKeyDown={(event) => {
          if (event.key === "ArrowRight" && !expanded) {
            event.preventDefault();
            setExpanded(true);
          } else if (event.key === "ArrowLeft" && expanded) {
            event.preventDefault();
            setExpanded(false);
          }
        }}
        onContextMenu={(event) => onContextMenu(event, root, entry)}
      >
        {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        {expanded ? <FolderOpen size={14} /> : <Folder size={14} />}
        <span>{entry.name}</span>
        {loading && <RefreshCw className="spin row-tail" size={12} />}
      </button>
      {expanded && (
        <div role="group">
          {children.map((child) =>
          child.kind === "directory" ? (
            <FolderBranch
              key={child.relativePath}
              root={root}
              entry={child}
              depth={depth + 1}
              refreshToken={refreshToken}
              onOpen={onOpen}
              onError={onError}
              onContextMenu={onContextMenu}
            />
          ) : (
            <button
              className={`tree-row ${child.kind === "symlink" ? "disabled" : ""}`}
              role="treeitem"
              aria-level={depth + 3}
              style={{ paddingLeft: 31 + (depth + 1) * 16 }}
              key={child.relativePath}
              onClick={() => child.kind === "file" && onOpen(root, child)}
              disabled={child.kind !== "file"}
              title={child.relativePath}
              onContextMenu={(event) => onContextMenu(event, root, child)}
            >
              <EntryIcon entry={child} />
              <span>{child.name}</span>
            </button>
          ),
        )}
        </div>
      )}
    </>
  );
}

function RootSection({
  root,
  refreshToken,
  collapseToken,
  onOpen,
  onRemoveRoot,
  onError,
  onCreateItem,
  onContextMenu,
}: Omit<FileTreeProps, "roots"> & {
  root: WorkspaceRoot;
  onContextMenu: (event: React.MouseEvent, root: WorkspaceRoot, entry: DirectoryEntry) => void;
}) {
  const [expanded, setExpanded] = useState(true);
  const [entries, setEntries] = useState<DirectoryEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const previousCollapseToken = useRef(collapseToken);

  useEffect(() => {
    if (previousCollapseToken.current === collapseToken) return;
    previousCollapseToken.current = collapseToken;
    setExpanded(false);
    setMenuOpen(false);
  }, [collapseToken]);

  useEffect(() => {
    if (!expanded || !root.available) return;
    let cancelled = false;
    setLoading(true);
    listDirectory(root.id)
      .then((next) => !cancelled && setEntries(next))
      .catch((error) => !cancelled && onError(asApiError(error).message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [expanded, onError, refreshToken, root.available, root.id]);

  return (
    <section className="root-section">
      <div className="root-heading">
        <button
          className="root-toggle"
          role="treeitem"
          aria-expanded={expanded}
          aria-level={1}
          onClick={() => setExpanded((value) => !value)}
          onKeyDown={(event) => {
            if (event.key === "ArrowRight" && !expanded) {
              event.preventDefault();
              setExpanded(true);
            } else if (event.key === "ArrowLeft" && expanded) {
              event.preventDefault();
              setExpanded(false);
            }
          }}
        >
          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          <span className="root-mark" />
          <span className="root-name">{root.name}</span>
          {!root.available && <span className="offline-badge">离线</span>}
          {loading && <RefreshCw className="spin" size={12} />}
        </button>
        <button
          className="icon-button subtle"
          aria-label={`${root.name} 文件夹操作`}
          onClick={() => setMenuOpen((value) => !value)}
        >
          <MoreHorizontal size={14} />
        </button>
        {menuOpen && (
          <div className="root-menu">
            <div className="root-menu-path" title={root.path}>{root.path}</div>
            <button onClick={() => { setMenuOpen(false); onCreateItem(root, "", "file"); }}>
              <FilePlus size={13} /> 新建文件
            </button>
            <button onClick={() => { setMenuOpen(false); onCreateItem(root, "", "directory"); }}>
              <FolderPlus size={13} /> 新建文件夹
            </button>
            <button onClick={() => onRemoveRoot(root)}>
              <X size={13} /> 从工作区移除
            </button>
          </div>
        )}
      </div>
      {expanded && root.available && (
        <div className="tree-children" role="group">
          {entries.length === 0 && !loading && <div className="tree-empty">文件夹为空</div>}
          {entries.map((entry) =>
            entry.kind === "directory" ? (
              <FolderBranch
                key={entry.relativePath}
                root={root}
                entry={entry}
                depth={0}
                refreshToken={refreshToken}
                onOpen={onOpen}
                onError={onError}
                onContextMenu={onContextMenu}
              />
            ) : (
              <button
                className={`tree-row ${entry.kind === "symlink" ? "disabled" : ""}`}
                role="treeitem"
                aria-level={2}
                key={entry.relativePath}
                onClick={() => entry.kind === "file" && onOpen(root, entry)}
                disabled={entry.kind !== "file"}
                title={entry.relativePath}
                onContextMenu={(event) => onContextMenu(event, root, entry)}
              >
                <span className="tree-spacer" />
                <EntryIcon entry={entry} />
                <span>{entry.name}</span>
              </button>
            ),
          )}
        </div>
      )}
    </section>
  );
}

export function FileTree(props: FileTreeProps) {
  const [context, setContext] = useState<ContextTarget | null>(null);

  useEffect(() => {
    if (!context) return;
    const close = () => setContext(null);
    window.addEventListener("click", close);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("blur", close);
    };
  }, [context]);

  const openContextMenu = (event: React.MouseEvent, root: WorkspaceRoot, entry: DirectoryEntry) => {
    event.preventDefault();
    setContext({ root, entry, x: event.clientX, y: event.clientY });
  };

  const handleTreeKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>('[role="treeitem"]:not([disabled])'),
    );
    const current = (event.target as HTMLElement).closest<HTMLElement>('[role="treeitem"]');
    if (!current) return;
    const index = items.indexOf(current);
    if (index < 0) return;
    const nextIndex = event.key === "Home"
      ? 0
      : event.key === "End"
        ? items.length - 1
        : event.key === "ArrowUp"
          ? Math.max(0, index - 1)
          : Math.min(items.length - 1, index + 1);
    event.preventDefault();
    items[nextIndex]?.focus();
  };

  return (
    <div className="file-tree" role="tree" aria-label="工作区文件" onKeyDown={handleTreeKeyDown}>
      {props.roots.map((root) => (
        <RootSection key={root.id} root={root} {...props} onContextMenu={openContextMenu} />
      ))}
      {context && (
        <div
          className="tree-context-menu"
          style={{ left: Math.min(context.x, window.innerWidth - 205), top: Math.min(context.y, window.innerHeight - 230) }}
          onClick={(event) => event.stopPropagation()}
        >
          {context.entry.kind === "directory" && (
            <>
              <button onClick={() => { props.onCreateItem(context.root, context.entry.relativePath, "file"); setContext(null); }}><FilePlus size={13} /> 新建文件</button>
              <button onClick={() => { props.onCreateItem(context.root, context.entry.relativePath, "directory"); setContext(null); }}><FolderPlus size={13} /> 新建文件夹</button>
              <div className="menu-separator" />
            </>
          )}
          <button onClick={() => { props.onRenameItem(context.root, context.entry); setContext(null); }}><Pencil size={13} /> 重命名</button>
          <button onClick={() => { props.onMoveItem(context.root, context.entry); setContext(null); }}><MoveRight size={13} /> 移动到文件夹…</button>
          <button onClick={() => { props.onRevealItem(context.root, context.entry); setContext(null); }}><ExternalLink size={13} /> 在“访达”中显示</button>
          <button onClick={() => { props.onCopyPath(context.root, context.entry); setContext(null); }}><Copy size={13} /> 复制绝对路径</button>
          <div className="menu-separator" />
          <button className="danger" onClick={() => { props.onTrashItem(context.root, context.entry); setContext(null); }}><Trash2 size={13} /> 移到废纸篓</button>
        </div>
      )}
    </div>
  );
}
