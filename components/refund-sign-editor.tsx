import { editorFragment } from "../lib/platform";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { Button } from "./button";
import { DelayedLoadingOverlay } from "./loading-overlay";
import { signatureMessage, signatureOrigin, signatureUrl, validateSignatureResult, chooseSignatureTransport, signatureRejectCode, type SignatureTransport, type SignatureRejectCode } from "../lib/refund-signature";

const attemptPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Web adapter for the existing Neglegere signature tool. No sale details,
// identity or credential is sent to the editor.
export function RefundSignEditor({session,isCurrent,onCancel,onResult}:{
  session:string; isCurrent:()=>boolean; onCancel:()=>void; onResult:(signature:string)=>void;
}) {
  const modal = useRef<HTMLDialogElement>(null), frame = useRef<HTMLIFrameElement>(null);
  const title = useId();
  const [phase,setPhase] = useState<"connecting"|"editing"|"checking"|"error">("connecting");
  const [childToolbar,setChildToolbar] = useState(false);
  const [diagnostic,setDiagnostic] = useState<SignatureRejectCode>();
  const [byteTransport,setByteTransport] = useState<SignatureTransport>();
  const actions = useRef({isCurrent,onCancel,onResult});
  useLayoutEffect(()=>{ actions.current = {isCurrent,onCancel,onResult}; },[isCurrent,onCancel,onResult]);
  useLayoutEffect(()=>{
    const dialog = modal.current;
    dialog?.showModal();
    let live = true;
    let stage = "connecting";
    let retry = false;
    let transport:SignatureTransport|undefined;
    const attempts = new Set<string>();
    const fail = (code?:SignatureRejectCode)=>{ if(live && stage!=="applied"){setDiagnostic(code);stage="error";setPhase("error");} };
    const timeout = window.setTimeout(()=>fail(),20000);
    const send = (type:string,more:Record<string,unknown>={},version:1|2=1)=>frame.current?.contentWindow?.postMessage({type,version,session,...more},signatureOrigin);
    const receive = (event: MessageEvent) => {
      if (!live || stage==="applied" || stage==="error") return;
      const message = signatureMessage(event,frame.current?.contentWindow ?? null,session);
      if (!message) return;
      if (!actions.current.isCurrent()){actions.current.onCancel();return;}
      if(message.type==="pos-refund-sign:ready" && stage==="connecting"){
        window.clearTimeout(timeout);
        retry=message.retry===true;
        transport=retry?chooseSignatureTransport(message.transports):undefined;
        setByteTransport(transport);
        // New child owns the single visible toolbar. Hide outer heading before
        // initialization; never resize the iframe on fullscreen/preview toggles.
        setChildToolbar(retry);
        stage="editing";setPhase("editing");
        send("pos-refund-sign:init",retry?{retry:true,...(transport?{transport}:{})}:{});
      } else if(message.type==="pos-refund-sign:cancel") actions.current.onCancel();
      else if(message.type==="pos-refund-sign:error") fail();
      else if(message.type==="pos-refund-sign:result" && stage==="editing"){
        const attempt = message.attempt;
        if(retry){
          if(typeof attempt!=="string" || !attemptPattern.test(attempt) || attempts.has(attempt)) return;
          attempts.add(attempt);
        }
        setDiagnostic(undefined);
        stage="checking";setPhase("checking");
        void validateSignatureResult(message,transport).then(signature=>{
          if(!live || stage!=="checking") return;
          if(!actions.current.isCurrent()){actions.current.onCancel();return;}
          stage="applied";
          if(retry) send("pos-refund-sign:accepted",{attempt},transport?2:1);
          actions.current.onResult(signature);
        }).catch(error=>{
          if(!live || stage!=="checking") return;
          if(!actions.current.isCurrent()){actions.current.onCancel();return;}
          const code=signatureRejectCode(error);
          setDiagnostic(code);
          if(retry) {
            stage="editing";setPhase("editing");
            // The child retains the original preview/strokes until acceptance.
            send("pos-refund-sign:rejected",{attempt,code},transport?2:1);
          } else fail(code);
        });
      }
    };
    const offline = ()=>{if(stage==="connecting")fail();};
    const watch = window.setInterval(()=>{if(!actions.current.isCurrent()) actions.current.onCancel();},300);
    window.addEventListener("message",receive);
    window.addEventListener("offline",offline);
    if(frame.current) frame.current.src=signatureUrl+editorFragment(session);
    return ()=>{live=false;window.clearTimeout(timeout);window.clearInterval(watch);window.removeEventListener("message",receive);window.removeEventListener("offline",offline);dialog?.close();};
  },[session]);
  return createPortal(<dialog className="refund-sign-editor" data-child-toolbar={childToolbar ? "" : undefined} data-signature-transport={byteTransport} ref={modal} aria-labelledby={title}
    onCancel={e=>{e.preventDefault();onCancel();}}>
    <h2 className="sr-only" id={title}>受領サイン</h2>
    {(!childToolbar || phase==="error") && <div className="background-editor-heading"><h2 aria-hidden="true">受領サイン</h2>
      <Button variant="ghost" size="icon" aria-label="受領サインを閉じる" onClick={onCancel}><X aria-hidden="true"/></Button>
    </div>}
    <div className="background-editor-body">
      {phase!=="error" && <iframe title="Neglegere 署名エディター" ref={frame} sandbox="allow-scripts allow-same-origin" referrerPolicy="no-referrer"/>}
      {(phase==="connecting" || phase==="checking") && <div className="background-editor-wait"><DelayedLoadingOverlay label={phase==="connecting"?"署名画面を読み込み中…":"署名を確認中…"}/></div>}
      {childToolbar && phase==="checking" && <Button className="refund-sign-check-cancel" variant="ghost" size="icon" aria-label="受領サインを閉じる" onClick={onCancel}><X aria-hidden="true"/></Button>}
      {phase==="editing" && diagnostic && !byteTransport && <small role="status" className="refund-sign-retry-code">署名画像：{diagnostic}</small>}
      {phase==="error" && <p role="alert" className="background-editor-error">署名画面を利用できません{diagnostic ? "（"+diagnostic+"）" : ""}。閉じて署名なしの返品を続けることもできます。</p>}
    </div>
  </dialog>,document.body);
}
