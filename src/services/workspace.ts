import { invoke } from "@tauri-apps/api/core";
import { confirm, open } from "@tauri-apps/plugin-dialog";
import type {
  ApiError,
  BinaryDocument,
  ClipperNotice,
  ClipperSettings,
  DirectoryEntry,
  SaveResult,
  SearchResult,
  TextDocument,
  TransientFile,
  WorkspaceRoot,
} from "../types/workspace";

export async function chooseFolder(): Promise<string | null> {
  const selected = await open({
    directory: true,
    multiple: false,
    recursive: true,
    title: "添加文件夹到 AIShow",
  });
  return typeof selected === "string" ? selected : null;
}

export async function chooseFile(): Promise<string | null> {
  const selected = await open({
    directory: false,
    multiple: false,
    title: "临时打开文件",
  });
  return typeof selected === "string" ? selected : null;
}

export const confirmAction = (message: string, title = "AIShow") =>
  confirm(message, { title, kind: "warning", okLabel: "继续", cancelLabel: "取消" });

export const listRoots = () => invoke<WorkspaceRoot[]>("list_roots");

export const addRoot = (path: string) =>
  invoke<WorkspaceRoot>("add_root", { path });

export const removeRoot = (rootId: string) =>
  invoke<void>("remove_root", { rootId });

export const openTransientFile = (path: string) =>
  invoke<TransientFile>("open_transient_file", { path });

export const releaseTransientFile = (rootId: string, relativePath: string) =>
  invoke<void>("release_transient_file", { rootId, relativePath });

export const takeOpenedFiles = () => invoke<string[]>("take_opened_files");

export const listDirectory = (rootId: string, relativePath = "") =>
  invoke<DirectoryEntry[]>("list_directory", { rootId, relativePath });

export const readText = (rootId: string, relativePath: string) =>
  invoke<TextDocument>("read_text_file", { rootId, relativePath });

export const readBinary = (rootId: string, relativePath: string) =>
  invoke<BinaryDocument>("read_binary_file", { rootId, relativePath });

export const writeText = (
  rootId: string,
  relativePath: string,
  content: string,
  expectedRevision: string,
) =>
  invoke<SaveResult>("write_text_file", {
    rootId,
    relativePath,
    content,
    expectedRevision,
  });

export const revealInFinder = (rootId: string, relativePath: string) =>
  invoke<void>("reveal_in_finder", { rootId, relativePath });

export const copyAbsolutePath = (rootId: string, relativePath: string) =>
  invoke<void>("copy_absolute_path", { rootId, relativePath });

export const createFile = (rootId: string, parentRelativePath: string, name: string) =>
  invoke<string>("create_file", { rootId, parentRelativePath, name });

export const createDirectory = (rootId: string, parentRelativePath: string, name: string) =>
  invoke<string>("create_directory", { rootId, parentRelativePath, name });

export const renamePath = (rootId: string, relativePath: string, newName: string) =>
  invoke<string>("rename_path", { rootId, relativePath, newName });

export const movePath = (rootId: string, relativePath: string, targetDirectory: string) =>
  invoke<string>("move_path", { rootId, relativePath, targetDirectory });

export const trashPath = (rootId: string, relativePath: string) =>
  invoke<void>("trash_path", { rootId, relativePath });

export const searchFiles = (query: string, limit = 80) =>
  invoke<SearchResult[]>("search_files", { query, limit });

export const getClipperSettings = () =>
  invoke<ClipperSettings>("get_clipper_settings");

export const updateClipperSettings = (rootId: string | null, directory: string) =>
  invoke<ClipperSettings>("update_clipper_settings", { rootId, directory });

export const takeClipperNotices = () =>
  invoke<ClipperNotice[]>("take_clipper_notices");

export function asApiError(error: unknown): ApiError {
  if (typeof error === "object" && error !== null) {
    const candidate = error as Partial<ApiError>;
    if (candidate.code && candidate.message) {
      return { code: candidate.code, message: candidate.message };
    }
  }
  if (typeof error === "string") {
    try {
      const parsed = JSON.parse(error) as Partial<ApiError>;
      if (parsed.code && parsed.message) {
        return { code: parsed.code, message: parsed.message };
      }
    } catch {
      return { code: "UNKNOWN_ERROR", message: error };
    }
  }
  return { code: "UNKNOWN_ERROR", message: "操作未能完成。" };
}

export function parentPath(relativePath: string): string {
  const parts = relativePath.split("/");
  parts.pop();
  return parts.join("/");
}

export function resolveRelative(baseDirectory: string, target: string): string | null {
  if (!target || /^(?:[a-z]+:|\/|#)/i.test(target)) return null;
  const stack = baseDirectory.split("/").filter(Boolean);
  for (const part of target.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!stack.length) return null;
      stack.pop();
    } else {
      try {
        stack.push(decodeURIComponent(part));
      } catch {
        return null;
      }
    }
  }
  return stack.join("/");
}
