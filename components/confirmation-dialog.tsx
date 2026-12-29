"use client";

import { useEffect, useRef } from "react";
import { create } from "zustand";
import { Button } from "./button";

type Confirmation = { discard?: boolean; message: string; resolve: (confirmed: boolean) => void };
const useConfirmation = create<{ request: Confirmation | null }>(() => ({
  request: null,
}));

export function confirmAction(message: string): Promise<boolean> {
  if (useConfirmation.getState().request) return Promise.resolve(false);
  return new Promise((resolve) => useConfirmation.setState({ request: { message, resolve } }));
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
        if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.current?.close();
      }}
      aria-labelledby="confirmation-title"
      aria-describedby="confirmation-message"
      onClose={(event) => {
        const confirmed = event.currentTarget.returnValue === "confirmed";
        event.currentTarget.returnValue = "";
        useConfirmation.setState({ request: null });
        request?.resolve(confirmed);
      }}
    >
      <h2 id="confirmation-title">{request?.discard ? "変更を破棄しますか？" : "確認"}</h2>
      <p id="confirmation-message">{request?.message}</p>
      {request?.discard ? <>
        <Button key="continue-edit" autoFocus onClick={() => dialog.current?.close()}>編集を続ける</Button>
        <Button key="discard-edit" variant="outline" style={{color:"var(--red)",borderColor:"var(--red)"}} onClick={() => dialog.current?.close("confirmed")}>破棄して戻る</Button>
      </> : <>
        <Button onClick={() => dialog.current?.close("confirmed")}>続ける</Button>
        <Button autoFocus variant="outline" onClick={() => dialog.current?.close()}>キャンセル</Button>
      </>}
    </dialog>
  );
}
