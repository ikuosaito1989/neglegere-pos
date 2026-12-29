"use client";
import {useCallback,useLayoutEffect,useMemo,useRef} from "react";
import {confirmDiscardExcept,guardUnsaved,registerDraft,type DraftReader} from "../lib/unsaved-drafts";

/** A draft reports its exact current signature only while it is unsaved. */
export function useUnsavedGuard(read: DraftReader) {
  const latest = useRef(read);
  useLayoutEffect(() => { latest.current = read; });
  const registered = useCallback(() => latest.current(), []);
  useLayoutEffect(() => registerDraft(registered), [registered]);
  return useMemo(()=>Object.assign((action: () => void) => guardUnsaved(action,new Set([registered])),{confirmOthers:()=>confirmDiscardExcept(registered)}),[registered]);
}
function formSignature(form: HTMLFormElement, extra: unknown) {
  return JSON.stringify([extra,Array.from(form.elements).flatMap(control => {
    if (control instanceof HTMLInputElement) {
      if (control.type === "file" || control.type === "button" || control.type === "submit" || control.type === "reset") return [];
      return [[control.name,control.type,control.value,control.type==="checkbox"||control.type==="radio"?control.checked:undefined]];
    }
    if (control instanceof HTMLSelectElement || control instanceof HTMLTextAreaElement) return [[control.name,control.type,control.value]];
    return [];
  })]);
}
/** Includes uncontrolled controls and state (e.g. processed image bytes/code). */
export function useFormGuard(key: string | undefined, extra?: unknown) {
  const ref = useRef<HTMLFormElement>(null);
  const baseline = useRef<string|undefined>(undefined);
  const latestExtra = useRef(extra);
  useLayoutEffect(() => { latestExtra.current = extra; });
  const markClean = useCallback(() => {
    baseline.current = ref.current ? formSignature(ref.current,latestExtra.current) : undefined;
  }, []);
  useLayoutEffect(markClean,[key,markClean]);
  const guard = useUnsavedGuard(() => {
    if (!key || !ref.current || baseline.current === undefined) return undefined;
    const current=formSignature(ref.current,latestExtra.current);
    return current===baseline.current ? undefined : current;
  });
  return {ref,markClean,guard};
}
