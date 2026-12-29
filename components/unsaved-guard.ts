"use client";
import {useCallback,useId,useLayoutEffect,useRef} from "react";
import {confirmDiscardExceptId,guardDraft,registerDraft,type DraftReader} from "../lib/unsaved-drafts";

function useDraftRegistration(read:DraftReader) {
  const id=useId();
  const latest=useRef(read);
  useLayoutEffect(()=>{latest.current=read;});
  useLayoutEffect(()=>registerDraft(id,()=>latest.current()),[id]);
  return id;
}
/** A draft reports its exact current signature only while it is unsaved. */
export function useUnsavedGuard(read: DraftReader) {
  const id=useDraftRegistration(read);
  return useCallback((action:()=>void)=>guardDraft(id,action),[id]);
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
  const id = useDraftRegistration(() => {
    if (!key || !ref.current || baseline.current === undefined) return undefined;
    const current=formSignature(ref.current,latestExtra.current);
    return current===baseline.current ? undefined : current;
  });
  const attach=useCallback((node:HTMLFormElement|null)=>{ref.current=node;},[]);
  const guard=useCallback((action:()=>void)=>guardDraft(id,action),[id]);
  const confirmOthers=useCallback(()=>confirmDiscardExceptId(id),[id]);
  return {attach,markClean,guard,confirmOthers};
}
