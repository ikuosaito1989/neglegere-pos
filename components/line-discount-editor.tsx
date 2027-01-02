import {BottomSheetGrip,dismissBottomSheet} from "./bottom-sheet";
import {useUnsavedGuard} from "./unsaved-guard";
import { useRef, useState, useId, useEffect } from "react";
import { Button } from "./button";
import { type Line, fail, yen, usePOS } from "../lib/store";
import { type DiscountMode, discountYen } from "../lib/checkout-discounts";
import { mutateCartDraft,useCartDrafts } from "../lib/cart-drafts";
import { parseAdjustedAmount } from "../lib/payment-amount";

export function LineDiscountEditor({line,disabled}:{line:Line;disabled:boolean}){
  const dialog=useRef<HTMLDialogElement>(null),id=useId();
  const original=useRef<{line:Line;cartId:string;scope:string}|null>(null);
  const cartId=usePOS(s=>s.id),scope=useCartDrafts(s=>s.scope);
  const [mode,setMode]=useState<DiscountMode>("yen"),[value,setValue]=useState(""),[opened,setOpened]=useState(false);
  const baseline=useRef("");
  const guard=useUnsavedGuard(()=>{const current=JSON.stringify([mode,value]);return opened&&current!==baseline.current?current:undefined});
  const gross=line.p.price*line.q;
  const current=discountYen(gross,line.discount);
  const parsed=parseAdjustedAmount(value||"0",mode==="percent"?100:gross);
  const reduction=parsed===undefined?undefined:discountYen(gross,{mode,value:parsed});
  function open(){
    if(disabled)return;
    original.current={line,cartId,scope};
    baseline.current=JSON.stringify([line.discount?.mode??"yen",line.discount?String(line.discount.value):""]);
    setMode(line.discount?.mode??"yen");
    setValue(line.discount?String(line.discount.value):"");
    setOpened(true);
    dialog.current?.showModal();
  }
  async function save(){
    const expected=original.current;
    if(!expected||parsed===undefined||disabled)return;
    try{
      await mutateCartDraft(cart=>{
        const target=cart.cart.find(l=>l.p.id===expected.line.p.id);
        if(cart.id!==expected.cartId||useCartDrafts.getState().scope!==expected.scope||!target||target.q!==expected.line.q||target.p.price!==expected.line.p.price||JSON.stringify(target.discount)!==JSON.stringify(expected.line.discount))
          throw Error("カートが変わりました。値引きを確認し直してください");
        return {...cart,cart:cart.cart.map(l=>l.p.id===expected.line.p.id?{...l,discount:parsed?{mode,value:parsed}:undefined}:l)};
      });
      dialog.current?.close();
    }catch(e){fail(e);}
  }
  useEffect(()=>{if(dialog.current?.open&&(original.current?.scope!==scope||original.current?.cartId!==cartId))dialog.current.close();},[scope,cartId]);
  return <>
    <button type="button" className="line-discount-trigger" aria-label={line.p.name+"の商品値引き"} disabled={disabled} onClick={open}>
      {line.discount? (line.discount?.mode==="percent"?line.discount.value+"%割引 ":"値引き ")+ "−"+yen(current):"商品値引き"}
    </button>
    <dialog data-sheet-panel ref={dialog} className="payment-amount-editor" aria-labelledby={id+"-title"} onClose={()=>{original.current=null;setOpened(false);}} onCancel={e=>{e.preventDefault();if(!disabled)guard(()=>dismissBottomSheet(dialog.current,()=>dialog.current?.close()));}}>
      {opened&&<div className="payment-amount-content stack">
        <BottomSheetGrip/>
        <div className="between"><h2 id={id+"-title"}>商品値引き</h2><Button type="button" data-sheet-dismiss disabled={disabled} variant="ghost" onClick={()=>guard(()=>dismissBottomSheet(dialog.current,()=>dialog.current?.close()))}>閉じる</Button></div>
        <b>{line.p.name} × {line.q}点</b>
        <div className="between"><span>商品金額</span><b>{yen(gross)}</b></div>
        <form className="stack" onSubmit={e=>{e.preventDefault();void save();}}>
          <label>値引き方法<select aria-label="値引き方法" value={mode} onChange={e=>{setMode(e.target.value as DiscountMode);setValue("");}}><option value="yen">金額（円）</option><option value="percent">割引率（%）</option></select></label>
          <label>{mode==="percent"?"割引率（%）":"値引き金額（円）"}<input inputMode="numeric" value={value} placeholder="0" onChange={e=>setValue(e.target.value)} maxLength={15}/></label>
          {parsed===undefined&&<small id={id+"-error"} role="alert">0〜{mode==="percent"?"100%":yen(gross)}の整数を入力してください。</small>}
          <small>この商品の合計金額から先に値引きします。割引額の1円未満は切り捨てます。</small>
          <div className="between"><span>値引き後</span><strong>{reduction===undefined?"—":yen(gross-reduction)}</strong></div>
          <Button type="submit" aria-describedby={parsed===undefined?id+"-error":undefined} disabled={disabled||parsed===undefined}>値引きを反映</Button>
          <Button type="button" variant="outline" onClick={()=>setValue("0")}>値引きを解除する</Button>
        </form>
      </div>}
    </dialog>
  </>;
}
