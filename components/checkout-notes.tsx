import {BottomSheetGrip,dismissBottomSheet} from "./bottom-sheet";
import {useUnsavedGuard} from "./unsaved-guard";
import { Pencil, ChevronRight, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { checkoutNote, maxCheckoutNoteLength, normalizeCheckoutNotes } from "../lib/checkout-notes";
import { mutateCartDraft, useCartDrafts } from "../lib/cart-drafts";
import { fail, notify, usePOS } from "../lib/store";
import { Button } from "./button";

export function CheckoutNotesEditor({ disabled }: { disabled: boolean }) {
  const notes = usePOS(state => state.notes);
  const checkoutId = usePOS(state => state.id);
  const scope = useCartDrafts(state => state.scope);
  const dialog = useRef<HTMLDialogElement>(null);
  const opened = useRef<{ checkoutId: string; scope: string } | null>(null);
  const id = useId();
  const [memo, setMemo] = useState("");
  const [discountReason, setDiscountReason] = useState("");
  const [saving, setSaving] = useState(false);
  const baseline=useRef("");
  const guard=useUnsavedGuard(()=>{const current=JSON.stringify([memo,discountReason]);return dialog.current?.open&&current!==baseline.current?current:undefined});
  const valid = checkoutNote.safeParse(memo).success && checkoutNote.safeParse(discountReason).success;

  function open() {
    if (disabled || saving || !checkoutId || !scope || dialog.current?.open) return;
    opened.current = { checkoutId, scope };
    baseline.current=JSON.stringify([notes?.memo??"",notes?.discountReason??""]);
    setMemo(notes?.memo ?? "");
    setDiscountReason(notes?.discountReason ?? "");
    dialog.current?.showModal();
    dialog.current?.querySelector<HTMLElement>(".payment-amount-content")?.focus({ preventScroll: true });
  }
  function close() { dialog.current?.close(); }
  async function apply() {
    const original = opened.current;
    if (disabled || saving || !valid || !original) return;
    setSaving(true);
    try {
      const next = normalizeCheckoutNotes({ memo, discountReason });
      await mutateCartDraft(current => {
        if (current.id !== original.checkoutId || useCartDrafts.getState().scope !== original.scope)
          throw Error("会計内容が変わりました。入力し直してください");
        return { ...current, notes: next };
      });
      close();
      notify("会計メモを反映しました");
    } catch (error) {
      fail(error);
    } finally {
      setSaving(false);
    }
  }
  useEffect(() => {
    const original = opened.current;
    if (dialog.current?.open && (!original || original.checkoutId !== checkoutId || original.scope !== scope)) dialog.current.close();
  }, [checkoutId, scope]);

  return <>
    <Button variant="ghost" className="payment-option-row" type="button"
      disabled={disabled || saving} aria-haspopup="dialog" onClick={open}>
      <Pencil size={18} aria-hidden="true"/>
      <span className="payment-option-label">会計メモ・値引き理由</span>
      <small>{notes?.memo || notes?.discountReason ? "入力済み" : ""}</small>
      <ChevronRight className="payment-option-chevron" size={17} aria-hidden="true"/>
    </Button>
    <dialog data-sheet-panel className="payment-amount-editor" ref={dialog} aria-labelledby={id+"-title"}
      onClose={() => { opened.current = null; }} onCancel={e=>{e.preventDefault();if(!saving)guard(()=>dismissBottomSheet(dialog.current,close));}}>
      <div className="payment-amount-content" tabIndex={-1}>
        <BottomSheetGrip/>
        <div className="payment-amount-heading">
          <h2 id={id+"-title"}>会計メモ・値引き理由</h2>
          <Button data-sheet-dismiss type="button" size="icon" variant="ghost" aria-label="会計メモを閉じる" disabled={saving} onClick={()=>guard(()=>dismissBottomSheet(dialog.current,close))}><X/></Button>
        </div>
        <form className="stack" onSubmit={event => { event.preventDefault(); void apply(); }}>
          <label htmlFor={id+"-memo"}>会計メモ</label>
          <textarea id={id+"-memo"} rows={3} value={memo} onChange={event => setMemo(event.target.value)}
            className="w-full rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3 text-base"
            aria-invalid={!checkoutNote.safeParse(memo).success || undefined} disabled={saving}
            placeholder="会計の補足など"/>
          <small className="text-right">{[...memo].length}/{maxCheckoutNoteLength}</small>
          <label htmlFor={id+"-reason"}>値引き理由</label>
          <textarea id={id+"-reason"} rows={2} value={discountReason} onChange={event => setDiscountReason(event.target.value)}
            className="w-full rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3 text-base"
            aria-invalid={!checkoutNote.safeParse(discountReason).success || undefined} disabled={saving}
            placeholder="まとめ買い・イベント割引など"/>
          <small className="text-right">{[...discountReason].length}/{maxCheckoutNoteLength}</small>
          {!valid && <small id={id+"-error"} role="alert" className="payment-amount-error">各300文字以内・入力可能な文字で記入してください。</small>}
          <small>店舗内の履歴・売上明細CSVに保存します。領収書・レシート・お客さま向け画面には表示しません。個人情報は入力しないでください。</small>
          <Button type="submit" aria-describedby={!valid?id+"-error":undefined} disabled={disabled || saving || !valid}>メモを反映</Button>
        </form>
      </div>
    </dialog>
  </>;
}
