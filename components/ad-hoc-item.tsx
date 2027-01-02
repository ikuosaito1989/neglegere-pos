"use client";
import {dismissCenteredDialog} from "../lib/dialog-dismiss";
import {useUnsavedGuard} from "./unsaved-guard";
import {RequiredMark, RequiredLegend, ActionReason} from "./required-field";
import { useRef, useState, useSyncExternalStore } from "react";
import { Plus, X } from "lucide-react";
import { newAdHocLine } from "../lib/ad-hoc-item";
import { remoteId, useShared } from "../lib/shared";
import type { Line } from "../lib/store";
import { Button } from "./button";
import { useRateOneActive } from "./use-rate-one-active";

const subscribeToShop=()=>()=>{};
export function AdHocItemEntry({disabled, add}: {disabled:boolean; add:(line:Line)=>Promise<boolean>}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const [name,setName]=useState(""), [price,setPrice]=useState(""), [quantity,setQuantity]=useState("1"),
    [tax,setTax]=useState(0), [busy,setBusy]=useState(false), [error,setError]=useState(""), [opened,setOpened]=useState(false);
  const guard=useUnsavedGuard(()=>opened&&(name!==""||price!==""||quantity!=="1"||tax!==0)?JSON.stringify([name,price,quantity,tax]):undefined);
  const selected=useSyncExternalStore(subscribeToShop,()=>remoteId,()=>undefined);
  const available=useShared(s=>selected===null || Boolean(selected&&s.account?.adHocCheckout && s.active?.id===selected && !s.offline && !s.error && !s.pendingCount));
  const canRateOne=useShared(s=>selected===null || s.account?.taxRateOne===true);
  const activeRateOne=useRateOneActive();
  async function submit(e:React.FormEvent) {
    e.preventDefault();
    if(disabled||!available||busy)return;
    setError("");
    if(!/^\d{1,8}$/.test(price)||!/^\d{1,8}$/.test(quantity)||Number(quantity)<1){
      setError("単価と数量を入力してください");return;
    }
    if (tax===1 && (!canRateOne || !activeRateOne)) {
      setError("利用できる税率を指定してください");return;
    }
    setBusy(true);
    try {
      const line=newAdHocLine(name,Number(price),Number(quantity),tax);
      if(await add(line)) dialog.current?.close();
    } catch {setError("商品名・単価・数量・税率を確認してください");}
    finally {setBusy(false);}
  }
  function open(){
    setName("");setPrice("");setQuantity("1");setTax(0);setError("");setOpened(true);dialog.current?.showModal();
  }
  return <>
    <Button variant="outline" disabled={disabled||!available} aria-haspopup="dialog" onClick={open}><Plus size={20}/>未登録商品を追加</Button>
    {selected && !available && <small>共有店舗で未登録商品を会計するには、オンラインで利用できる状態にしてください。</small>}
    <dialog ref={dialog} className="receipt-preview receipt-editor ad-hoc-editor" aria-label="未登録商品を追加" onClose={()=>setOpened(false)} onCancel={e=>{e.preventDefault();if(!busy)guard(()=>dismissCenteredDialog(dialog.current));}}>{opened&&<>
      <div className="between"><h2>未登録商品を追加</h2><Button variant="ghost" size="icon" aria-label="閉じる" disabled={busy} onClick={()=>guard(()=>dismissCenteredDialog(dialog.current))}><X/></Button></div>
      <p className="muted text-sm">今回の会計だけに追加します。商品登録・在庫管理は行いません。</p>
      <form className="stack" onSubmit={submit}>
        <RequiredLegend />
        <label>商品名<input value={name} maxLength={100} placeholder="未登録商品" onChange={e=>setName(e.target.value)} disabled={busy}/></label>
        <label><span>単価（円） <RequiredMark /></span><input aria-required="true" value={price} inputMode="numeric" placeholder="0" onChange={e=>setPrice(e.target.value.normalize("NFKC").slice(0,16))} disabled={busy}/></label>
        <label><span>数量 <RequiredMark /></span><input aria-required="true" value={quantity} inputMode="numeric" onChange={e=>setQuantity(e.target.value.normalize("NFKC").slice(0,16))} disabled={busy}/></label>
        <label>税込価格の税率<select value={tax} onChange={e=>setTax(Number(e.target.value))} disabled={busy}>
          <option value={0}>税設定なし</option><option value={10}>10％（標準税率）</option><option value={8}>8％（軽減税率）</option>
          <option value={1} disabled={!activeRateOne||!canRateOne}>1％（軽減税率）</option>
        </select></label>
        <div className="between"><b>小計</b><strong>{(Number(price)*Number(quantity)).toLocaleString("ja-JP")}円</strong></div>
        {error&&<p role="alert">{error}</p>}
        <ActionReason id="adhoc-add-reason" reason={!busy&&!disabled&&available&&(price===""?"単価を入力してください。":Number(quantity)<1?"数量を1点以上入力してください。":false)}/><Button aria-describedby={!busy&&!disabled&&available&&(price===""||Number(quantity)<1)?"adhoc-add-reason":undefined} type="submit" disabled={disabled||!available||busy||price===""||Number(quantity)<1}>カートに追加</Button>
      </form>
    </>}
    </dialog>
  </>;
}
