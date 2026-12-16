import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { PendingFileChanges } from "./services/fileChanges";
import { PreviewBoundary } from "./components/PreviewBoundary";
import { listen } from "@tauri-apps/api/event";
import {
  AlertTriangle,
  ChevronRight,
  ChevronsUp,
  CaseUpper,
  Check,
  Copy,
  FilePlus2,
  FileInput,
  FolderInput,
  FolderOpen,
  HardDrive,
  LoaderCircle,
  List,
  ListTree,
  Minus,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Save,
  Search,
  Scissors,
  Sun,
  X,
} from "lucide-react";
import "./App.css";
import brandIcon from "../src-tauri/icons/icon.png";
import type { EditorAppearance, EditorFont } from "./components/CodeEditor";
import { FileTree } from "./components/FileTree";
import { RendererHost } from "./components/RendererHost";
import { ResizeHandle } from "./components/ResizeHandle";
import { countCharacters } from "./services/content";
import { extractMarkdownHeadings } from "./services/markdown";
import {
  normalizeSidebarWidth,
  normalizeSplitRatio,
  normalizeUiScale,
  SIDEBAR_WIDTH_DEFAULT,
  SPLIT_RATIO_DEFAULT,
  uiScaleDeltaForShortcut,
} from "./services/ui";
import {
  addRoot,
  asApiError,
  chooseFolder,
  chooseFile,
  confirmAction,
  copyAbsolutePath,
  createDirectory,
  createFile,
  getClipperSettings,
  listRoots,
  movePath,
  readBinary,
  readText,
  renamePath,
  removeRoot,
  openTransientFile,
  releaseTransientFile,
  revealInFinder,
  searchFiles,
  takeClipperNotices,
  takeOpenedFiles,
  trashPath,
  updateClipperSettings,
  writeText,
} from "./services/workspace";
import type {
  ClipperNotice,
  ClipperSettings,
  DirectoryEntry,
  FileChange,
  SearchResult,
  TextDocument,
  ViewMode,
  WorkspaceRoot,
  WorkspaceTab,
} from "./types/workspace";

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg"]);
const WORD_EXTENSIONS = new Set(["docx"]);
const SPREADSHEET_EXTENSIONS = new Set(["xlsx", "xls"]);
const PREVIEW_EXTENSIONS = new Set(["md", "markdown", "csv", "html", "htm"]);
const SESSION_KEY = "aishow.session.v1";
const EDITOR_PREFERENCES_KEY = "aishow.editor.v1";
const UI_SCALE_KEY = "aishow.ui-scale.v1";
const LAYOUT_PREFERENCES_KEY = "aishow.layout.v1";
const CodeEditor = lazy(() => import("./components/CodeEditor").then((module) => ({ default: module.CodeEditor })));

type EditorPreferences = {
  appearance: EditorAppearance;
  font: EditorFont;
  fontSize: number;
};

const DEFAULT_EDITOR_PREFERENCES: EditorPreferences = {
  appearance: "dark",
  font: "mono",
  fontSize: 14,
};

function loadEditorPreferences(): EditorPreferences {
  try {
    const stored = JSON.parse(localStorage.getItem(EDITOR_PREFERENCES_KEY) ?? "null") as Partial<EditorPreferences> | null;
    return {
      appearance: stored?.appearance === "light" ? "light" : "dark",
      font: stored?.font === "system" ? "system" : "mono",
      fontSize: Math.min(20, Math.max(12, Number(stored?.fontSize) || DEFAULT_EDITOR_PREFERENCES.fontSize)),
    };
  } catch {
    return DEFAULT_EDITOR_PREFERENCES;
  }
}

function loadUiScale() {
  return normalizeUiScale(Number(localStorage.getItem(UI_SCALE_KEY)) || 1);
}

function loadLayoutPreferences() {
  try {
    const stored = JSON.parse(localStorage.getItem(LAYOUT_PREFERENCES_KEY) ?? "null") as {
      sidebarWidth?: number;
      splitRatio?: number;
    } | null;
    return {
      sidebarWidth: normalizeSidebarWidth(Number(stored?.sidebarWidth) || SIDEBAR_WIDTH_DEFAULT),
      splitRatio: normalizeSplitRatio(Number(stored?.splitRatio) || SPLIT_RATIO_DEFAULT),
    };
  } catch {
    return { sidebarWidth: SIDEBAR_WIDTH_DEFAULT, splitRatio: SPLIT_RATIO_DEFAULT };
  }
}

type TextPrompt = {
  title: string;
  label: string;
  initialValue?: string;
  placeholder?: string;
  confirmLabel: string;
  allowEmpty?: boolean;
};

function tabId(rootId: string, relativePath: string) {
  return `${rootId}:${relativePath}`;
}

function extensionOf(entry: DirectoryEntry) {
  return (entry.extension ?? entry.name.split(".").pop() ?? "").toLowerCase();
}

function initialMode(extension: string): ViewMode {
  return PREVIEW_EXTENSIONS.has(extension.toLowerCase()) ? "preview" : "source";
}

function fileMatchesChange(tab: WorkspaceTab, paths: string[]) {
  return paths.some(
    (path) =>
      path === "" || path === tab.relativePath ||
      (path.length > 0 && tab.relativePath.startsWith(`${path}/`)),
  );
}

async function loadWorkspaceTab(
  root: WorkspaceRoot,
  file: { name: string; relativePath: string; extension?: string | null; mode?: ViewMode },
): Promise<WorkspaceTab> {
  const id = tabId(root.id, file.relativePath);
  const extension = (file.extension ?? file.name.split(".").pop() ?? "").toLowerCase();
  if (IMAGE_EXTENSIONS.has(extension) || extension === "pdf" || WORD_EXTENSIONS.has(extension) || SPREADSHEET_EXTENSIONS.has(extension)) {
    const document = await readBinary(root.id, file.relativePath);
    const mediaKind = extension === "pdf"
      ? "pdf"
      : WORD_EXTENSIONS.has(extension)
        ? "word"
        : SPREADSHEET_EXTENSIONS.has(extension)
          ? "spreadsheet"
          : "image";
    return {
      id,
      rootId: root.id,
      rootName: root.name,
      relativePath: file.relativePath,
      name: file.name,
      extension,
      mediaKind,
      content: "",
      savedContent: "",
      dataUrl: document.dataUrl,
      revision: document.revision,
      size: document.size,
      mode: "preview",
      saving: false,
    };
  }

  const document = await readText(root.id, file.relativePath);
  return {
    id,
    rootId: root.id,
    rootName: root.name,
    relativePath: file.relativePath,
    name: file.name,
    extension,
    mediaKind: "text",
    content: document.content,
    savedContent: document.content,
    characterCount: countCharacters(document.content),
    revision: document.revision,
    size: document.size,
    mode: extension === "json" ? "source" : file.mode ?? initialMode(extension),
    saving: false,
  };
}

function replacePathPrefix(path: string, previous: string, next: string) {
  if (path === previous) return next;
  return path.startsWith(`${previous}/`) ? `${next}${path.slice(previous.length)}` : path;
}

export default function App() {
  const initialLayout = useMemo(loadLayoutPreferences, []);
  const [roots, setRoots] = useState<WorkspaceRoot[]>([]);
  const [tabs, setTabs] = useState<WorkspaceTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [refreshToken, setRefreshToken] = useState(0);
  const [collapseToken, setCollapseToken] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sessionReady, setSessionReady] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickQuery, setQuickQuery] = useState("");
  const [quickResults, setQuickResults] = useState<SearchResult[]>([]);
  const [quickSelection, setQuickSelection] = useState(0);
  const [textPrompt, setTextPrompt] = useState<TextPrompt | null>(null);
  const [textPromptValue, setTextPromptValue] = useState("");
  const [draggedTabId, setDraggedTabId] = useState<string | null>(null);
  const [editorPreferences, setEditorPreferences] = useState(loadEditorPreferences);
  const [uiScale, setUiScale] = useState(loadUiScale);
  const [sidebarWidth, setSidebarWidth] = useState(initialLayout.sidebarWidth);
  const [splitRatio, setSplitRatio] = useState(initialLayout.splitRatio);
  const [editorSettingsOpen, setEditorSettingsOpen] = useState(false);
  const [clipperSettingsOpen, setClipperSettingsOpen] = useState(false);
  const [clipperSettings, setClipperSettings] = useState<ClipperSettings>({ rootId: null, directory: "Clippings" });
  const [clipperSaving, setClipperSaving] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);
  const [copiedTabId, setCopiedTabId] = useState<string | null>(null);
  const [tabMenuOpen, setTabMenuOpen] = useState(false);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [contentSearchToken, setContentSearchToken] = useState(0);
  const [splitScroll, setSplitScroll] = useState({ origin: "source" as "source" | "preview", progress: 0, revision: 0 });
  const tabsRef = useRef(tabs);
  const uiScaleRef = useRef(uiScale);
  const reloadTimers = useRef(new Map<string, number>());
  const pendingChanges = useRef(new PendingFileChanges());
  const reloadGeneration = useRef(new Map<string, number>());
  const openingTabs = useRef(new Set<string>());
  const [unsavedPrompt, setUnsavedPrompt] = useState<string[] | null>(null);
  const [guardSaving, setGuardSaving] = useState(false);
  const unsavedResolver = useRef<((choice: "save" | "discard" | "cancel") => void) | null>(null);
  const lifecycleBusy = useRef(false);
  const openingPaths = useRef(new Set<string>());
  const quickSearchRevision = useRef(0);
  const textPromptResolver = useRef<((value: string | null) => void) | null>(null);
  const splitStageRef = useRef<HTMLDivElement>(null);
  const previewPaneRef = useRef<HTMLElement>(null);
  const syncingPreviewScroll = useRef(false);

  useEffect(() => {
    tabsRef.current = tabs;
  }, [tabs]);

  useEffect(() => {
    localStorage.setItem(EDITOR_PREFERENCES_KEY, JSON.stringify(editorPreferences));
  }, [editorPreferences]);

  useEffect(() => {
    uiScaleRef.current = uiScale;
    localStorage.setItem(UI_SCALE_KEY, String(uiScale));
  }, [uiScale]);

  useEffect(() => {
    localStorage.setItem(LAYOUT_PREFERENCES_KEY, JSON.stringify({ sidebarWidth, splitRatio }));
  }, [sidebarWidth, splitRatio]);

  useEffect(() => {
    setOutlineOpen(false);
  }, [activeTabId]);

  useEffect(() => {
    if (splitScroll.origin !== "source") return;
    const pane = previewPaneRef.current;
    if (!pane) return;
    syncingPreviewScroll.current = true;
    pane.scrollTop = (pane.scrollHeight - pane.clientHeight) * splitScroll.progress;
    window.requestAnimationFrame(() => { syncingPreviewScroll.current = false; });
  }, [splitScroll]);

  useEffect(() => {
    if (!editorSettingsOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setEditorSettingsOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [editorSettingsOpen]);

  const showError = useCallback((message: string) => {
    setError(message);
    window.setTimeout(() => setError((current) => (current === message ? null : current)), 5000);
  }, []);

  const showSuccess = useCallback((message: string) => {
    setSuccess(message);
    window.setTimeout(() => setSuccess((current) => (current === message ? null : current)), 4200);
  }, []);

  const adjustUiScale = useCallback((delta: number) => {
    const nextScale = normalizeUiScale(uiScaleRef.current + delta);
    uiScaleRef.current = nextScale;
    setUiScale(nextScale);
    showSuccess(`界面缩放 ${Math.round(nextScale * 100)}%`);
  }, [showSuccess]);

  const handleSplitPointerPosition = useCallback((clientX: number) => {
    const stage = splitStageRef.current;
    if (!stage) return;
    const bounds = stage.getBoundingClientRect();
    if (bounds.width <= 0) return;
    setSplitRatio(normalizeSplitRatio((clientX - bounds.left) / bounds.width));
  }, []);

  const updateTabCharacterCount = useCallback((tabId: string, characterCount: number) => {
    setTabs((current) => {
      const target = current.find((tab) => tab.id === tabId);
      if (!target || target.characterCount === characterCount) return current;
      return current.map((tab) => tab.id === tabId ? { ...tab, characterCount } : tab);
    });
  }, []);

  const askForText = useCallback((prompt: TextPrompt) => {
    setTextPrompt(prompt);
    setTextPromptValue(prompt.initialValue ?? "");
    return new Promise<string | null>((resolve) => {
      textPromptResolver.current = resolve;
    });
  }, []);

  const settleTextPrompt = (value: string | null) => {
    textPromptResolver.current?.(value);
    textPromptResolver.current = null;
    setTextPrompt(null);
  };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const availableRoots = await listRoots();
        if (cancelled) return;
        setRoots(availableRoots);
        const raw = localStorage.getItem(SESSION_KEY);
        if (!raw) return;
        const saved = JSON.parse(raw) as {
          tabs?: Array<{ rootId: string; relativePath: string; name: string; extension: string; mode: ViewMode }>;
          activeTabId?: string | null;
          sidebarOpen?: boolean;
        };
        if (typeof saved.sidebarOpen === "boolean") setSidebarOpen(saved.sidebarOpen);
        const restored = (
          await Promise.all(
            (saved.tabs ?? []).slice(0, 20).map(async (item) => {
              const root = availableRoots.find((candidate) => candidate.id === item.rootId);
              if (!root?.available) return null;
              try {
                return await loadWorkspaceTab(root, item);
              } catch {
                return null;
              }
            }),
          )
        ).filter((tab): tab is WorkspaceTab => tab !== null);
        if (cancelled) return;
        setTabs(restored);
        setActiveTabId(
          restored.some((tab) => tab.id === saved.activeTabId)
            ? saved.activeTabId ?? null
            : restored[restored.length - 1]?.id ?? null,
        );
      } catch (reason) {
        if (!cancelled) showError(asApiError(reason).message);
      } finally {
        if (!cancelled) setSessionReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [showError]);

  useEffect(() => {
    if (!sessionReady) return;
    localStorage.setItem(
      SESSION_KEY,
      JSON.stringify({
        tabs: tabs.filter((tab) => !tab.transient).map(({ rootId, relativePath, name, extension, mode }) => ({
          rootId,
          relativePath,
          name,
          extension,
          mode,
        })),
        activeTabId,
        sidebarOpen,
      }),
    );
  }, [activeTabId, sessionReady, sidebarOpen, tabs]);

  useEffect(() => {
    if (!quickOpen) return;
    const query = quickQuery.trim();
    const revision = ++quickSearchRevision.current;
    if (!query) {
      setQuickResults(tabsRef.current.map((tab) => ({
        rootId: tab.rootId,
        rootName: tab.rootName,
        relativePath: tab.relativePath,
        name: tab.name,
        extension: tab.extension || null,
      })));
      setQuickSelection(0);
      return;
    }
    const timer = window.setTimeout(() => {
      searchFiles(query)
        .then((results) => {
          if (quickSearchRevision.current !== revision) return;
          setQuickResults(results);
          setQuickSelection(0);
        })
        .catch((reason) => {
          if (quickSearchRevision.current === revision) showError(asApiError(reason).message);
        });
    }, 220);
    return () => window.clearTimeout(timer);
  }, [quickOpen, quickQuery, showError]);

  const reloadChangedTabs = useCallback(
    async (change: FileChange) => {
      const affected = tabsRef.current.filter(
        (tab) => tab.rootId === change.rootId && fileMatchesChange(tab, change.paths),
      );
      for (const tab of affected) {
        const generation = (reloadGeneration.current.get(tab.id) ?? 0) + 1;
        reloadGeneration.current.set(tab.id, generation);
        const isCurrent = () => reloadGeneration.current.get(tab.id) === generation;
        try {
          if (tab.mediaKind === "text") {
            const next = await readText(tab.rootId, tab.relativePath);
            if (!isCurrent()) continue;
            setTabs((current) =>
              current.map((item) => {
                if (item.id !== tab.id || !isCurrent()) return item;
                if (item.revision === next.revision) return { ...item, missing: false, conflict: undefined };
                if (item.content !== item.savedContent) return { ...item, conflict: next, missing: false };
                return {
                  ...item,
                  content: next.content,
                  savedContent: next.content,
                  characterCount: countCharacters(next.content),
                  revision: next.revision,
                  size: next.size,
                  missing: false,
                  conflict: undefined,
                };
              }),
            );
          } else {
            const next = await readBinary(tab.rootId, tab.relativePath);
            if (!isCurrent()) continue;
            setTabs((current) =>
              current.map((item) =>
                item.id === tab.id
                  ? { ...item, dataUrl: next.dataUrl, revision: next.revision, size: next.size, missing: false }
                  : item,
              ),
            );
          }
        } catch {
          if (!isCurrent()) continue;
          setTabs((current) =>
            current.map((item) => (item.id === tab.id ? { ...item, missing: true } : item)),
          );
        }
      }
    },
    [],
  );

  useEffect(() => {
    const unlistenPromise = listen<FileChange>("workspace://fs-changed", ({ payload }) => {
      setRefreshToken((value) => value + 1);
      pendingChanges.current.add(payload);
      const existing = reloadTimers.current.get(payload.rootId);
      if (existing) window.clearTimeout(existing);
      const timer = window.setTimeout(() => {
        const merged = pendingChanges.current.take(payload.rootId);
        if (merged) void reloadChangedTabs(merged);
        reloadTimers.current.delete(payload.rootId);
      }, 220);
      reloadTimers.current.set(payload.rootId, timer);
    });
    const errorPromise = listen<string>("workspace://watcher-error", ({ payload }) => {
      showError(`File watcher: ${payload}`);
    });
    return () => {
      void unlistenPromise.then((unlisten) => unlisten());
      void errorPromise.then((unlisten) => unlisten());
      reloadTimers.current.forEach((timer) => window.clearTimeout(timer));
      pendingChanges.current.clear();
    };
  }, [reloadChangedTabs, showError]);

  useEffect(() => {
    const reconcileOpenFiles = () => {
      const rootIds = new Set(tabsRef.current.map((tab) => tab.rootId));
      for (const rootId of rootIds) {
        void reloadChangedTabs({ rootId, paths: [""], kind: "Focus" });
      }
      setRefreshToken((value) => value + 1);
    };
    window.addEventListener("focus", reconcileOpenFiles);
    return () => window.removeEventListener("focus", reconcileOpenFiles);
  }, [reloadChangedTabs]);

  const activeTab = useMemo(
    () => tabs.find((tab) => tab.id === activeTabId) ?? null,
    [activeTabId, tabs],
  );

  const handleAddRoot = async () => {
    try {
      const path = await chooseFolder();
      if (!path) return;
      setBusy(true);
      const root = await addRoot(path);
      setRoots((current) =>
        current.some((item) => item.id === root.id) ? current : [...current, root],
      );
    } catch (reason) {
      showError(asApiError(reason).message);
    } finally {
      setBusy(false);
    }
  };

  const openPathInTab = useCallback(async (path: string) => {
    if (openingPaths.current.has(path)) return;
    openingPaths.current.add(path);
    try {
      setBusy(true);
      const selected = await openTransientFile(path);
      const id = tabId(selected.root.id, selected.relativePath);
      if (tabsRef.current.some((tab) => tab.id === id)) {
        setActiveTabId(id);
        return;
      }
      const tab = await loadWorkspaceTab(selected.root, {
        name: selected.name,
        relativePath: selected.relativePath,
        extension: selected.extension,
      });
      setTabs((current) => current.some((item) => item.id === id)
        ? current
        : [...current, { ...tab, transient: selected.transient }]);
      setActiveTabId(id);
    } catch (reason) {
      showError(asApiError(reason).message);
    } finally {
      openingPaths.current.delete(path);
      setBusy(false);
    }
  }, [showError]);

  const handleOpenTransientFile = useCallback(async () => {
    try {
      const path = await chooseFile();
      if (path) await openPathInTab(path);
    } catch (reason) {
      showError(asApiError(reason).message);
    }
  }, [openPathInTab, showError]);

  useEffect(() => {
    if (!sessionReady) return;
    let cancelled = false;
    const openPaths = async (paths: string[]) => {
      for (const path of [...new Set(paths)]) {
        if (cancelled) return;
        await openPathInTab(path);
      }
    };
    const unlistenPromise = listen<string[]>("workspace://open-files", ({ payload }) => {
      void openPaths(payload);
    });
    void unlistenPromise
      .then(() => takeOpenedFiles())
      .then((paths) => openPaths(paths))
      .catch((reason) => showError(asApiError(reason).message));
    return () => {
      cancelled = true;
      void unlistenPromise.then((unlisten) => unlisten());
    };
  }, [openPathInTab, sessionReady, showError]);

  const handleRemoveRoot = async (root: WorkspaceRoot) => {
    if (!(await confirmAction(`要从 AIShow 工作区移除“${root.name}”吗？\n\n磁盘中的文件不会被删除。`, "移除文件夹"))) return;
    try {
      if (!(await protectUnsaved(tabsRef.current.filter((tab) => tab.rootId === root.id)))) return;
      await removeRoot(root.id);
      setRoots((current) => current.filter((item) => item.id !== root.id));
      setTabs((current) => current.filter((tab) => tab.rootId !== root.id));
      if (activeTab?.rootId === root.id) setActiveTabId(null);
    } catch (reason) {
      showError(asApiError(reason).message);
    }
  };

  const handleOpenFile = useCallback(async (root: WorkspaceRoot, entry: DirectoryEntry) => {
    const id = tabId(root.id, entry.relativePath);
    if (tabsRef.current.some((tab) => tab.id === id)) {
      setActiveTabId(id);
      return;
    }

    if (openingTabs.current.has(id)) return;
    openingTabs.current.add(id);
    try {
      setBusy(true);
      const tab = await loadWorkspaceTab(root, {
        name: entry.name,
        relativePath: entry.relativePath,
        extension: extensionOf(entry),
      });
      setTabs((current) => current.some((item) => item.id === id) ? current : [...current, tab]);
      setActiveTabId(id);
    } catch (reason) {
      showError(asApiError(reason).message);
    } finally {
      openingTabs.current.delete(id);
      setBusy(false);
    }
  }, [showError]);

  useEffect(() => {
    if (!sessionReady) return;
    let cancelled = false;
    const handleNotice = async (notice: ClipperNotice) => {
      if (cancelled) return;
      if (notice.status === "error") {
        showError(notice.message || "网页剪藏未能保存。");
        return;
      }
      setRefreshToken((value) => value + 1);
      const root = roots.find((candidate) => candidate.id === notice.rootId);
      if (root && notice.relativePath && notice.name) {
        await handleOpenFile(root, {
          name: notice.name,
          relativePath: notice.relativePath,
          kind: "file",
          extension: "md",
          size: 0,
          modifiedMs: null,
          isSymlink: false,
        });
      }
      showSuccess(`已保存网页剪藏：${notice.name || "Markdown"}`);
    };

    const unlistenPromise = listen<ClipperNotice>("clipper://notice", ({ payload }) => {
      void handleNotice(payload);
    });
    void unlistenPromise
      .then(() => takeClipperNotices())
      .then(async (notices) => {
        for (const notice of notices) await handleNotice(notice);
      })
      .catch((reason) => showError(asApiError(reason).message));
    return () => {
      cancelled = true;
      void unlistenPromise.then((unlisten) => unlisten());
    };
  }, [handleOpenFile, roots, sessionReady, showError, showSuccess]);

  const handleOpenClipperSettings = async () => {
    try {
      const settings = await getClipperSettings();
      setClipperSettings({
        rootId: settings.rootId ?? roots[0]?.id ?? null,
        directory: settings.directory,
      });
      setClipperSettingsOpen(true);
    } catch (reason) {
      showError(asApiError(reason).message);
    }
  };

  const handleSaveClipperSettings = async () => {
    try {
      setClipperSaving(true);
      const saved = await updateClipperSettings(clipperSettings.rootId, clipperSettings.directory);
      setClipperSettings(saved);
      setClipperSettingsOpen(false);
      showSuccess("Clipper 本地收件箱已更新。");
    } catch (reason) {
      showError(asApiError(reason).message);
    } finally {
      setClipperSaving(false);
    }
  };

  const handleCreateItem = async (
    root: WorkspaceRoot,
    parentRelativePath: string,
    kind: "file" | "directory",
  ) => {
    const name = await askForText({
      title: kind === "file" ? "新建文件" : "新建文件夹",
      label: `创建位置：${parentRelativePath || root.name}`,
      placeholder: kind === "file" ? "report.md" : "untitled-folder",
      confirmLabel: "创建",
    });
    if (!name?.trim()) return;
    try {
      const relativePath = kind === "file"
        ? await createFile(root.id, parentRelativePath, name.trim())
        : await createDirectory(root.id, parentRelativePath, name.trim());
      setRefreshToken((value) => value + 1);
      if (kind === "file") {
        await handleOpenFile(root, {
          name: name.trim(),
          relativePath,
          kind: "file",
          extension: name.includes(".") ? name.split(".").pop()!.toLowerCase() : null,
          size: 0,
          modifiedMs: null,
          isSymlink: false,
        });
      }
    } catch (reason) {
      showError(asApiError(reason).message);
    }
  };

  const remapOpenTabs = (rootId: string, previousPath: string, nextPath: string) => {
    const currentActive = activeTabId;
    const active = tabsRef.current.find((tab) => tab.id === currentActive);
    const nextActive = active?.rootId === rootId
      ? tabId(rootId, replacePathPrefix(active.relativePath, previousPath, nextPath))
      : currentActive;
    setTabs((current) =>
      current.map((tab) => {
        if (tab.rootId !== rootId) return tab;
        const relativePath = replacePathPrefix(tab.relativePath, previousPath, nextPath);
        if (relativePath === tab.relativePath) return tab;
        const id = tabId(rootId, relativePath);
        return {
          ...tab,
          id,
          relativePath,
          name: relativePath.split("/").pop() ?? tab.name,
          extension: relativePath.split(".").pop()?.toLowerCase() ?? tab.extension,
        };
      }),
    );
    if (nextActive !== currentActive) setActiveTabId(nextActive);
  };

  const handleRenameItem = async (root: WorkspaceRoot, entry: DirectoryEntry) => {
    const name = await askForText({
      title: "重命名",
      label: entry.relativePath,
      initialValue: entry.name,
      confirmLabel: "重命名",
    });
    if (!name?.trim() || name.trim() === entry.name) return;
    try {
      const nextPath = await renamePath(root.id, entry.relativePath, name.trim());
      remapOpenTabs(root.id, entry.relativePath, nextPath);
      setRefreshToken((value) => value + 1);
    } catch (reason) {
      showError(asApiError(reason).message);
    }
  };

  const handleMoveItem = async (root: WorkspaceRoot, entry: DirectoryEntry) => {
    const destination = await askForText({
      title: `移动“${entry.name}”`,
      label: `请输入 ${root.name} 内的目标文件夹；留空表示根目录`,
      placeholder: "reports/2026",
      confirmLabel: "移动",
      allowEmpty: true,
    });
    if (destination === null) return;
    try {
      const nextPath = await movePath(root.id, entry.relativePath, destination.trim().replace(/^\/+|\/+$/g, ""));
      remapOpenTabs(root.id, entry.relativePath, nextPath);
      setRefreshToken((value) => value + 1);
    } catch (reason) {
      showError(asApiError(reason).message);
    }
  };

  const handleTrashItem = async (root: WorkspaceRoot, entry: DirectoryEntry) => {
    if (!(await confirmAction(`要将“${entry.name}”移到 macOS 废纸篓吗？`, "移到废纸篓"))) return;
    try {
      await trashPath(root.id, entry.relativePath);
      const removedIds = new Set(
        tabsRef.current
          .filter((tab) => tab.rootId === root.id && replacePathPrefix(tab.relativePath, entry.relativePath, "") !== tab.relativePath)
          .map((tab) => tab.id),
      );
      setTabs((current) => current.filter((tab) => !removedIds.has(tab.id)));
      if (activeTabId && removedIds.has(activeTabId)) setActiveTabId(null);
      setRefreshToken((value) => value + 1);
    } catch (reason) {
      showError(asApiError(reason).message);
    }
  };

  const handleRevealItem = (root: WorkspaceRoot, entry: DirectoryEntry) => {
    revealInFinder(root.id, entry.relativePath).catch((reason) => showError(asApiError(reason).message));
  };

  const copyFilePath = (rootId: string, relativePath: string) => {
    void copyAbsolutePath(rootId, relativePath)
      .then(() => {
        setCopiedTabId(tabId(rootId, relativePath));
        showSuccess("已复制绝对路径");
      })
      .catch((reason) => {
        setCopiedTabId(null);
        showError(asApiError(reason).message);
      });
  };

  const handleCopyPath = (root: WorkspaceRoot, entry: DirectoryEntry) => {
    copyFilePath(root.id, entry.relativePath);
  };

  const openQuickResult = async (result: SearchResult) => {
    const existing = tabsRef.current.find((tab) => tab.id === tabId(result.rootId, result.relativePath));
    if (existing) {
      setActiveTabId(existing.id);
      setQuickOpen(false);
      return;
    }
    const root = roots.find((candidate) => candidate.id === result.rootId);
    if (!root) return;
    setQuickOpen(false);
    await handleOpenFile(root, {
      name: result.name,
      relativePath: result.relativePath,
      extension: result.extension,
      kind: "file",
      size: 0,
      modifiedMs: null,
      isSymlink: false,
    });
  };

  const closeTab = async (id: string) => {
    const target = tabsRef.current.find((tab) => tab.id === id);
    if (target && !(await protectUnsaved([target]))) return;
    if (target?.transient) {
      try {
        await releaseTransientFile(target.rootId, target.relativePath);
      } catch (reason) {
        showError(asApiError(reason).message);
      }
    }
    setTabs((current) => {
      const index = current.findIndex((tab) => tab.id === id);
      const next = current.filter((tab) => tab.id !== id);
      if (activeTabId === id) {
        setActiveTabId(next[Math.min(index, next.length - 1)]?.id ?? null);
      }
      return next;
    });
  };

  const closeOtherTabs = async () => {
    if (!activeTabId) return;
    const targets = tabsRef.current.filter((tab) => tab.id !== activeTabId);
    if (!targets.length || !(await protectUnsaved(targets))) return;
    for (const tab of targets) {
      if (!tab.transient) continue;
      try {
        await releaseTransientFile(tab.rootId, tab.relativePath);
      } catch (reason) {
        showError(asApiError(reason).message);
      }
    }
    const closedIds = new Set(targets.map((tab) => tab.id));
    setTabs((current) => current.filter((tab) => !closedIds.has(tab.id)));
    setActiveTabId(activeTabId);
  };

  const selectAdjacentTab = useCallback((direction: -1 | 1) => {
    const currentTabs = tabsRef.current;
    if (!currentTabs.length) return;
    const index = Math.max(0, currentTabs.findIndex((tab) => tab.id === activeTabId));
    const next = currentTabs[(index + direction + currentTabs.length) % currentTabs.length];
    if (next) setActiveTabId(next.id);
  }, [activeTabId]);

  const dropTabBefore = (targetId: string) => {
    if (!draggedTabId || draggedTabId === targetId) return;
    setTabs((current) => {
      const source = current.find((tab) => tab.id === draggedTabId);
      if (!source) return current;
      const withoutSource = current.filter((tab) => tab.id !== draggedTabId);
      const targetIndex = withoutSource.findIndex((tab) => tab.id === targetId);
      if (targetIndex < 0) return current;
      const next = [...withoutSource];
      next.splice(targetIndex, 0, source);
      return next;
    });
    setDraggedTabId(null);
  };

  const updateActiveContent = (content: string) => {
    if (!activeTabId) return;
    setTabs((current) =>
      current.map((tab) => (tab.id === activeTabId ? { ...tab, content, characterCount: countCharacters(content) } : tab)),
    );
  };

  const setActiveMode = (mode: ViewMode) => {
    if (!activeTabId) return;
    setTabs((current) => current.map((tab) => (tab.id === activeTabId ? { ...tab, mode } : tab)));
  };

  const saveTab = useCallback(
    async (tab: WorkspaceTab, expectedRevision = tab.revision) => {
      if (tab.saving) return false;
      if (tab.mediaKind !== "text" || tab.content === tab.savedContent) return true;
      const contentAtSave = tab.content;
      setTabs((current) => current.map((item) => (item.id === tab.id ? { ...item, saving: true } : item)));
      try {
        const result = await writeText(
          tab.rootId,
          tab.relativePath,
          contentAtSave,
          expectedRevision,
        );
        setTabs((current) =>
          current.map((item) =>
            item.id === tab.id
              ? {
                  ...item,
                  savedContent: contentAtSave,
                  revision: result.revision,
                  size: result.size,
                  saving: false,
                  conflict: undefined,
                  missing: false,
                }
              : item,
          ),
        );
        return true;
      } catch (reason) {
        const apiError = asApiError(reason);
        setTabs((current) => current.map((item) => (item.id === tab.id ? { ...item, saving: false } : item)));
        if (apiError.code === "REVISION_CONFLICT") {
          try {
            const external = await readText(tab.rootId, tab.relativePath);
            setTabs((current) =>
              current.map((item) => (item.id === tab.id ? { ...item, conflict: external } : item)),
            );
          } catch {
            showError(apiError.message);
          }
        } else {
          showError(apiError.message);
        }
        return false;
      }
    },
    [showError],
  );

  const protectUnsaved = useCallback(async (candidates: WorkspaceTab[]) => {
    if (unsavedResolver.current) return false;
    if (candidates.some((tab) => tab.saving)) {
      showError("文件正在保存，请稍后再试。");
      return false;
    }
    const dirty = candidates.filter((tab) => tab.content !== tab.savedContent);
    if (!dirty.length) return true;
    setUnsavedPrompt(dirty.map((tab) => tab.name));
    const choice = await new Promise<"save" | "discard" | "cancel">((resolve) => { unsavedResolver.current = resolve; });
    let allowed = choice === "discard";
    try {
      if (choice === "save") {
        setGuardSaving(true);
        allowed = true;
        for (const original of dirty) {
          const current = tabsRef.current.find((tab) => tab.id === original.id);
          if (current && !(await saveTab(current))) { allowed = false; break; }
        }
      }
      return allowed;
    } finally {
      unsavedResolver.current = null;
      setUnsavedPrompt(null);
      setGuardSaving(false);
    }
  }, [saveTab, showError]);

  useEffect(() => {
    let disposed = false;
    const handleExit = async (payload: "close" | "quit") => {
      if (disposed || lifecycleBusy.current) return;
      lifecycleBusy.current = true;
      try {
        if (await protectUnsaved(tabsRef.current)) await invoke("complete_exit", { quit: payload === "quit" });
      } catch (reason) { showError(asApiError(reason).message); }
      finally { lifecycleBusy.current = false; }
    };
    const subscription = listen<"close" | "quit">("workspace://request-exit", ({ payload }) => { void handleExit(payload); });
    void subscription.then(() => invoke<"close" | "quit" | null>("take_exit_request"))
      .then((pending) => { if (pending) void handleExit(pending); })
      .catch((reason) => showError(asApiError(reason).message));
    return () => { disposed = true; void subscription.then((unlisten) => unlisten()); };
  }, [protectUnsaved, showError]);

  useEffect(() => {
    const handleKeydown = (event: KeyboardEvent) => {
      if (unsavedResolver.current) { event.preventDefault(); return; }
      const scaleDelta = uiScaleDeltaForShortcut(event);
      if (scaleDelta !== 0) {
        event.preventDefault();
        adjustUiScale(scaleDelta);
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        const current = tabsRef.current.find((tab) => tab.id === activeTabId);
        if (current) void saveTab(current);
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "p") {
        event.preventDefault();
        setQuickOpen(true);
        setQuickQuery("");
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "o") {
        event.preventDefault();
        void handleOpenTransientFile();
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "b") {
        event.preventDefault();
        setSidebarOpen((value) => !value);
      } else if (
        (event.metaKey || event.ctrlKey)
        && event.key.toLowerCase() === "f"
        && activeTab?.mediaKind === "text"
        && activeTab.mode !== "preview"
        && !quickOpen
      ) {
        event.preventDefault();
        setContentSearchToken((value) => value + 1);
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "w") {
        event.preventDefault();
        if (activeTabId) void closeTab(activeTabId);
      } else if (event.ctrlKey && event.key === "Tab") {
        event.preventDefault();
        selectAdjacentTab(event.shiftKey ? -1 : 1);
      } else if ((event.metaKey || event.ctrlKey) && event.code === "BracketLeft") {
        event.preventDefault();
        selectAdjacentTab(-1);
      } else if ((event.metaKey || event.ctrlKey) && event.code === "BracketRight") {
        event.preventDefault();
        selectAdjacentTab(1);
      } else if (event.key === "Escape") {
        setQuickOpen(false);
        setTabMenuOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeydown);
    return () => window.removeEventListener("keydown", handleKeydown);
  }, [activeTab, activeTabId, adjustUiScale, handleOpenTransientFile, quickOpen, saveTab, selectAdjacentTab]);

  const reloadConflict = (external: TextDocument) => {
    if (!activeTabId) return;
    setTabs((current) =>
      current.map((tab) =>
        tab.id === activeTabId
          ? {
              ...tab,
              content: external.content,
              savedContent: external.content,
              characterCount: countCharacters(external.content),
              revision: external.revision,
              size: external.size,
              conflict: undefined,
            }
          : tab,
      ),
    );
  };

  const canPreview = activeTab
    ? activeTab.mediaKind !== "text" || PREVIEW_EXTENSIONS.has(activeTab.extension.toLowerCase())
    : false;
  const dirtyCount = tabs.filter((tab) => tab.content !== tab.savedContent).length;
  const markdownHeadings = activeTab && ["md", "markdown"].includes(activeTab.extension)
    ? extractMarkdownHeadings(activeTab.content)
    : [];

  const handleOutlineSelect = (headingId: string) => {
    const heading = Array.from(
      previewPaneRef.current?.querySelectorAll<HTMLElement>("[data-heading-id]") ?? [],
    ).find((element) => element.dataset.headingId === headingId);
    heading?.scrollIntoView({ behavior: "smooth", block: "start" });
    setOutlineOpen(false);
  };

  return (
    <div
      className="app-shell"
      style={{
        "--ui-font-scale": uiScale,
        "--sidebar-width": `${sidebarWidth}px`,
      } as CSSProperties}
    >
      <header className="topbar">
        <div className="brand-lockup">
          <img className="brand-glyph" src={brandIcon} alt="" aria-hidden="true" />
          <span className="brand-name">AIShow</span>
        </div>
        <div className="path-rail" aria-label="当前文件路径">
          {activeTab ? (
            <>
              <HardDrive size={13} />
              <span>{activeTab.rootName}</span>
              {activeTab.relativePath.split("/").map((part) => (
                <span className="path-part" key={part}><ChevronRight size={11} />{part}</span>
              ))}
            </>
          ) : (
            <span>本地文件系统是唯一数据源</span>
          )}
        </div>
        <div className="toolbar-actions">
          <button className="toolbar-button clipper-toolbar-button" onClick={() => void handleOpenClipperSettings()} title="设置网页剪藏的本地收件箱">
            <Scissors size={14} /> <span className="responsive-label">网页剪藏</span>
          </button>
          <button className="toolbar-button" onClick={() => void handleOpenTransientFile()} disabled={busy} title="临时打开文件（⌘O）">
            <FileInput size={15} /> <span className="responsive-label">打开文件</span>
          </button>
          <button className="toolbar-button" onClick={handleAddRoot} disabled={busy} title="添加本地文件夹">
            <FolderInput size={15} /> <span className="responsive-label">添加文件夹</span>
          </button>
        </div>
      </header>

      <div className="workspace-frame">
        {sidebarOpen && (
          <aside className="sidebar">
            <div className="sidebar-heading">
              <span>工作区</span>
              <div className="sidebar-heading-actions">
                <button
                  className="icon-button"
                  onClick={() => setCollapseToken((value) => value + 1)}
                  aria-label="收起所有文件夹"
                  title="收起所有文件夹"
                >
                  <ChevronsUp size={14} />
                </button>
                <button
                  className="icon-button"
                  onClick={() => setRefreshToken((value) => value + 1)}
                  aria-label="刷新文件夹"
                  title="刷新文件夹"
                >
                  <RefreshCw size={14} />
                </button>
              </div>
            </div>
            {roots.length ? (
              <FileTree
                roots={roots}
                refreshToken={refreshToken}
                collapseToken={collapseToken}
                onOpen={handleOpenFile}
                onRemoveRoot={handleRemoveRoot}
                onError={showError}
                onCreateItem={handleCreateItem}
                onRenameItem={handleRenameItem}
                onMoveItem={handleMoveItem}
                onTrashItem={handleTrashItem}
                onRevealItem={handleRevealItem}
                onCopyPath={handleCopyPath}
              />
            ) : (
              <div className="sidebar-empty">
                <FolderOpen size={22} />
                <span>尚未添加文件夹</span>
              </div>
            )}
            <button className="add-root-button" onClick={handleAddRoot} disabled={busy}>
              <FolderInput size={14} /> 添加本地文件夹
            </button>
            <div className="sidebar-foot">
              <span className="live-dot" /> 正在监控 {roots.filter((root) => root.available).length} 个目录
            </div>
          </aside>
        )}

        {sidebarOpen && (
          <ResizeHandle
            className="sidebar-resize-handle"
            label="调整侧边栏宽度"
            value={sidebarWidth}
            min={220}
            max={480}
            step={10}
            onChange={(value) => setSidebarWidth(normalizeSidebarWidth(value))}
            onPointerPosition={(clientX) => setSidebarWidth(normalizeSidebarWidth(clientX))}
            onReset={() => setSidebarWidth(SIDEBAR_WIDTH_DEFAULT)}
          />
        )}

        <main className="main-surface">
          <div className="tab-strip">
            <button
              className="sidebar-toggle"
              onClick={() => setSidebarOpen((value) => !value)}
              aria-label={sidebarOpen ? "隐藏侧边栏" : "显示侧边栏"}
              title={`${sidebarOpen ? "隐藏" : "显示"}侧边栏（⌘B）`}
            >
              {sidebarOpen ? <PanelLeftClose size={15} /> : <PanelLeftOpen size={15} />}
            </button>
            <div className="tabs-scroll" role="tablist" aria-label="已打开文件">
              {tabs.map((tab) => {
                const dirty = tab.content !== tab.savedContent;
                return (
                  <div
                    className={`file-tab ${tab.id === activeTabId ? "active" : ""} ${tab.id === draggedTabId ? "dragging" : ""}`}
                    key={tab.id}
                    draggable
                    onDragStart={() => setDraggedTabId(tab.id)}
                    onDragEnd={() => setDraggedTabId(null)}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={() => dropTabBefore(tab.id)}
                  >
                    <button
                      className="tab-main"
                      role="tab"
                      aria-selected={tab.id === activeTabId}
                      title={tab.relativePath}
                      onClick={() => setActiveTabId(tab.id)}
                      onKeyDown={(event) => {
                        if (event.key === "ArrowLeft") selectAdjacentTab(-1);
                        else if (event.key === "ArrowRight") selectAdjacentTab(1);
                      }}
                    >
                      <span className={`file-type type-${tab.extension || "txt"}`}>{(tab.extension || "txt").slice(0, 4)}</span>
                      <span>{tab.name}</span>
                      {dirty && <span className="dirty-dot" aria-label="未保存" />}
                    </button>
                    <button
                      className="tab-close"
                      aria-label={`关闭 ${tab.name}`}
                      title="关闭（⌘W）"
                      onClick={(event) => { event.stopPropagation(); void closeTab(tab.id); }}
                    ><X size={12} /></button>
                  </div>
                );
              })}
            </div>
            {tabs.length > 1 && activeTabId && (
              <button className="close-other-tabs" onClick={() => void closeOtherTabs()} title="关闭除当前文件外的所有标签页">
                关闭其他
              </button>
            )}
            {tabs.length > 0 && (
              <div className="tab-list-wrap">
                <button
                  className="tab-list-button"
                  aria-label="查看全部已打开文件"
                  aria-expanded={tabMenuOpen}
                  title="全部已打开文件"
                  onClick={() => setTabMenuOpen((value) => !value)}
                ><List size={15} /></button>
                {tabMenuOpen && (
                  <div className="tab-list-menu" role="menu">
                    <div className="tab-list-title">已打开文件</div>
                    {tabs.map((tab) => (
                      <button
                        key={tab.id}
                        className={tab.id === activeTabId ? "active" : ""}
                        role="menuitem"
                        onClick={() => {
                          setActiveTabId(tab.id);
                          setTabMenuOpen(false);
                        }}
                      >
                        <span className={`file-type type-${tab.extension || "txt"}`}>{(tab.extension || "txt").slice(0, 4)}</span>
                        <span><strong>{tab.name}</strong><small>{tab.rootName} / {tab.relativePath}</small></span>
                        {tab.content !== tab.savedContent && <span className="dirty-dot" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {activeTab ? (
            <>
              <div className="document-toolbar">
                <button
                  className="document-tool-button"
                  title={`在 Finder 中显示：${activeTab.relativePath}`}
                  aria-label="在 Finder 中显示当前文件"
                  onClick={() => void revealInFinder(activeTab.rootId, activeTab.relativePath)
                    .catch((reason) => showError(asApiError(reason).message))}
                >
                  <FolderOpen size={14} />
                </button>
                <button
                  className="document-tool-button"
                  title={success === "已复制绝对路径" && copiedTabId === activeTab.id ? "已复制绝对路径" : "复制绝对路径"}
                  aria-label="复制当前文件的绝对路径"
                  onClick={() => copyFilePath(activeTab.rootId, activeTab.relativePath)}
                >
                  {success === "已复制绝对路径" && copiedTabId === activeTab.id
                    ? <Check size={14} />
                    : <Copy size={14} />}
                </button>
                <div className="mode-switch" role="tablist" aria-label="内容显示方式">
                  {activeTab.mediaKind === "text" && (
                    <button role="tab" aria-selected={activeTab.mode === "source"} className={activeTab.mode === "source" ? "active" : ""} onClick={() => setActiveMode("source")}>源码</button>
                  )}
                  {canPreview && (
                    <button role="tab" aria-selected={activeTab.mode === "preview"} className={activeTab.mode === "preview" ? "active" : ""} onClick={() => setActiveMode("preview")}>预览</button>
                  )}
                  {activeTab.mediaKind === "text" && canPreview && (
                    <button role="tab" aria-selected={activeTab.mode === "split"} className={activeTab.mode === "split" ? "active" : ""} onClick={() => setActiveMode("split")}>分栏</button>
                  )}
                </div>
                {activeTab.mediaKind === "text" && activeTab.mode !== "preview" && (
                  <button
                    className="document-tool-button"
                    aria-label="在当前文件中查找"
                    title="在当前文件中查找（⌘F）"
                    onClick={() => setContentSearchToken((value) => value + 1)}
                  >
                    <Search size={14} />
                  </button>
                )}
                {markdownHeadings.length > 0 && activeTab.mode !== "source" && (
                  <div className="outline-wrap">
                    <button
                      className={`document-tool-button ${outlineOpen ? "active" : ""}`}
                      aria-label="文档大纲"
                      aria-expanded={outlineOpen}
                      title="文档大纲"
                      onClick={() => setOutlineOpen((open) => !open)}
                    >
                      <ListTree size={14} />
                    </button>
                    {outlineOpen && (
                      <div className="document-outline" role="navigation" aria-label="Markdown 文档大纲">
                        <div className="document-outline-title">文档大纲</div>
                        {markdownHeadings.map((heading) => (
                          <button
                            key={heading.id}
                            style={{ paddingLeft: 9 + (heading.level - 1) * 12 }}
                            onClick={() => handleOutlineSelect(heading.id)}
                          >
                            {heading.text}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {activeTab.mediaKind === "text" && activeTab.mode !== "preview" && (
                  <div className="editor-settings-wrap">
                    <button
                      className={`editor-settings-button ${editorSettingsOpen ? "active" : ""}`}
                      aria-label="编辑器外观"
                      aria-expanded={editorSettingsOpen}
                      title="编辑器外观"
                      onClick={() => setEditorSettingsOpen((open) => !open)}
                    >
                      <CaseUpper size={14} />
                      <span>{editorPreferences.fontSize}</span>
                    </button>
                    {editorSettingsOpen && (
                      <>
                        <button
                          className="editor-settings-backdrop"
                          aria-label="关闭编辑器外观"
                          onClick={() => setEditorSettingsOpen(false)}
                        />
                        <div className="editor-settings-popover" role="dialog" aria-label="编辑器外观">
                          <div className="editor-settings-title">编辑器外观</div>
                          <div className="editor-settings-label">颜色</div>
                          <div className="editor-setting-options">
                            <button
                              className={editorPreferences.appearance === "dark" ? "active" : ""}
                              onClick={() => setEditorPreferences((current) => ({ ...current, appearance: "dark" }))}
                            >
                              <Moon size={13} /> 深色
                              {editorPreferences.appearance === "dark" && <Check size={12} />}
                            </button>
                            <button
                              className={editorPreferences.appearance === "light" ? "active" : ""}
                              onClick={() => setEditorPreferences((current) => ({ ...current, appearance: "light" }))}
                            >
                              <Sun size={13} /> 纸张
                              {editorPreferences.appearance === "light" && <Check size={12} />}
                            </button>
                          </div>
                          <div className="editor-settings-label">字体</div>
                          <div className="editor-setting-options">
                            <button
                              className={editorPreferences.font === "mono" ? "active" : ""}
                              onClick={() => setEditorPreferences((current) => ({ ...current, font: "mono" }))}
                            >
                              <span className="font-sample mono">Aa</span> 等宽
                              {editorPreferences.font === "mono" && <Check size={12} />}
                            </button>
                            <button
                              className={editorPreferences.font === "system" ? "active" : ""}
                              onClick={() => setEditorPreferences((current) => ({ ...current, font: "system" }))}
                            >
                              <span className="font-sample system">Aa</span> 系统
                              {editorPreferences.font === "system" && <Check size={12} />}
                            </button>
                          </div>
                          <div className="editor-settings-label">字号</div>
                          <div className="editor-size-control">
                            <button
                              aria-label="减小编辑器字号"
                              disabled={editorPreferences.fontSize <= 12}
                              onClick={() => setEditorPreferences((current) => ({ ...current, fontSize: Math.max(12, current.fontSize - 1) }))}
                            ><Minus size={13} /></button>
                            <output>{editorPreferences.fontSize} px</output>
                            <button
                              aria-label="增大编辑器字号"
                              disabled={editorPreferences.fontSize >= 20}
                              onClick={() => setEditorPreferences((current) => ({ ...current, fontSize: Math.min(20, current.fontSize + 1) }))}
                            ><Plus size={13} /></button>
                          </div>
                          <p>只改变源码的显示方式，不会改动纯文本文件内容。</p>
                        </div>
                      </>
                    )}
                  </div>
                )}
                <div className="document-meta">
                  <span className="meta-size">{(activeTab.size / 1024).toFixed(activeTab.size < 1024 ? 2 : 1)} KB</span>
                  {typeof activeTab.characterCount === "number" && <span className="meta-characters">{activeTab.characterCount.toLocaleString()} 字符</span>}
                  {activeTab.content !== activeTab.savedContent ? <span className="unsaved">未保存</span> : <span>已保存</span>}
                </div>
                {activeTab.mediaKind === "text" && (
                  <button
                    className="save-button"
                    disabled={activeTab.content === activeTab.savedContent || activeTab.saving}
                    onClick={() => void saveTab(activeTab)}
                  >
                    {activeTab.saving ? <LoaderCircle className="spin" size={14} /> : <Save size={14} />}
                    保存
                  </button>
                )}
              </div>

              {activeTab.conflict && (
                <div className="conflict-banner">
                  <AlertTriangle size={17} />
                  <div><strong>文件已在磁盘中发生变化</strong><span>请选择要保留的版本。</span></div>
                  <button onClick={() => reloadConflict(activeTab.conflict!)}>载入磁盘版本</button>
                  <button
                    className="danger-action"
                    onClick={async () => {
                      if (await confirmAction("要用当前编辑内容覆盖磁盘上的新版本吗？", "覆盖外部修改")) {
                        await saveTab(activeTab, activeTab.conflict!.revision);
                      }
                    }}
                  >保留我的版本</button>
                </div>
              )}
              {activeTab.missing && (
                <div className="missing-banner"><AlertTriangle size={16} /> 该文件已无法从磁盘读取。</div>
              )}

              <div
                ref={splitStageRef}
                className={`document-stage mode-${activeTab.mode}`}
                style={activeTab.mode === "split"
                  ? { gridTemplateColumns: `${splitRatio * 100}% 5px minmax(0, 1fr)` }
                  : undefined}
              >
                {(activeTab.mode === "source" || activeTab.mode === "split") && activeTab.mediaKind === "text" && (
                  <section className="source-pane" aria-label="源码编辑器">
                    <Suspense fallback={<div className="renderer-loading"><LoaderCircle className="spin" size={18} /> 正在载入源码编辑器</div>}>
                      <CodeEditor
                        value={activeTab.content}
                        extension={activeTab.extension}
                        appearance={editorPreferences.appearance}
                        font={editorPreferences.font}
                        fontSize={editorPreferences.fontSize * uiScale}
                        searchRequestToken={contentSearchToken}
                        scrollTarget={activeTab.mode === "split" && splitScroll.origin === "preview"
                          ? { progress: splitScroll.progress, revision: splitScroll.revision }
                          : undefined}
                        onOpenAppearance={() => setEditorSettingsOpen(true)}
                        onScrollProgress={activeTab.mode === "split"
                          ? (progress) => setSplitScroll((current) => ({
                              origin: "source",
                              progress,
                              revision: current.revision + 1,
                            }))
                          : undefined}
                        onError={showError}
                        onChange={updateActiveContent}
                      />
                    </Suspense>
                  </section>
                )}
                {activeTab.mode === "split" && activeTab.mediaKind === "text" && canPreview && (
                  <ResizeHandle
                    className="split-resize-handle"
                    label="调整源码与预览的宽度"
                    value={splitRatio * 100}
                    min={25}
                    max={75}
                    step={5}
                    onChange={(value) => setSplitRatio(normalizeSplitRatio(value / 100))}
                    onPointerPosition={handleSplitPointerPosition}
                    onReset={() => setSplitRatio(SPLIT_RATIO_DEFAULT)}
                  />
                )}
                {(activeTab.mode === "preview" || activeTab.mode === "split" || activeTab.mediaKind !== "text") && (
                  <section
                    ref={previewPaneRef}
                    className="preview-pane"
                    aria-label="内容预览"
                    onScroll={activeTab.mode === "split"
                      ? (event) => {
                          if (syncingPreviewScroll.current) return;
                          const pane = event.currentTarget;
                          const available = pane.scrollHeight - pane.clientHeight;
                          setSplitScroll((current) => ({
                            origin: "preview",
                            progress: available > 0 ? pane.scrollTop / available : 0,
                            revision: current.revision + 1,
                          }));
                        }
                      : undefined}
                  >
                    <PreviewBoundary key={`${activeTab.id}:${activeTab.revision}`}>
                  <RendererHost
                      tab={activeTab}
                      onCharacterCount={updateTabCharacterCount}
                    />
                  </PreviewBoundary>
                  </section>
                )}
              </div>
            </>
          ) : (
            <div className="welcome-stage">
              <div className="welcome-index">FS / 01</div>
              <div className="welcome-copy">
                <span className="eyebrow">AGENT 生成，本地文件直接呈现</span>
                <h1>本地文件。<br />原位呈现。</h1>
                <p>连接任意本地文件夹，即可查看 Markdown、CSV、Word、Excel、JSON 源码、HTML、图片和 PDF。内容不会被导入或复制。</p>
                <button onClick={handleAddRoot} disabled={busy}>
                  {busy ? <LoaderCircle className="spin" size={16} /> : <FolderInput size={16} />}
                  添加文件夹
                </button>
              </div>
              <div className="welcome-protocol">
                <div><span>01</span><strong>浏览</strong><small>按需加载目录</small></div>
                <div><span>02</span><strong>编辑</strong><small>仅修改源码</small></div>
                <div><span>03</span><strong>监控</strong><small>感知外部变化</small></div>
                <div><span>04</span><strong>渲染</strong><small>安全内容预览</small></div>
              </div>
            </div>
          )}
        </main>
      </div>

      <footer className="statusbar">
        <span><span className="live-dot" /> 文件系统已连接</span>
        <span>{busy ? "正在读取磁盘…" : `${tabs.length} 个已打开 · ${dirtyCount} 个未保存`}</span>
        <span>UTF-8 · 最大 10 MB</span>
      </footer>

      {quickOpen && (
        <div className="quick-open-backdrop" onMouseDown={() => setQuickOpen(false)}>
          <div className="quick-open" onMouseDown={(event) => event.stopPropagation()}>
            <div className="quick-input-row">
              <FilePlus2 size={16} />
              <input
                autoFocus
                value={quickQuery}
                onChange={(event) => setQuickQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "ArrowDown") {
                    event.preventDefault();
                    setQuickSelection((value) => Math.min(value + 1, quickResults.length - 1));
                  } else if (event.key === "ArrowUp") {
                    event.preventDefault();
                    setQuickSelection((value) => Math.max(value - 1, 0));
                  } else if (event.key === "Enter" && quickResults[quickSelection]) {
                    event.preventDefault();
                    void openQuickResult(quickResults[quickSelection]);
                  }
                }}
                placeholder="搜索已连接文件夹中的文件"
              />
              <kbd>ESC</kbd>
            </div>
            <div className="quick-results">
              {quickResults.map((result, index) => (
                <button
                  className={index === quickSelection ? "selected" : ""}
                  key={`${result.rootId}:${result.relativePath}`}
                  onMouseEnter={() => setQuickSelection(index)}
                  onClick={() => void openQuickResult(result)}
                >
                  <span className={`file-type type-${result.extension ?? "txt"}`}>{(result.extension ?? "txt").slice(0, 4)}</span>
                  <span><strong>{result.name}</strong><small>{result.rootName} / {result.relativePath}</small></span>
                </button>
              ))}
              {!quickResults.length && <div className="quick-empty">没有匹配的文件</div>}
            </div>
            <div className="quick-hint"><span>↑↓ 选择</span><span>↵ 打开</span><span>按需搜索本地文件</span></div>
          </div>
        </div>
      )}

      {textPrompt && (
        <div className="input-dialog-backdrop" onMouseDown={() => settleTextPrompt(null)}>
          <form
            className="input-dialog"
            onMouseDown={(event) => event.stopPropagation()}
            onSubmit={(event) => {
              event.preventDefault();
              if (textPromptValue.trim() || textPrompt.allowEmpty) {
                settleTextPrompt(textPromptValue);
              }
            }}
          >
            <div className="input-dialog-title">{textPrompt.title}</div>
            <label>{textPrompt.label}</label>
            <input
              autoFocus
              value={textPromptValue}
              placeholder={textPrompt.placeholder}
              onChange={(event) => setTextPromptValue(event.target.value)}
              onKeyDown={(event) => event.key === "Escape" && settleTextPrompt(null)}
            />
            <div className="input-dialog-actions">
              <button type="button" onClick={() => settleTextPrompt(null)}>取消</button>
              <button className="primary" type="submit">{textPrompt.confirmLabel}</button>
            </div>
          </form>
        </div>
      )}

      {clipperSettingsOpen && (
        <div className="input-dialog-backdrop" onMouseDown={() => setClipperSettingsOpen(false)}>
          <form
            className="clipper-settings-dialog"
            onMouseDown={(event) => event.stopPropagation()}
            onSubmit={(event) => {
              event.preventDefault();
              void handleSaveClipperSettings();
            }}
          >
            <div className="clipper-dialog-rail"><Scissors size={15} /><span>WEB → MD</span></div>
            <div className="clipper-dialog-body">
              <div className="clipper-dialog-kicker">本地收件箱</div>
              <div className="input-dialog-title">AIShow Clipper</div>
              <p className="clipper-dialog-intro">浏览器扩展会整理网页正文与来源信息，AIShow 只把 Markdown 写入你指定的本地文件夹。</p>

              <label className="clipper-field">
                <span>工作区</span>
                <select
                  autoFocus
                  value={clipperSettings.rootId ?? ""}
                  onChange={(event) => setClipperSettings((current) => ({ ...current, rootId: event.target.value || null }))}
                >
                  <option value="">选择本地文件夹</option>
                  {roots.filter((root) => root.available).map((root) => (
                    <option key={root.id} value={root.id}>{root.name} — {root.path}</option>
                  ))}
                </select>
              </label>

              <label className="clipper-field">
                <span>收件箱路径</span>
                <input
                  value={clipperSettings.directory}
                  placeholder="Clippings"
                  onChange={(event) => setClipperSettings((current) => ({ ...current, directory: event.target.value }))}
                />
                <small>相对于所选工作区；留空表示工作区根目录。</small>
              </label>

              <div className="clipper-protocol-row">
                <span className="live-dot" />
                <code>aishow://clip</code>
                <span>本地传输</span>
              </div>

              <div className="input-dialog-actions">
                <button type="button" onClick={() => setClipperSettingsOpen(false)}>取消</button>
                <button className="primary" type="submit" disabled={clipperSaving || !clipperSettings.rootId}>
                  {clipperSaving ? "正在保存…" : "保存设置"}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {unsavedPrompt && (
        <div className="unsaved-overlay">
          <div className="unsaved-dialog" role="alertdialog" aria-modal="true" aria-labelledby="unsaved-title" onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Escape" && !guardSaving) unsavedResolver.current?.("cancel");
            if (event.key === "Tab") {
              const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
              const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
              event.preventDefault();
              buttons[(index + (event.shiftKey ? buttons.length - 1 : 1)) % buttons.length]?.focus();
            }
          }}>
            <h2 id="unsaved-title">保存未保存的修改？</h2>
            <p>{unsavedPrompt.join("、")}</p>
            <p>未保存的修改会在关闭后丢失。</p>
            <div>
              <button autoFocus disabled={guardSaving} onClick={() => unsavedResolver.current?.("cancel")}>取消</button>
              <button disabled={guardSaving} onClick={() => unsavedResolver.current?.("discard")}>不保存</button>
              <button disabled={guardSaving} onClick={() => unsavedResolver.current?.("save")}>{guardSaving ? "正在保存…" : "保存并继续"}</button>
            </div>
          </div>
        </div>
      )}
      {success && (
        <div className="success-toast" role="status">
          <Check size={16} />
          <span>{success}</span>
          <button onClick={() => setSuccess(null)}><X size={13} /></button>
        </div>
      )}

      {error && (
        <div className="error-toast" role="alert">
          <AlertTriangle size={16} />
          <span>{error}</span>
          <button onClick={() => setError(null)}><X size={13} /></button>
        </div>
      )}
    </div>
  );
}
