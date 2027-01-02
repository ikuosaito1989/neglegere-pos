import {SkeletonImage,SkeletonBlock} from "./skeleton";
import {prepareNavigation} from "../lib/navigation-preparation";
import {fail} from "../lib/store";
import { useEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, LockKeyhole, PenLine, X } from "lucide-react";
import { Button } from "./button";
import { db } from "../lib/db";
import { api, remoteId } from "../lib/shared";
import { signatureData,signatureBytes,signatureDimensions } from "../lib/refund-signature";
import { captureRefundScope, refundScopeCurrent, type RefundScope } from "../lib/refund-scope";

// Reuse the validated PNG header dimensions. The existing max/min-height
// and object-fit rules remain authoritative, so signatures are not reduced
// to a small generic skeleton or distorted when loaded.
export function SignatureSkeletonImage({src,...props}:Omit<ComponentProps<typeof SkeletonImage>,"width"|"height"|"className"|"style">){
  const size=useMemo(()=>{try{return signatureDimensions(signatureBytes(src));}catch{return undefined;}},[src]);
  const width=size?.width??320,height=size?.height??100;
  return <SkeletonImage {...props} className="refund-sign-preview" src={src} width={width} height={height} style={{aspectRatio:`${width} / ${height}`,height:"auto"}}/>;
}
export function RefundSignPreview({saleId,refundId}:{saleId:string;refundId:string}) {
  const [scope,setScope] = useState<RefundScope>();
  const [image,setImage] = useState<string>();
  const [error,setError] = useState("");
  const [displayFailed,setDisplayFailed] = useState(false);
  const [loaded,setLoaded] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  function close(){setScope(undefined);setImage(undefined);setError("");setDisplayFailed(false);setLoaded(false);}
  useEffect(()=>{
    if(!scope) return;
    const modal = dialog.current;
    modal?.showModal();
    const authorized = () => refundScopeCurrent(scope);
    const check = ()=>{if(!authorized()) close();};
    const watch=window.setInterval(check,250);
    window.addEventListener("storage",check);
    return()=>{window.clearInterval(watch);window.removeEventListener("storage",check);modal?.close();};
  },[scope,saleId,refundId]);
  return <>
    <Button type="button" variant="outline" onClick={()=>{
      try {
        const current=captureRefundScope();
        void prepareNavigation("refund-sign:"+saleId+":"+refundId,async()=>{
          const signature=current.store?(await api<{signature:string|null}>("refundSignature",{saleId,refundId},current.store,20000,current)).signature:(await db.refundSignatures.get([saleId,refundId]))?.signature;
          if(!signature)return {error:"受領サインが見つかりません。"};
          const parsed=signatureData.safeParse(signature);
          return parsed.success?{image:parsed.data}:{error:"保存済みの受領サインを読み込めませんでした。"};
        },value=>{setLoaded(false);setImage(value.image);setError(value.error??"");setScope(current);},()=>refundScopeCurrent(current),false).catch(()=>fail(Error("受領サインを取得できませんでした（V01）。")));
      }catch(error){fail(error);}
    }}><PenLine aria-hidden="true" size={16}/>署名済み・受領サインを見る</Button>
    {scope && createPortal(<dialog className="refund-sign-view" aria-label="受領サイン" ref={dialog} onCancel={e=>{e.preventDefault();close();}}>
      <div className="between"><h2>受領サイン</h2><Button size="icon" variant="ghost" aria-label="閉じる" onClick={close}><X aria-hidden="true"/></Button></div>
      {remoteId && <span className="refund-sign-privacy"><LockKeyhole size={15} aria-hidden="true"/>管理者のみ閲覧</span>}
      {image ? (displayFailed ? <><p role="alert">この端末で受領サインの画像を表示できません。署名の記録は保持されています。</p><details><summary>サポート用の番号</summary>V03</details><Button variant="outline" onClick={()=>{setLoaded(false);setDisplayFailed(false);}}>再表示</Button></> : <SignatureSkeletonImage alt="記録された受領サイン" src={image} onLoad={()=>setLoaded(true)} onError={()=>{setLoaded(false);setDisplayFailed(true);}}/>) : error ? <p role="alert">{error}</p> : <div role="status" aria-label="受領サインを読み込み中"><SkeletonBlock className="pos-skeleton-signature"/></div>}
      {loaded&&!displayFailed&&image&&<span className="refund-sign-saved"><CheckCircle2 size={17} aria-hidden="true"/>保存済みのサイン</span>}
      <Button onClick={close}>閉じる</Button>
    </dialog>,document.body)}
  </>;
}
