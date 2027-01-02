import {useEffect} from "react";
import {prioritizeSharedProductImages,useShared} from "../lib/shared";

/** No network request here: only tell the shared image job which IDs are
 * currently useful. A retained hidden list must not reorder the queue. */
export function useProductImagePriority(ids:readonly string[],active=true){
  const key=JSON.stringify(ids);
  const scope=useShared(s=>s.active?s.active.id+":"+s.active.role+":"+s.offline+":"+Boolean(s.error):"");
  useEffect(()=>{
    if(active&&scope)prioritizeSharedProductImages(JSON.parse(key));
  },[active,key,scope]);
}
export function ProductImagePriority({ids,active=true}:{ids:readonly string[];active?:boolean}){
  useProductImagePriority(ids,active);return null;
}
