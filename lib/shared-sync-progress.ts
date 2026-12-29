// Initial/full synchronization without a previously verified usable catalog.
// This is not a count of products, binary images or chat history.
export type SharedSyncProgress =
  | {phase: "fetching"; loaded: number; total: number}
  | {phase: "verifying"; loaded: number; total: number}
  | {phase: "reconciling" | "saving"};

export function initialSyncPresentation(progress: SharedSyncProgress | null) {
  if (progress?.phase === "fetching" && progress.total > 0 && progress.loaded < progress.total) {
    // Round down so 99.99% cannot claim 100% while rows are still outstanding.
    const tenths = Math.floor(Math.max(0, progress.loaded) / progress.total * 1000);
    const percentage = Math.min(999, tenths) / 10;
    return {text: percentage.toFixed(1) + "%", percentage};
  }
  if (progress?.phase === "saving") return {text: "端末に保存中…"};
  if (progress?.phase === "reconciling") return {text: "未同期の会計を確認中…"};
  if (progress?.phase === "verifying" || progress?.phase === "fetching")
    return {text: progress.total === 0 ? "同期対象なし・整合性を確認中…" : "整合性を確認中…"};
  return {text: "同期対象を確認中…"};
}
