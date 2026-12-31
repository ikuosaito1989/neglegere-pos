import { editorFragment } from "../lib/platform";
import { useLayoutEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { Button } from "./button";
import { DelayedLoadingOverlay } from "./loading-overlay";
import { backgroundEditorOrigin, backgroundEditorUrl, editorMessage, validateEditorImage, type BackgroundEditorSession } from "../lib/background-editor";

export function ProductBackgroundEditor({ value, isCurrent, onCancel, onApply }: {
  value: BackgroundEditorSession;
  isCurrent: () => boolean;
  onCancel: () => void;
  onApply: (src: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const title = useId();
  const [phase, setPhase] = useState<"connecting" | "editing" | "checking" | "error">("connecting");
  const [error, setError] = useState("");
  const current = useRef({ isCurrent, onCancel, onApply });
  useLayoutEffect(() => { current.current = { isCurrent, onCancel, onApply }; }, [isCurrent, onCancel, onApply]);
  useLayoutEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    let live = true;
    let stage = "connecting";
    function fail(message: string) {
      if (!live || stage === "applied" || stage === "error") return;
      stage = "error";
      setError(message);
      setPhase("error");
    }
    const timeout = window.setTimeout(() => fail("背景編集画面を開けませんでした。通信環境を確認して開き直してください。"), 25000);
    function received(event: MessageEvent) {
      if (!live) return;
      const message = editorMessage(event, frame.current?.contentWindow ?? null, value.session);
      if (!message) return;
      if (!current.current.isCurrent()) { current.current.onCancel(); return; }
      if (message.type === "pos-background:ready" && stage === "connecting") {
        window.clearTimeout(timeout);
        stage = "editing";
        setPhase("editing");
        frame.current?.contentWindow?.postMessage(
          { type: "pos-background:init", version: 1, session: value.session, image: value.image },
          backgroundEditorOrigin,
        );
      } else if (message.type === "pos-background:cancel") {
        current.current.onCancel();
      } else if (message.type === "pos-background:error") {
        fail("背景を変更できませんでした。元の画像は保持されています。");
      } else if (message.type === "pos-background:result" && stage === "editing") {
        stage = "checking";
        setPhase("checking");
        void validateEditorImage(message.image).then(src => {
          if (!live || stage !== "checking") return;
          if (!current.current.isCurrent()) { current.current.onCancel(); return; }
          // The trusted editor emits result only from its explicit "use this
          // image" action. Apply to the existing UNSAVED product draft, never
          // save a product; the usual product save action is still required.
          stage = "applied";
          current.current.onApply(src);
        }).catch(() => fail("編集された画像を確認できませんでした。元の画像は保持されています。"));
      }
    }
    const disconnected = () => fail("オフラインです。接続が復旧してから開き直してください。");
    window.addEventListener("message", received);
    window.addEventListener("offline", disconnected);
    // Register before navigating. Even a cached instant bridge cannot race
    // its ready message ahead of the listener.
    if (frame.current) frame.current.src = backgroundEditorUrl + editorFragment(value.session);
    const poll = window.setInterval(() => {
      if (!current.current.isCurrent()) current.current.onCancel();
    }, 500);
    return () => {
      live = false;
      window.clearTimeout(timeout);
      window.clearInterval(poll);
      window.removeEventListener("message", received);
      window.removeEventListener("offline", disconnected);
      modal?.close();
    };
  }, [value]);
  return createPortal(
    <dialog className="product-background-editor" ref={dialog} aria-labelledby={title}
      onCancel={event => { event.preventDefault(); onCancel(); }}>
      {/* Do not use the global page header: iOS standalone intentionally hides it. */}
      <div className="background-editor-heading">
        <h2 id={title}>背景を編集</h2>
        <Button type="button" variant="ghost" size="icon" aria-label="背景変更を閉じる" onClick={onCancel}><X aria-hidden="true" /></Button>
      </div>
      <div className="background-editor-body">
        {(phase === "connecting" || phase === "editing" || phase === "checking") && (
          <iframe ref={frame} title="商品画像の背景編集"
            sandbox="allow-scripts allow-same-origin" referrerPolicy="no-referrer" />
        )}
        {(phase === "connecting" || phase === "checking") && (
          <div className="background-editor-wait"><DelayedLoadingOverlay label={phase === "connecting" ? "背景編集画面を開いています…" : "編集画像を確認中…"} /></div>
        )}

        {phase === "error" && <p role="alert" className="background-editor-error">{error}</p>}
      </div>
    </dialog>, document.body);
}
