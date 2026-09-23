export type WorkspaceRoot = {
  id: string;
  name: string;
  path: string;
  available: boolean;
};

export type TransientFile = {
  root: WorkspaceRoot;
  relativePath: string;
  name: string;
  extension: string | null;
  transient: boolean;
};

export type DirectoryEntry = {
  name: string;
  relativePath: string;
  kind: "directory" | "file" | "symlink" | "other";
  extension: string | null;
  size: number;
  modifiedMs: number | null;
  isSymlink: boolean;
};

export type TextDocument = {
  content: string;
  revision: string;
  size: number;
  modifiedMs: number | null;
};

export type BinaryDocument = {
  dataUrl: string;
  mimeType: string;
  revision: string;
  size: number;
};

export type SaveResult = {
  revision: string;
  size: number;
};

export type FileChange = {
  rootId: string;
  paths: string[];
  kind: string;
};

export type SearchResult = {
  rootId: string;
  rootName: string;
  relativePath: string;
  name: string;
  extension: string | null;
};

export type ClipperSettings = {
  rootId: string | null;
  directory: string;
};

export type ClipperNotice = {
  status: "imported" | "error";
  rootId?: string | null;
  relativePath?: string | null;
  name?: string | null;
  message?: string | null;
};

export type ApiError = {
  code: string;
  message: string;
};

export type ViewMode = "source" | "preview" | "split";

export type WorkspaceTab = {
  id: string;
  rootId: string;
  rootName: string;
  relativePath: string;
  name: string;
  extension: string;
  mediaKind: "text" | "image" | "pdf" | "word" | "spreadsheet";
  content: string;
  savedContent: string;
  dataUrl?: string;
  revision: string;
  size: number;
  characterCount?: number;
  mode: ViewMode;
  saving: boolean;
  conflict?: TextDocument;
  missing?: boolean;
  transient?: boolean;
};
