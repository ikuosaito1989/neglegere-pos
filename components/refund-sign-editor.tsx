import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { Button } from "./button";
import { LoadingOverlay } from "./loading-overlay";
import { signatureMessage, signatureOrigin, signatureUrl, validateSignatureBlob } from "../lib/refund-signature";

// Web adapter for the existing Neglegere signature tool. No sale details,
// identity or credential is sent to the editor.
export function RefundSignEditor({session,isCurrent,onCancel,onResult}:{
  session:string; isCurrent:()=>boolean; onCancel:()=>void; onResult:(signature:string)=>void;
}) {
  const modal = useRef<HTMLDialogElement>(null), frame = useRef<HTMLIFrameElement>(null);
  const title = useId();
  const [phase,setPhase] = useState<"connecting"|"editing"|"checking"|"error">("connecting");
  const actions = useRef({isCurrent,onCancel,onResult});
  useLayoutEffect(()=>{ actions.current = {isCurrent,onCancel,onResult}; },[isCurrent,onCancel,onResult]);
  useLayoutEffect(()=>{
    const dialog = modal.current;
    dialog?.showModal();
    let live = true;
    let stage = "connecting";
    const fail = ()=>{ if(live && stage!=="applied"){stage="error";setPhase("error");} };
    const timeout = window.setTimeout(fail,20000);
    const receive = (event: MessageEvent) => {
      if (!live || stage==="applied" || stage==="error") return;
      const message = signatureMessage(event,frame.current?.contentWindow ?? null,session);
      if (!message) return;
      if (!actions.current.isCurrent()){actions.current.onCancel();return;}
      if(message.type==="pos-refund-sign:ready" && stage==="connecting"){
        window.clearTimeout(timeout);
        stage="editing";setPhase("editing");
        frame.current?.contentWindow?.postMessage({type:"pos-refund-sign:init",version:1,session},signatureOrigin);
      } else if(message.type==="pos-refund-sign:cancel") actions.current.onCancel();
      else if(message.type==="pos-refund-sign:error") fail();
      else if(message.type==="pos-refund-sign:result" && stage==="editing"){
        stage="checking";setPhase("checking");
        void validateSignatureBlob(message.image).then(signature=>{
          if(!live || stage!=="checking") return;
          if(!actions.current.isCurrent()){actions.current.onCancel();return;}
          stage="applied";actions.current.onResult(signature);
        }).catch(fail);
      }
    };
    const watch = window.setInterval(()=>{if(!actions.current.isCurrent()) actions.current.onCancel();},300);
    window.addEventListener("message",receive);
    window.addEventListener("offline",fail);
    if(frame.current) frame.current.src=signatureUrl+"#session="+encodeURIComponent(session);
    return ()=>{live=false;window.clearTimeout(timeout);window.clearInterval(watch);window.removeEventListener("message",receive);window.removeEventListener("offline",fail);dialog?.close();};
  },[session]);
  return createPortal(<dialog className="refund-sign-editor" ref={modal} aria-labelledby={title}
    onCancel={e=>{e.preventDefault();onCancel();}}>
    <div className="background-editor-heading"><h2 id={title}>受領サイン</h2>
      <Button variant="ghost" size="icon" aria-label="受領サインを閉じる" onClick={onCancel}><X aria-hidden="true"/></Button>
    </div>
    <div className="background-editor-body">
      {phase!=="error" && <iframe title="Neglegere 署名エディター" ref={frame} sandbox="allow-scripts allow-same-origin" referrerPolicy="no-referrer"/>}
      {(phase==="connecting" || phase==="checking") && <div className="background-editor-wait"><LoadingOverlay label={phase==="connecting"?"署名画面を読み込み中…":"署名を確認中…"}/></div>}
      {phase==="error" && <p role="alert" className="background-editor-error">署名画面を利用できません。閉じて署名なしの返品を続けることもできます。</p>}
    </div>
  </dialog>,document.body);
}
