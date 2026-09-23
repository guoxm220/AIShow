import type { FileChange } from '../types/workspace';

/** Accumulate every affected path while debouncing a root. */
export class PendingFileChanges {
  private pending = new Map<string, FileChange>();
  add(change: FileChange) {
    const previous = this.pending.get(change.rootId);
    this.pending.set(change.rootId, {
      ...change,
      paths: [...new Set([...(previous?.paths ?? []), ...change.paths])],
    });
  }
  take(rootId: string) {
    const change = this.pending.get(rootId);
    this.pending.delete(rootId);
    return change;
  }
  clear() { this.pending.clear(); }
}
