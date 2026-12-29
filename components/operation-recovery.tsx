"use client";
import {useEffect,useRef,useState} from "react";
import {AlertCircle} from "lucide-react";
import {useOperationRecovery,closeOperationRecovery,recoverOperation} from "../lib/operation-recovery";
import {Button} from "./button";
import {reportPublicError} from "../lib/public-error";
export function OperationRecovery(){
  const entry=useOperationRecovery(s=>s.recovery);
  const dialog=useRef<HTMLDialogElement>(null),[busy,setBusy]=useState(false);
  useEffect(()=>{
    const node=dialog.current;if(!entry||!node)return;
    const target=document.activeElement;
    node.showModal();
    return()=>{node.close();if(target instanceof HTMLElement&&target.isConnected)target.focus({preventScroll:true});};
  },[entry]);
  if(!entry)return null;
  return <dialog ref={dialog} className="operation-recovery-dialog" aria-label="操作の確認と回復" onCancel={event=>{event.preventDefault();if(!busy)closeOperationRecovery();}}>
    <section role="alert" className="stack"><AlertCircle aria-hidden="true" size={30}/><h2>操作を完了できませんでした</h2><p>{entry.message}</p><p>入力済みの内容や端末に保存された会計データは削除しません。通信状況を確認してください。</p>
    {entry.retry&&<Button disabled={busy} onClick={()=>{if(busy||!entry.retry)return;setBusy(true);void entry.retry().then(closeOperationRecovery).catch(error=>{reportPublicError(error);recoverOperation(error,entry.retry,entry.back);}).finally(()=>setBusy(false));}}>もう一度確認する</Button>}
    <Button variant={entry.retry?"outline":"default"} disabled={busy} onClick={()=>{closeOperationRecovery();entry.back?.();}}>戻る</Button></section>
  </dialog>;
}
