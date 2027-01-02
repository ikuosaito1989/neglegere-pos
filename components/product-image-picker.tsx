import {BottomSheetGrip,dismissBottomSheet} from "./bottom-sheet";
import {useUnsavedGuard} from "./unsaved-guard";
import { Camera, ChevronLeft, Smile, X } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "./button";
import { ClearableInput } from "./clearable-input";

export function ProductImagePicker({ existing, onClose, onPhoto, onEmoji }: {
  existing: boolean;
  onClose: () => void;
  onPhoto: () => void;
  onEmoji: (value: string) => boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const title = useId();
  const [showEmoji, setShowEmoji] = useState(false);
  const [emoji, setEmoji] = useState("");
  const [error, setError] = useState("");
  const guard=useUnsavedGuard(()=>showEmoji&&emoji?emoji:undefined);
  useLayoutEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    content.current?.focus({ preventScroll: true });
    return () => { if (modal?.open) modal.close(); };
  }, []);
  function dismiss() {
    dialog.current?.close();
    onClose();
  }
  function cancel(){guard(()=>dismissBottomSheet(dialog.current,dismiss));}
  function photo() {
    // Close the native modal synchronously before the file-input click so
    // Safari can open its system photo picker within this same tap.
    dialog.current?.close();
    onPhoto();
  }
  function choose(value: string) {
    if (onEmoji(value)) dismiss();
    else setError("絵文字を確認してください");
  }
  return createPortal(
    <dialog data-sheet-panel className="product-image-picker" ref={dialog} aria-labelledby={title}
      onCancel={event => { event.preventDefault(); cancel(); }}>
      <div ref={node => { content.current = node; node?.setAttribute("autofocus", ""); }}
        className="product-image-picker-content" tabIndex={-1}>
        <BottomSheetGrip/>
        <div className="product-image-picker-heading">
          {showEmoji && <Button type="button" size="icon" variant="ghost" aria-label="画像の選択に戻る"
            onClick={() => guard(()=>{ setShowEmoji(false); setEmoji(""); setError(""); content.current?.focus({preventScroll:true}); })}>
            <ChevronLeft aria-hidden="true" />
          </Button>}
          <h2 id={title}>{showEmoji ? "絵文字を選択" : existing ? "画像を変更" : "画像を追加"}</h2>
          <Button type="button" size="icon" variant="ghost" data-sheet-dismiss aria-label="画像選択を閉じる" onClick={cancel}><X aria-hidden="true" /></Button>
        </div>
        {!showEmoji ? <div className="product-image-picker-options">
          <Button type="button" variant="outline" onClick={photo}><Camera size={21} aria-hidden="true" />写真を使う</Button>
          <Button type="button" variant="outline" onClick={() => { setShowEmoji(true); content.current?.focus({preventScroll:true}); }}><Smile size={21} aria-hidden="true" />絵文字を使う</Button>
        </div> : <>
          <div className="grid grid-cols-5 gap-1">
            {Array.from("🍪🍰🍞🍙🍎☕🥤🧸👕🎁🌷📚🎨💍👜").map(symbol =>
              <button key={symbol} className="min-h-11 text-2xl" type="button" onClick={() => choose(symbol)}>{symbol}</button>
            )}
          </div>
          <div className="row">
            <ClearableInput aria-label="好きな絵文字" placeholder="好きな絵文字を入力"
              value={emoji} onValueChange={value => { setEmoji(value); setError(""); }}
              onKeyDown={e => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  if (emoji.trim()) choose(emoji);
                }
              }} />
            <Button type="button" variant="outline" disabled={!emoji.trim()} onClick={() => choose(emoji)}>適用</Button>
          </div>
          {error && <p className="product-image-picker-error" role="alert">{error}</p>}
        </>}
      </div>
    </dialog>, document.body);
}
