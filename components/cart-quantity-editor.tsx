import {BottomSheetGrip,dismissBottomSheet} from "./bottom-sheet";
import { Minus, Plus, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Button } from "./button";
import { useUnsavedGuard } from "./unsaved-guard";
import { discountYen, safeCartTotals } from "../lib/checkout-discounts";
import { mutateCartDraft, mutateCartDraftForProduct, useCartDrafts, verifiedCartPreferenceScope, type CartValues } from "../lib/cart-drafts";
import type { Product } from "../lib/db";
import { fail, productPrice, usePOS, type Line } from "../lib/store";
import {publicErrorMessage,reportPublicError} from "../lib/public-error";
import {requiresOperationRecovery} from "../lib/operation-recovery";
import {isStorageQuotaError} from "../lib/device-storage";

class QuantityProblem extends Error {}
function quantityLimit(line:Line,stock=line.p.stock){
  return Math.min(stock??99999999,99999999,
    Math.floor(Number.MAX_SAFE_INTEGER/Math.max(1,line.p.price)));
}
function parseQuantity(input:string,limit:number){
  const value=input.normalize("NFKC").trim();
  const q=/^\d{1,16}$/.test(value)?Number(value):NaN;
  return Number.isSafeInteger(q)&&q>0&&q<=limit?q:undefined;
}
function discountAt(line:Line,q:number){
  // Same behavior as the existing minus button: a fixed line reduction
  // greater than the new gross must be removed. Percent reductions remain.
  return line.discount?.mode==="yen"&&line.discount.value>line.p.price*q?undefined:line.discount;
}
type Snapshot={line:Line;cartId:string;scope:string;epoch:number;revision:string|undefined};

export function CartQuantityEditor({line,disabled}:{line:Line;disabled:boolean}){
  const id=useId(),dialog=useRef<HTMLDialogElement>(null),input=useRef<HTMLInputElement>(null);
  const snapshot=useRef<Snapshot|null>(null),working=useRef(false);
  const [snapshotLine,setSnapshotLine]=useState<Line|null>(null);
  const [opened,setOpened]=useState(false),[draft,setDraft]=useState(String(line.q)),[problem,setProblem]=useState(""),[saving,setSaving]=useState(false);
  const cartId=usePOS(s=>s.id),scope=useCartDrafts(s=>s.scope),epoch=useCartDrafts(s=>s.epoch),revision=useCartDrafts(s=>s.revision);
  const cartDiscount=usePOS(s=>s.discount),discountMode=usePOS(s=>s.discountMode);
  const current=snapshotLine??line,limit=quantityLimit(current),parsed=parseQuantity(draft,limit);
  const lineDiscount=parsed===undefined?undefined:discountAt(current,parsed);
  const guard=useUnsavedGuard(()=>opened&&snapshot.current&&draft!==String(snapshot.current.line.q)?draft:undefined);
  function close(){if(!working.current)dialog.current?.close();}
  function open(){
    const state=useCartDrafts.getState(),pos=usePOS.getState();
    if(disabled||!state.ready||state.busy||state.payment||dialog.current?.open||!pos.cart.some(l=>l.p.id===line.p.id&&l.q===line.q))return;
    snapshot.current={line,cartId:pos.id,scope:state.scope,epoch:state.epoch,revision:state.revision};
    flushSync(()=>{setSnapshotLine(line);setDraft(String(line.q));setProblem("");setOpened(true);});
    dialog.current?.showModal();
    input.current?.focus({preventScroll:true});input.current?.select();
  }
  useEffect(()=>{
    if(!opened)return;
    const node=dialog.current,vv=window.visualViewport;
    const measure=()=>{
      node?.style.setProperty("--quantity-viewport-height",(vv?.height??innerHeight)+"px");
      node?.style.setProperty("--quantity-viewport-bottom",Math.max(0,innerHeight-(vv?.height??innerHeight)-(vv?.offsetTop??0))+"px");
    };
    measure();vv?.addEventListener("resize",measure);vv?.addEventListener("scroll",measure);window.addEventListener("resize",measure);
    return()=>{vv?.removeEventListener("resize",measure);vv?.removeEventListener("scroll",measure);window.removeEventListener("resize",measure);node?.style.removeProperty("--quantity-viewport-height");node?.style.removeProperty("--quantity-viewport-bottom");};
  },[opened]);
  useEffect(()=>{
    const previous=snapshot.current;
    if(!working.current&&dialog.current?.open&&(!previous||cartId!==previous.cartId||scope!==previous.scope||epoch!==previous.epoch||revision!==previous.revision)){
      dialog.current.close();
    }
  },[cartId,scope,epoch,revision]);
  async function apply(){
    const original=snapshot.current;
    if(!original||disabled||working.current||parsed===undefined)return;
    if(parsed===original.line.q){close();return;}
    const q=parsed;
    working.current=true;setSaving(true);setProblem("");
    try{
      const preference=await verifiedCartPreferenceScope();
      const update=(cart:CartValues,fresh?:Product)=>{
        preference.verify();
        const state=useCartDrafts.getState(),target=cart.cart.find(l=>l.p.id===original.line.p.id);
        if(preference.key!==original.scope||preference.epoch!==original.epoch||state.revision!==original.revision||cart.id!==original.cartId||!target||
           target.q!==original.line.q||target.p.name!==original.line.p.name||target.p.price!==original.line.p.price||
           (target.p.taxRate??0)!==(original.line.p.taxRate??0)||target.adHoc!==original.line.adHoc)
          throw new QuantityProblem("カートが変わりました。数量を確認し直してください。");
        if(fresh&&(fresh.name!==target.p.name||fresh.price!==target.p.price||(fresh.taxRate??0)!==(target.p.taxRate??0)))
          throw new QuantityProblem("商品が変更されました。商品一覧を確認してください。");
        const stock=fresh?fresh.stock:target.p.stock;
        if(q>quantityLimit(target,stock)){
          throw new QuantityProblem(stock!==null&&q>stock?"在庫が不足しています。数量を確認してください。":"数量の上限を確認してください。");
        }
        const next={...cart,discount:cart.discountMode==="percent"?cart.discount:"",
          cart:cart.cart.map(l=>l.p.id===target.p.id?{...l,p:{...l.p,stock},q,discount:discountAt(l,q)}:l)};
        if(!safeCartTotals(next.cart,next.discount,next.discountMode??"yen"))
          throw new QuantityProblem("数量と会計金額を確認してください。");
        return next;
      };
      if(original.line.adHoc)await mutateCartDraft(update);
      else await mutateCartDraftForProduct(original.line.p.id,preference,update);
      dialog.current?.close();
    }catch(error){
      if(error instanceof QuantityProblem)setProblem(error.message);
      else if(requiresOperationRecovery(error)||isStorageQuotaError(error)){
        // A top-layer input modal must not hide the global recovery screen.
        // The durable cart is unchanged. A new attempt must recheck scope.
        dialog.current?.close();fail(error);
      }else{reportPublicError(error);setProblem(publicErrorMessage(error));}
    }
    finally{working.current=false;setSaving(false);}
  }
  function change(value:string){setDraft(value);setProblem("");}
  return <>
    <Button type="button" size="icon" variant="ghost" className="cart-quantity-value"
      aria-label={line.p.name+"の数量を変更"} aria-haspopup="dialog" disabled={disabled} onClick={open}>{line.q}</Button>
    <dialog data-sheet-panel ref={dialog} className="payment-amount-editor cart-quantity-editor" aria-labelledby={id+"-title"}
      onClose={()=>{snapshot.current=null;setSnapshotLine(null);setOpened(false);setProblem("");}} onCancel={event=>{event.preventDefault();if(!working.current)guard(()=>dismissBottomSheet(dialog.current,close));}}>
      {opened&&<div className="payment-amount-content">
        <BottomSheetGrip/>
        <div className="payment-amount-heading"><h2 id={id+"-title"}>数量を変更</h2><Button data-sheet-dismiss type="button" variant="ghost" size="icon" disabled={saving} aria-label="数量変更を閉じる" onClick={()=>guard(()=>dismissBottomSheet(dialog.current,close))}><X aria-hidden="true"/></Button></div>
        <div className="cart-quantity-product"><b>{current.p.name}</b><div className="between"><span>{productPrice(current.p.price,current.p.taxRate)} / 点</span><small>{current.p.stock===null?"在庫管理なし":"在庫 "+current.p.stock.toLocaleString("ja-JP")+"点"}</small></div></div>
        <form className="stack" onSubmit={event=>{event.preventDefault();void apply();}}>
          <div className="cart-quantity-input">
            <Button type="button" variant="ghost" size="icon" disabled={saving||parsed===undefined||parsed<=1} aria-label="数量を1点減らす" onClick={()=>change(String(parsed!-1))}><Minus aria-hidden="true"/></Button>
            <input ref={input} aria-required="true" aria-label="数量（点）" inputMode="numeric" autoComplete="off" value={draft} maxLength={16}
              disabled={saving} aria-invalid={parsed===undefined||undefined} onChange={event=>change(event.target.value)}/>
            <Button type="button" variant="ghost" size="icon" disabled={saving||parsed===undefined||parsed>=limit} aria-label="数量を1点増やす" onClick={()=>change(String(parsed!+1))}><Plus aria-hidden="true"/></Button>
          </div>
          {parsed===undefined&&<small id={id+"-error"} className="payment-amount-error" role="alert">{limit===0?"在庫がありません。":"1〜"+limit.toLocaleString("ja-JP")+"点の整数を入力してください。"}</small>}
          {problem&&<small className="payment-amount-error" role="alert">{problem}</small>}
          {parsed!==undefined&&parsed!==current.q&&current.discount&&!lineDiscount&&<small>この数量では商品値引き額が商品金額を超えるため、値引きを解除します。</small>}
          {parsed!==undefined&&parsed!==current.q&&discountMode==="yen"&&Number(cartDiscount)>0&&<small>会計全体の金額値引きは解除されます。</small>}
          <div className="between payment-amount-difference" aria-live="polite"><span>小計</span><b>{parsed===undefined?"—":productPrice(current.p.price*parsed-discountYen(current.p.price*parsed,lineDiscount),current.p.taxRate)}</b></div>
          <Button type="submit" aria-describedby={parsed===undefined?id+"-error":undefined} disabled={saving||disabled||parsed===undefined}>反映する</Button>
          <Button type="button" variant="outline" disabled={saving} onClick={()=>dismissBottomSheet(dialog.current,close)}>キャンセル</Button>
        </form>
      </div>}
    </dialog>
  </>;
}
