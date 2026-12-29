/** Read-only registry; only committed, mounted UIs register a draft. */
export type DraftReader = () => string | undefined;
const entries = new Set<DraftReader>();
let nativeExit = false;
function dirty(readers:ReadonlySet<DraftReader> = entries) {
  return [...readers].flatMap(read => {
    const value = read();
    return value === undefined ? [] : [{ read, value }];
  });
}
function unload(e: BeforeUnloadEvent) {
  if (nativeExit || !dirty().length) return;
  // Browsers own this prompt (Safari/iOS may suppress it). Never reload in it.
  e.preventDefault();
  e.returnValue = "";
}
export function registerDraft(read: DraftReader) {
  if (!entries.size && typeof window !== "undefined") window.addEventListener("beforeunload", unload);
  entries.add(read);
  return () => {
    entries.delete(read);
    if (!entries.size && typeof window !== "undefined") window.removeEventListener("beforeunload", unload);
  };
}
export function hasUnsavedDrafts() { return Boolean(dirty().length); }
export async function confirmDiscardApproval(readers: ReadonlySet<DraftReader> = entries):Promise<(()=>boolean)|undefined> {
  const snapshot = dirty(readers);
  if (snapshot.length) {
    const { confirmDiscardChanges } = await import("../components/confirmation-dialog");
    if (!await confirmDiscardChanges()) return undefined;
  }
  const stillCurrent=()=>{
    const current = dirty(readers);
    // A late image/lookup, a different form, or a new edit is not covered by
    // the prior approval. Stay put rather than silently losing the new draft.
    return snapshot.length === current.length &&
      snapshot.every((e, index) => current[index]?.read === e.read && current[index].value === e.value && entries.has(e.read));
  };
  return stillCurrent() ? stillCurrent : undefined;
}
export async function confirmDiscard(readers=entries) {
  return Boolean(await confirmDiscardApproval(readers));
}
export function confirmDiscardExcept(excluded:DraftReader){return confirmDiscard(new Set([...entries].filter(read=>read!==excluded)));}
export function guardUnsaved(action: () => void, readers = entries) {
  if (!dirty(readers).length) { action(); return; }
  void confirmDiscard(readers).then(ok => { if (ok) action(); });
}
/** Call only immediately before an already authorized native navigation. */
export function authorizedReload() {
  nativeExit = true;
  try { window.location.reload(); }
  finally { window.setTimeout(() => { nativeExit = false; }, 0); }
}
