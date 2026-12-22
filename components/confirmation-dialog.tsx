"use client";

import { useEffect, useRef } from "react";
import { create } from "zustand";
import { Button } from "./button";

type Confirmation = { message: string; resolve: (confirmed: boolean) => void };
const useConfirmation = create<{ request: Confirmation | null }>(() => ({
  request: null,
}));

export function confirmAction(message: string): Promise<boolean> {
  if (useConfirmation.getState().request) return Promise.resolve(false);
  return new Promise((resolve) => useConfirmation.setState({ request: { message, resolve } }));
}

export function ConfirmationDialog() {
  const request = useConfirmation((state) => state.request);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (request && !dialog.current?.open) dialog.current?.showModal();
  }, [request]);
  return (
    <dialog
      ref={dialog}
      className="confirmation-dialog"
      aria-labelledby="confirmation-title"
      aria-describedby="confirmation-message"
      onClose={(event) => {
        const confirmed = event.currentTarget.returnValue === "confirmed";
        event.currentTarget.returnValue = "";
        useConfirmation.setState({ request: null });
        request?.resolve(confirmed);
      }}
    >
      <h2 id="confirmation-title">確認</h2>
      <p id="confirmation-message">{request?.message}</p>
      <Button onClick={() => dialog.current?.close("confirmed")}>続ける</Button>
      <Button autoFocus variant="outline" onClick={() => dialog.current?.close()}>
        キャンセル
      </Button>
    </dialog>
  );
}
