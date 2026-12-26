import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { PenLine, X } from "lucide-react";
import { Button } from "./button";
import { db } from "../lib/db";
import { api, remoteId } from "../lib/shared";
import { signatureData } from "../lib/refund-signature";
import { captureRefundScope, refundScopeCurrent, type RefundScope } from "../lib/refund-scope";

export function RefundSignPreview({saleId,refundId}:{saleId:string;refundId:string}) {
  const [scope,setScope] = useState<RefundScope>();
  const [image,setImage] = useState<string>();
  const [error,setError] = useState("");
  const [displayFailed,setDisplayFailed] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  function close(){setScope(undefined);setImage(undefined);setError("");setDisplayFailed(false);}
  useEffect(()=>{
    if(!scope) return;
    const modal = dialog.current;
    modal?.showModal();
    let live = true;
    const authorized = () => refundScopeCurrent(scope);
    const check = ()=>{if(!authorized()) close();};
    const watch=window.setInterval(check,250);
    window.addEventListener("storage",check);
    void (async()=>{
      if(!authorized()) throw Error("店舗を確認してください");
      const signature = scope.store
        ? (await api<{signature:string|null}>("refundSignature",{saleId,refundId},scope.store,20000,scope)).signature
        : (await db.refundSignatures.get([saleId,refundId]))?.signature;
      if(!live || !authorized()) return;
      if(!signature){setError("受領サインが見つかりません（V01）。");return;}
      const parsed=signatureData.safeParse(signature);
      if(!parsed.success){setError("保存済みの受領サインの形式を確認できません（V02）。");return;}
      setImage(parsed.data);
    })().catch(()=>{if(live){if(!authorized()) close(); else setError("受領サインを取得できませんでした（V01）。");}});
    return()=>{live=false;window.clearInterval(watch);window.removeEventListener("storage",check);modal?.close();};
  },[scope,saleId,refundId]);
  return <>
    <Button type="button" variant="outline" onClick={()=>{
      try { const current=captureRefundScope(); setScope(current); }
      catch {return;}
    }}><PenLine aria-hidden="true" size={16}/>署名済み・受領サインを見る</Button>
    {scope && createPortal(<dialog className="refund-sign-view" aria-label="受領サイン" ref={dialog} onCancel={e=>{e.preventDefault();close();}}>
      <div className="between"><h2>受領サイン</h2><Button size="icon" variant="ghost" aria-label="閉じる" onClick={close}><X aria-hidden="true"/></Button></div>
      {image ? (displayFailed ? <><p role="alert">この端末で受領サインの画像を表示できません（V03）。署名の記録は保持されています。</p><Button variant="outline" onClick={()=>setDisplayFailed(false)}>再表示</Button></> : <img className="refund-sign-preview" alt="記録された受領サイン" src={image} onError={()=>setDisplayFailed(true)}/>) : error ? <p role="alert">{error}</p> : <p role="status">読み込み中…</p>}
      {remoteId && <small>管理者のみ閲覧できます。</small>}
      <Button variant="outline" onClick={close}>閉じる</Button>
    </dialog>,document.body)}
  </>;
}
