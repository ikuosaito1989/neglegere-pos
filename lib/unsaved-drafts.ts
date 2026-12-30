import {cancelPendingNavigation,cancelDetailPresentation} from "./detail-transition";
import {prepareFreshScrollReload} from "./scroll";
/** Read-only registry; only committed, mounted UIs register a draft. */
export type DraftReader = () => string | undefined;
const entries = new Set<DraftReader>();
const byId=new Map<string,DraftReader>();
let nativeExit = false;
type ReaderSet=ReadonlySet<DraftReader>|(()=>ReadonlySet<DraftReader>);
function dirty(readers:ReaderSet = entries) {
  return [...(typeof readers==="function"?readers():readers)].flatMap(read => {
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
export function registerDraft(id:string,read: DraftReader) {
  if (!entries.size && typeof window !== "undefined") window.addEventListener("beforeunload", unload);
  entries.add(read);
  byId.set(id,read);
  return () => {
    entries.delete(read);
    if(byId.get(id)===read)byId.delete(id);
    if (!entries.size && typeof window !== "undefined") window.removeEventListener("beforeunload", unload);
  };
}
export function hasUnsavedDrafts() { return Boolean(dirty().length); }
export async function confirmDiscardApproval(readers: ReaderSet = entries):Promise<(()=>boolean)|undefined> {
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
export function confirmDiscardExceptId(id:string){return confirmDiscardApproval(()=>new Set([...entries].filter(read=>read!==byId.get(id))));}
export function guardDraft(id:string,action:()=>void){const reader=byId.get(id);guardUnsaved(action,reader?new Set([reader]):new Set());}
export function guardUnsaved(action: () => void, readers = entries) {
  if (!dirty(readers).length) { action(); return; }
  void confirmDiscard(readers).then(ok => { if (ok) action(); });
}
/** Call only immediately before an already authorized native navigation. */
export function authorizedReload(resetScroll=false) {
  // Never leave a captured former scope visible during an authorized reload.
  cancelPendingNavigation();cancelDetailPresentation();
  if(resetScroll)prepareFreshScrollReload();
  nativeExit = true;
  try { window.location.reload(); }
  finally { window.setTimeout(() => { nativeExit = false; }, 0); }
}
