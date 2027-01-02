"use client";
import {dismissCenteredDialog} from "../lib/dialog-dismiss";

import { useEffect, useRef } from "react";
import { create } from "zustand";
import { Button } from "./button";

type ConfirmationOptions = { confirmLabel?:string;cancelLabel?:string;rows?:{label:string;amount:string;state?:"success"|"warning"}[] };
type Confirmation = ConfirmationOptions & { discard?: boolean; message: string; resolve: (confirmed: boolean) => void };
const useConfirmation = create<{ request: Confirmation | null }>(() => ({
  request: null,
}));

export function confirmAction(message: string, options:ConfirmationOptions={}): Promise<boolean> {
  if (useConfirmation.getState().request) return Promise.resolve(false);
  return new Promise((resolve) => useConfirmation.setState({ request: { ...options, message, resolve } }));
}

export function confirmDiscardChanges(): Promise<boolean> {
  if (useConfirmation.getState().request) return Promise.resolve(false);
  return new Promise(resolve => useConfirmation.setState({ request: {
    discard: true,
    message: "保存されていない変更があります。\nこのまま戻ると、入力内容が失われます。",
    resolve,
  } }));
}

export function ConfirmationDialog() {
  const request = useConfirmation((state) => state.request);
  const dialog = useRef<HTMLDialogElement>(null);
  const expectedClose = useRef(0);
  function settle(confirmed:boolean) {
    const current=useConfirmation.getState().request;
    if(!current)return;
    // Release the request synchronously. A rapid second navigation after a
    // user cancellation must not accidentally see the previous request.
    useConfirmation.setState({request:null});
    if(dialog.current?.open){expectedClose.current++;dialog.current.close();}
    current.resolve(confirmed);
  }
  const cancel=()=>dismissCenteredDialog(dialog.current,()=>settle(false));
  useEffect(() => {
    if (request && !dialog.current?.open) {
      dialog.current?.showModal();
      if(request.discard)dialog.current?.querySelector("button")?.focus();
    }
  }, [request]);
  return (
    <dialog
      ref={dialog}
      className="confirmation-dialog"
      onClick={event => {
        if (!request?.discard || event.target !== event.currentTarget) return;
        const box = event.currentTarget.getBoundingClientRect();
        if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) cancel();
      }}
      aria-labelledby="confirmation-title"
      aria-describedby="confirmation-message"
      onCancel={event=>{event.preventDefault();cancel();}}
      onClose={()=>{if(expectedClose.current>0){expectedClose.current--;return;}settle(false);}}
    >
      <h2 id="confirmation-title" style={request?.discard?{justifyContent:"center",textAlign:"center"}:undefined}>{request?.discard ? "変更を破棄しますか？" : "確認"}</h2>
      {request?.rows&&<div className="confirmation-summary">{request.rows.map(row=><div key={row.label} data-state={row.state}><span>{row.label}</span><strong>{row.amount}</strong></div>)}</div>}
      <p id="confirmation-message">{request?.message}</p>
      {request?.discard ? <>
        <Button key="continue-edit" autoFocus onClick={cancel}>編集を続ける</Button>
        <Button key="discard-edit" variant="outline" style={{color:"var(--red)",borderColor:"var(--red)"}} onClick={() => settle(true)}>破棄して戻る</Button>
      </> : <>
        <Button onClick={() => settle(true)}>{request?.confirmLabel??"続ける"}</Button>
        <Button autoFocus variant="outline" onClick={cancel}>{request?.cancelLabel??"キャンセル"}</Button>
      </>}
    </dialog>
  );
}
