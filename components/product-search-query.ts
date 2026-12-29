import {useDeferredValue,useState} from "react";

/** Keep the text input immediate and do not run fuzzy matching on an IME
 * pre-edit string. A deferred result must not be actionable while it no
 * longer describes the visible query (especially in the register picker). */
export function useProductSearchQuery(query:string){
  const [composition,setComposition]=useState<string|null>(null);
  const committed=composition??query;
  const effectiveQuery=useDeferredValue(committed);
  return {
    effectiveQuery,
    pending:composition!==null||effectiveQuery!==query,
    compositionEvents:{
      onCompositionStart:()=>setComposition(query),
      onCompositionEnd:()=>setComposition(null),
      onBlur:()=>setComposition(null),
    },
  };
}
