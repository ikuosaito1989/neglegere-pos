"use client";
import { useLayoutEffect, useRef } from "react";
import {slideDetailDialog} from "../lib/detail-transition";
import HelpChat from "./help-chat";

export default function HelpOverlay({ open, close }: { open: boolean; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closing = useRef(false);
  const closeButton = () => {
    const node = dialog.current;
    if(!node?.open||closing.current)return;
    closing.current=true;
    slideDetailDialog(node,"back",close);
  };
  const saved = useRef<{ focus: HTMLElement | null; scroll: number; pane: HTMLElement | null; paneScroll: number } | null>(null);
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (open && !node.open) {
      const pane = document.querySelector<HTMLElement>("body > main");
      saved.current = { focus: document.activeElement instanceof HTMLElement ? document.activeElement : null,
        scroll: window.scrollY, pane, paneScroll: pane?.scrollTop ?? 0 };
      node.showModal();
      closing.current=false;
      slideDetailDialog(node,"forward");
    } else if (!open && node.open) {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      for(const animation of node.getAnimations())animation.cancel();
      node.close();
      closing.current=false;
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
    onCancel={(event) => { event.preventDefault(); closeButton(); }}>
    <HelpChat active={open} onClose={closeButton} />
  </dialog>;
}
