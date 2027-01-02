import {useProductImagePriority} from "./use-product-image-priority";
import {useState,useSyncExternalStore,type ReactNode} from "react";
import {ImageOff,Package} from "lucide-react";
import {useLiveQuery} from "dexie-react-hooks";
import {db,type Product} from "../lib/db";
import {remoteId,useShared} from "../lib/shared";
import {sessionHash} from "../lib/shared-offline";
import {authorizedCatalogScope} from "./use-product-catalog";
import {SkeletonBlock,SkeletonImage} from "./skeleton";

function subscribeScope(notify:()=>void){
  const stop=useShared.subscribe(notify);
  window.addEventListener("storage",notify);
  window.addEventListener("pageshow",notify);
  return ()=>{stop();window.removeEventListener("storage",notify);window.removeEventListener("pageshow",notify);};
}
export function usePrintCatalogScope(){return useSyncExternalStore(subscribeScope,authorizedCatalogScope,()=>undefined);}
function Photo({src}:{src:string}){
  const [failed,fail]=useState(false);
  return failed?<ImageOff aria-label="商品画像を読み込めません" size={20}/>:<SkeletonImage src={src} alt="" onError={()=>fail(true)}/>;
}

/** Only the currently rendered page (20 rows) is observed. The catalogue
 * already establishes the allowed IDs, and shared image reads independently
 * verify the same snapshot/cache actor, shop and role before exposing bytes.
 * Never request another image API here; the existing shared queue owns it. */
export function PrintPickerImages({page,open,children}:{
  page:Product[];open:boolean;children:(thumbnail:(id:string)=>ReactNode)=>ReactNode;
}){
  const scope=usePrintCatalogScope();
  const fetching=useShared(s=>!!s.active&&s.imageFetchStore===s.active.id&&!s.offline&&!s.error);
  const ids=page.map(p=>p.id);
  const key=JSON.stringify(ids);
  useProductImagePriority(ids,open&&Boolean(scope));
  const result=useLiveQuery(async()=>{
    if(!open||!scope||authorizedCatalogScope()!==scope)return undefined;
    try{
      const token=remoteId?localStorage.getItem("pos.session"):null;
      const shop=useShared.getState().active;
      const hash=token?await sessionHash(token):undefined;
      if(authorizedCatalogScope()!==scope)return undefined;
      const tables=remoteId?[db.productImages,db.sharedImageRefs,db.sharedSync,db.sharedCache]:[db.productImages];
      return await db.transaction("r",tables,async()=>{
        if(authorizedCatalogScope()!==scope)return undefined;
        if(remoteId){
          if(!shop||!hash)return undefined;
          const [snapshot,cache]=await Promise.all([db.sharedSync.get("snapshot"),db.sharedCache.get("catalog")]);
          const matches=(row?:{shop:{id:string;role:string};tokenHash:string})=>row?.shop.id===shop.id&&row.shop.role===shop.role&&row.tokenHash===hash;
          if(!(snapshot?matches(snapshot):matches(cache))||(useShared.getState().offline&&!matches(cache)))return undefined;
        }
        const rows=await db.productImages.bulkGet(ids);
        const references=remoteId?await db.sharedImageRefs.bulkGet(ids):[];
        if(authorizedCatalogScope()!==scope)return undefined;
        return {scope,key,fetching,images:new Map(rows.filter(row=>row!==undefined).map(row=>[row.id,row.src])),pending:new Set(references.filter(ref=>ref?.pending===1).map(ref=>ref!.id)),failed:false};
      });
    }catch{
      if(authorizedCatalogScope()!==scope)return undefined;
      return {scope,key,fetching,images:new Map<string,string>(),pending:new Set<string>(),failed:true};
    }
  },[open,scope,key,fetching]);

  const ready=open&&scope&&result?.scope===scope&&result.key===key&&authorizedCatalogScope()===scope?result:undefined;
  return <>{children(id=>{
    if(!ready)return <SkeletonBlock className="print-picker-photo-skeleton"/>;
    const src=ready.images.get(id);
    if(src)return <Photo key={src} src={src}/>;
    if(ready.pending.has(id)){
      if(fetching||ready.fetching!==fetching)return <SkeletonBlock className="print-picker-photo-skeleton"/>;
      return <ImageOff aria-label="登録画像は未取得です" size={20}/>;
    }
    return ready.failed?<ImageOff aria-label="商品画像を読み込めません" size={20}/>:<Package aria-hidden="true" size={20}/>;
  })}</>;
}
