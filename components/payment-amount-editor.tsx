import {BottomSheetGrip,dismissBottomSheet} from "./bottom-sheet";
import {useUnsavedGuard} from "./unsaved-guard";
import { Pencil, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { type Line, fail, notify, usePOS, yen } from "../lib/store";
import { mutateCartDraft } from "../lib/cart-drafts";
import { Button } from "./button";

import { safeCartTotals, lineDiscounts, discountLines, type DiscountMode } from "../lib/checkout-discounts";
import { parseAdjustedAmount } from "../lib/payment-amount";

export function PaymentAmountEditor({
  cart, discount, discountMode, subtotal, total, disabled,
}: {
  cart: Line[];
  discount: string;
  discountMode:DiscountMode;
  subtotal: number;
  total: number;
  disabled: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const snapshot = useRef<{ cart: Line[]; discount: string; discountMode:DiscountMode; subtotal: number } | null>(null);
  const [draft, setDraft] = useState("");
  const originalAmount=useRef("");
  const guard=useUnsavedGuard(()=>dialog.current?.open&&draft!==originalAmount.current?draft:undefined);
  const calc=safeCartTotals(cart,discount,discountMode);
  const discountBase=calc?.subtotal??subtotal;
  const parsed = parseAdjustedAmount(draft, discountBase);
  const changed = Boolean(calc?.discount);

  function open() {
    if (disabled || dialog.current?.open) return;
    const state = usePOS.getState();
    if (state.cart !== cart || state.discount !== discount||state.discountMode!==discountMode) return;
    snapshot.current = { cart, discount,discountMode, subtotal };
    originalAmount.current=String(total);
    setDraft(String(total));
    dialog.current?.showModal();
    dialog.current?.querySelector<HTMLElement>(".payment-amount-content")?.focus({ preventScroll: true });
  }
  function close() { dialog.current?.close(); }
  async function apply() {
    const original = snapshot.current;
    const current = usePOS.getState();
    if (disabled || !original || current.cart !== original.cart ||
      current.discount !== original.discount || current.discountMode!==original.discountMode || original.subtotal !== subtotal) {
      close();
      notify("会計内容が変わりました。金額を確認し直してください");
      return;
    }
    if (parsed === undefined) return;
    const next = lineDiscounts(discountLines(original.cart)).subtotal - parsed;
    try {
      await mutateCartDraft(value => {
        if (JSON.stringify(value.cart) !== JSON.stringify(original.cart) || value.discount !== original.discount || (value.discountMode??"yen")!==original.discountMode)
          throw Error("会計内容が変わりました。金額を確認し直してください");
        return { ...value, discountMode:"yen", discount: next ? String(next) : "" };
      });
      close();
    } catch (error) { fail(error); }
  }
  useEffect(() => {
    const current = snapshot.current;
    if (dialog.current?.open && (!current || current.cart !== cart ||
      current.discount !== discount || current.discountMode!==discountMode || current.subtotal !== subtotal || disabled)) dialog.current.close();
  }, [cart, discount, discountMode, subtotal, disabled]);

  return (
    <>
      <div className="payment-amount-summary">
        <p>お会計金額</p>
        <div className="payment-amount-line">
          <span aria-hidden="true" />
          <strong aria-label="お会計金額">{yen(total)}</strong>
          <button type="button" className="payment-amount-edit" aria-label="会計金額を変更" aria-haspopup="dialog"
            disabled={disabled} onClick={open}><Pencil size={20} aria-hidden="true" /></button>
        </div>
        {changed && (
          <p className="payment-amount-discount">
            <span>商品合計 {yen(subtotal)}</span>
            {calc&&calc.gross!==calc.subtotal&&<span>商品値引き −{yen(calc.gross-calc.subtotal)}</span>}
            {!!calc?.whole&&<span>会計値引き −{yen(calc.whole)}</span>}
          </p>
        )}
      </div>
      <dialog data-sheet-panel className="payment-amount-editor" ref={dialog}
        aria-labelledby={id + "-title"}
        onClose={() => { if (!dialog.current?.open) snapshot.current = null; }} onCancel={e=>{e.preventDefault();if(!disabled)guard(()=>dismissBottomSheet(dialog.current,close));}}>
        <div className="payment-amount-content" tabIndex={-1} ref={node => { node?.setAttribute("autofocus", ""); }}>
          <BottomSheetGrip/>
          <div className="payment-amount-heading">
            <h2 id={id + "-title"}>会計金額を変更</h2>
            <Button data-sheet-dismiss disabled={disabled} type="button" size="icon" variant="ghost" aria-label="金額変更を閉じる" onClick={()=>guard(()=>dismissBottomSheet(dialog.current,close))}><X aria-hidden="true" /></Button>
          </div>
          <div className="between payment-amount-original"><span>{discountBase===subtotal?"商品合計":"商品値引き後の合計"}</span><b>{yen(discountBase)}</b></div>
          <form className="stack" onSubmit={event => { event.preventDefault(); apply(); }}>
            <label htmlFor={id + "-amount"}>変更後の会計金額</label>
            <div className="payment-amount-input">
              <span aria-hidden="true">¥</span>
              <input id={id + "-amount"} aria-required="true" inputMode="numeric" value={draft}
                autoComplete="off" maxLength={24}
                aria-describedby={id + "-help"}
                aria-invalid={parsed === undefined ? true : undefined}
                onChange={event => setDraft(event.target.value)} />
            </div>
            {parsed === undefined && <small id={id+"-error"} role="alert" className="payment-amount-error">0〜{yen(discountBase)}の整数で入力してください。</small>}
            <div className="between payment-amount-difference" aria-live="polite">
              <span>会計値引き</span><b>{parsed === undefined ? "—" : (discountBase > parsed ? "−" : "") + yen(discountBase - parsed)}</b>
            </div>
            <small id={id + "-help"}>元の商品価格は変更されません。</small>
            <Button type="submit" aria-describedby={parsed===undefined?id+"-error":undefined} disabled={disabled || parsed === undefined}>変更を反映</Button>
            <Button type="button" variant="ghost" onClick={() => setDraft(String(discountBase))}>元の金額に戻す</Button>
          </form>
        </div>
      </dialog>
    </>
  );
}
