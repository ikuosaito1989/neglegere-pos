import { useLayoutEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft } from "lucide-react";
import { Button } from "./button";
import { LoadingOverlay } from "./loading-overlay";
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
  const [phase, setPhase] = useState<"connecting" | "editing" | "checking" | "preview" | "error">("connecting");
  const [preview, setPreview] = useState("");
  const [error, setError] = useState("");
  const current = useRef({ isCurrent, onCancel });
  useLayoutEffect(() => { current.current = { isCurrent, onCancel }; }, [isCurrent, onCancel]);
  useLayoutEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    let live = true;
    let stage = "connecting";
    function fail(message: string) {
      if (!live || stage === "preview" || stage === "error") return;
      stage = "error";
      setError(message);
      setPhase("error");
    }
    const timeout = window.setTimeout(() => fail("背景エディターを読み込めませんでした。通信環境を確認して開き直してください。"), 25000);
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
          stage = "preview";
          setPreview(src);
          setPhase("preview");
        }).catch(() => fail("編集された画像を確認できませんでした。元の画像は保持されています。"));
      }
    }
    const disconnected = () => fail("オフラインです。接続が復旧してから開き直してください。");
    window.addEventListener("message", received);
    window.addEventListener("offline", disconnected);
    // Register before navigating. Even a cached instant bridge cannot race
    // its ready message ahead of the listener.
    if (frame.current) frame.current.src = backgroundEditorUrl + "#session=" + encodeURIComponent(value.session);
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
      <header className="background-editor-heading">
        <Button type="button" variant="ghost" size="icon" aria-label="背景変更を閉じる" onClick={onCancel}><ChevronLeft /></Button>
        <h2 id={title}>背景を変更</h2>
      </header>
      <div className="background-editor-body">
        {(phase === "connecting" || phase === "editing" || phase === "checking") && (
          <iframe ref={frame} title="商品画像の背景エディター"
            sandbox="allow-scripts allow-same-origin" referrerPolicy="no-referrer" />
        )}
        {(phase === "connecting" || phase === "checking") && (
          <div className="background-editor-wait"><LoadingOverlay label={phase === "connecting" ? "背景エディターを読み込み中…" : "編集画像を確認中…"} /></div>
        )}
        {phase === "preview" && <div className="background-editor-preview">
          <img src={preview} alt="背景変更後の画像" />
          <p>この画像を商品画像として使いますか？</p>
        </div>}
        {phase === "error" && <p role="alert" className="background-editor-error">{error}</p>}
      </div>
      <footer>
        {phase === "preview" && <Button type="button" onClick={() => {
          if (!isCurrent()) { onCancel(); return; }
          onApply(preview);
        }}>この画像を使う</Button>}
        <Button type="button" variant="outline" onClick={onCancel}>キャンセル</Button>
      </footer>
    </dialog>, document.body);
}
