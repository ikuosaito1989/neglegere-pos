import {useDeferredValue,useState} from "react";

/** Keep the text input immediate and show the current IME
 * pre-edit string. A deferred result must not be actionable while it no
 * longer describes the visible query (especially in the register picker). */
export function useProductSearchQuery(query:string){
  const [composition,setComposition]=useState(false);
  const effectiveQuery=useDeferredValue(query);
  return {
    effectiveQuery,
    pending:composition||effectiveQuery!==query,
    compositionEvents:{
      onCompositionStart:()=>setComposition(true),
      onCompositionEnd:()=>setComposition(false),
      onBlur:()=>setComposition(false),
    },
  };
}
