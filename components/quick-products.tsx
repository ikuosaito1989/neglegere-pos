import {useProductImagePriority} from "./use-product-image-priority";
import {SkeletonBlock,SkeletonImage} from "./skeleton";
import {useUnsavedGuard} from "./unsaved-guard";
import { useMemo, useState, useRef, useLayoutEffect, type RefObject } from "react";
import "./quick-products.css";
import { ArrowDown, ArrowUp, ChevronRight, LayoutGrid, Plus, Search, Pin, X, Package } from "lucide-react";
import { Button } from "./button";
import { Paginated } from "./paginated";
import {useShared} from "../lib/shared";
import { db, type Product } from "../lib/db";
import { useLiveQuery } from "dexie-react-hooks";
import type { Line } from "../lib/store";
import { yen } from "../lib/store";
import {formatProductNumber} from "../lib/product-number";
import { QUICK_PRODUCT_LIMIT } from "../lib/quick-product-ranking";
import { quickSelectionMayDisplay, type QuickSelection } from "../lib/quick-products";

// Photos and emoji-generated images use the same local product image row.
// The fixed image slot never consumes the number/name/price width.
function QuickProductThumb({src,pending}:{src?:string;pending?:boolean}){
  const [failed,setFailed]=useState(false);
  return <span className="quick-tile-thumb" aria-hidden="true">
    {src&&!failed?<SkeletonImage src={src} alt="" decoding="async" onError={()=>setFailed(true)}/>:pending?<SkeletonBlock className="quick-tile-image-skeleton"/>:<Package size={16}/>}
  </span>;
}

export function QuickProductCard({selection,loading,loadingFailed,cart,disabled,open,add}:{
  selection?:QuickSelection;loading?:boolean;loadingFailed?:boolean;cart:Line[];disabled:boolean;
  open:()=>void;add:(p:Product)=>void;
}) {

  // Resolve current catalog fields, including the actual number, while
  // preserving the prepared ranking and verified store/user scope.
  const imageKey=selection?JSON.stringify([selection.scope.store,selection.scope.key,selection.scope.role,selection.scope.epoch,selection.ids]):"";
  const productKey=JSON.stringify([imageKey,selection?.catalogVersion,selection?.products.map(p=>[p.id,p.updatedAt,p.productNumber])]);
  const latestProducts=useLiveQuery(async()=>{
    if(!selection||!quickSelectionMayDisplay(selection))return undefined;
    try{
      const products=(await db.products.bulkGet(selection.ids)).filter((p):p is Product=>Boolean(p&&!p.deleted));
      if(!quickSelectionMayDisplay(selection))return undefined;
      return {key:productKey,products};
    }catch{return undefined;}
  },[productKey,selection]);
  const catalog=useMemo(()=>{
    const products=latestProducts?.key===productKey?latestProducts.products:selection?.products??[];
    return new Map(products.filter(p=>!p.deleted).map(p=>[p.id,p]));
  },[latestProducts,productKey,selection]);
  // Re-read only the selected (maximum three) local images when the current
  // shared image download finishes. Never fetch all images or reuse a result
  // across shop/account/role changes, and don't disturb the frozen ranking.
  const fetching=useShared(s=>!!s.active&&s.imageFetchStore===s.active.id&&!s.offline&&!s.error);
  useProductImagePriority(selection?.ids??[],Boolean(selection&&!loading&&quickSelectionMayDisplay(selection)));
  const latestImages=useLiveQuery(async()=>{
    if(!selection||!quickSelectionMayDisplay(selection))return undefined;
    try{
      const rows=await db.productImages.bulkGet(selection.ids);
      const refs=selection.scope.store?await db.sharedImageRefs.bulkGet(selection.ids):[];
      if(!quickSelectionMayDisplay(selection))return undefined;
      return {key:imageKey,fetching,pending:refs.filter(ref=>ref?.pending===1).map(ref=>ref!.id),images:Object.fromEntries(rows.filter(row=>row!==undefined).map(row=>[row.id,row.src]))};
    }catch{return undefined;}
  },[imageKey,fetching]);
  const images=latestImages?.key===imageKey?latestImages.images:selection?.images;
  return <section className="quick-products-card">
    <Button variant="ghost" className="quick-products-list-button" disabled={disabled} onClick={open}>
      <span><LayoutGrid size={20}/>商品一覧から追加</span>
      <span><Search size={19}/><ChevronRight size={17}/></span>
    </Button>
    {Boolean(selection?.ids.length||loading)&&<div className="quick-products-body">
      <div className="quick-products-heading"><b>売れ筋</b><small>{loading?(loadingFailed?"取得待ち":"準備中…"):selection?.ranked?"直近3日間":"登録順・固定商品"}</small></div>
      <div className="quick-products-grid" role="group" aria-label="売れ筋商品" aria-busy={loading||undefined}>
        {loading&&!loadingFailed&&Array.from({length:3},(_,index)=><SkeletonBlock key={index} className="quick-product-placeholder"/>)}
        {!loading&&selection?.ids.map(id=>{
          const p=catalog.get(id);
          const chars=p?typeof Intl.Segmenter==="function"?Array.from(new Intl.Segmenter("ja",{granularity:"grapheme"}).segment(p.name),entry=>entry.segment):Array.from(p.name):[];
          const long=chars.length>12;
          // Long product names can share a prefix. Keep the identifying suffix
          // (capacity/variant) and number rather than hiding every difference.
          const number=formatProductNumber(p?.productNumber);
          const unavailable=!p||p.stock!==null&&(cart.find(line=>line.p.id===id)?.q??0)>=p.stock;
          return <Button key={id} variant="outline" className="quick-product-tile" disabled={disabled||unavailable}
            aria-label={p?p.name+" "+yen(p.price)+" カートに追加"+(number?" No."+number:"")+(selection.pins.includes(id)?"（固定商品）":"")+(unavailable?"（在庫不足）":""):"販売不可"} onClick={()=>p&&add(p)}>
            <span className="quick-tile-image-row"><QuickProductThumb key={p?images?.[id]:undefined} src={p?images?.[id]:undefined}
              pending={!!p&&(latestImages?.key===imageKey?latestImages.pending.includes(id)&&(fetching||latestImages.fetching!==fetching):fetching)}/></span>
            <span className="quick-tile-number-row"><small className={"quick-tile-number"+(number.length>7?" quick-tile-number-wide":"")} aria-hidden={!number||undefined}>{number?"No."+number:""}</small></span>
            <b title={p?.name}>{long?<><span className="quick-tile-name-prefix">{chars.slice(0,6).join("")}</span><span className="quick-tile-name-suffix">…{chars.slice(-5).join("")}</span></>:p?.name??"販売不可"}</b>
            <span className="quick-tile-price-row"><span className={"quick-tile-price"+(p&&yen(p.price).length>=10?" quick-tile-price-wide":"")}>{p?yen(p.price):"―"}</span><span className="quick-tile-plus" aria-hidden="true"><Plus size={13}/></span></span>
          </Button>;
        })}
      </div>
    </div>}
  </section>;
}

export function QuickPinEditor({products,filtered,initial,filterKey,disabled,save,cancel,guardBridgeRef}:{
  products:Product[];filtered:Product[];initial:string[];filterKey:string;disabled:boolean;
  save:(pins:string[])=>Promise<boolean>;cancel:()=>void;guardBridgeRef:RefObject<(action:()=>void)=>void>;
}) {
  const [pins,setPins]=useState(initial);
  const original=useRef(JSON.stringify(initial));
  const guard=useUnsavedGuard(()=>JSON.stringify(pins)===original.current?undefined:JSON.stringify(pins));
  useLayoutEffect(()=>{guardBridgeRef.current=guard;return()=>{guardBridgeRef.current=action=>action()}},[guard,guardBridgeRef]);
  const [saving,setSaving]=useState(false);
  const byId=new Map(products.filter(p=>!p.deleted).map(p=>[p.id,p]));
  const selected=pins.filter(id=>byId.has(id));
  const changeOrder=(index:number,delta:number)=>setPins(previous=>{
    const next=previous.filter(id=>byId.has(id));
    const target=index+delta;
    if(target<0||target>=next.length)return next;
    [next[index],next[target]]=[next[target],next[index]];
    return next;
  });
  return <div className="quick-pin-editor stack">
    <p className="muted">最大3件。この端末・店舗・利用者ごとの設定です。空き枠は売れ筋または登録順で補います。</p>
    <div className="between"><b>固定商品</b><small>{selected.length} / 3</small></div>
    {selected.length===0&&<p className="muted text-sm">固定商品はありません</p>}
    {selected.map((id,index)=><div className="quick-pin-row" key={id}>
      <span className="quick-pin-index">{index+1}</span><b>{byId.get(id)?.name}</b>
      <Button variant="ghost" disabled={disabled||saving||index===0} aria-label={byId.get(id)?.name+"を上へ"} onClick={()=>changeOrder(index,-1)}><ArrowUp size={17}/></Button>
      <Button variant="ghost" disabled={disabled||saving||index===selected.length-1} aria-label={byId.get(id)?.name+"を下へ"} onClick={()=>changeOrder(index,1)}><ArrowDown size={17}/></Button>
      <Button variant="ghost" disabled={disabled||saving} aria-label={byId.get(id)?.name+"の固定を解除"} onClick={()=>setPins(selected.filter(p=>p!==id))}><X size={19}/></Button>
    </div>)}
    <div className="quick-pin-save"><Button disabled={disabled||saving} onClick={async()=>{setSaving(true);try{await save(selected)}finally{setSaving(false)}}}>固定を保存</Button>
    <Button variant="outline" disabled={saving} onClick={()=>guard(cancel)}>キャンセル</Button></div>
    <Paginated key={filterKey} items={filtered.filter(p=>!p.deleted)} label="固定商品候補" render={page=>page.map(p=>{
      const pinned=selected.includes(p.id);
      return <Button key={p.id} variant="outline" className="quick-pin-option" aria-pressed={pinned}
        disabled={disabled||saving||(!pinned&&selected.length>=QUICK_PRODUCT_LIMIT)}
        onClick={()=>setPins(pinned?selected.filter(id=>id!==p.id):[...selected,p.id])}>
        <span><b>{p.name}</b><small>{yen(p.price)}</small></span><span><Pin size={17}/>{pinned?"解除":"固定"}</span>
      </Button>;
    })}/>
  </div>;
}
