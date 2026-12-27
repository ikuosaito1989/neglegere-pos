"use client";
import { useLayoutEffect, useRef } from "react";
import HelpChat from "./help-chat";

export default function HelpOverlay({ open, close }: { open: boolean; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const saved = useRef<{ focus: HTMLElement | null; scroll: number; pane: HTMLElement | null; paneScroll: number } | null>(null);
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (open && !node.open) {
      const pane = document.querySelector<HTMLElement>("body > main");
      saved.current = { focus: document.activeElement instanceof HTMLElement ? document.activeElement : null,
        scroll: window.scrollY, pane, paneScroll: pane?.scrollTop ?? 0 };
      node.showModal();
    } else if (!open && node.open) {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      node.close();
      const prior = saved.current;
      saved.current = null;
      if (prior) {
        prior.focus?.focus({ preventScroll: true });
        window.scrollTo({ top: prior.scroll, behavior: "instant" });
        if (prior.pane?.isConnected) prior.pane.scrollTop = prior.paneScroll;
      }
    }
  }, [open]);
  return <dialog className="pos-help-dialog" aria-label="AIヘルプ" ref={dialog}
    onCancel={(event) => { event.preventDefault(); close(); }}>
    <HelpChat active={open} onClose={close} />
  </dialog>;
}
