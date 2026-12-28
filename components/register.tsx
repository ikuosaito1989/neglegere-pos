import {detailTransition} from "../lib/detail-transition";
import { isStorageQuotaError, noteStorageSuccess } from "../lib/device-storage";
import { confirmAction } from "./confirmation-dialog";
import { Paginated } from "./paginated";
import { ReceiptPreview, ReceiptIssuance, type ReceiptChoice, type ReceiptRequest } from "./receipt-preview";
import { receiptScopeCurrent } from "../lib/receipts";
import { PaymentAmountEditor } from "./payment-amount-editor";
import { CheckoutNotesEditor } from "./checkout-notes";
import { startLoading } from "../lib/loading";
import { useProductFilter } from "./product-filter";
import { BackHeading } from "./back-heading";
import { useRegisterWakeLock } from "./use-register-wake-lock";
import { playSound, prepareAudio, readSound } from "../lib/scan-sound";
import { scrollToPageTop } from "../lib/scroll";
import { useLiveQuery } from "dexie-react-hooks";
import { PaymentQrCard } from "./payment-qr";
import { useState, useCallback, useEffect, useRef } from "react";
import {
  ShoppingBasket,
  Plus,
  Minus,
  Trash2,
  ChevronRight,
  LayoutGrid,
  ShoppingCart,
} from "lucide-react";
import { Button } from "./button";
import { Scanner } from "./scanner";
import type { ProductRegistrationHandoff } from "../lib/product-registration";
import { List } from "./products";
import { usePOS, notify, fail, productPrice, yen } from "../lib/store";
import { checkoutCartDraft, discardActiveCart, initializeCartDrafts, mutateCartDraft, useCartDrafts, type CartPayment } from "../lib/cart-drafts";
import { HeldCarts, HoldCartButton } from "./cart-holds";
import { db, type Product } from "../lib/db";
import { checkout } from "../lib/sales";
import { remoteId, useShared } from "../lib/shared";
export function Register({
  products,
  preview,
  editOutOfStock,
  onCreateProduct,
}: {
  products: Product[];
  preview: boolean;
  editOutOfStock?: (p: Product) => void;
  onCreateProduct?: (handoff: ProductRegistrationHandoff) => void;
}) {
  useRegisterWakeLock(!preview);
  const { filtered, controls, filterKey } = useProductFilter(products);
  const { cart, discount, id: checkoutId } = usePOS();
  const checkoutNotesAvailable = useShared(s => !remoteId || Boolean(s.active && (s.account?.checkoutNotes || (s.offline && s.cachedCheckoutNotes))));
  const [receiptChoice,setReceiptChoice]=useState<ReceiptChoice>();
  const [receiptRequest,setReceiptRequest]=useState<ReceiptRequest>();
  const receiptAvailable=useShared(s=>!remoteId||Boolean(s.account?.receipts&&!s.offline&&!s.error));
  const [pay, set] = useState(false),
    [paid, cash] = useState(""),
    [method, choose] = useState("現金"),
    [busy, lock] = useState(false),
    [manual, toggle] = useState(false);
  const cartSection = useRef<HTMLElement>(null);
  const customerView = useRef<HTMLDialogElement>(null);
  const paymentQrs = useLiveQuery(() => db.paymentQrs.toArray()) ?? [];
  const sound = useLiveQuery(readSound);
  const audio = useRef<AudioContext | null>(null);
  useEffect(
    () => () => {
      void audio.current?.close().catch(console.warn);
    },
    [],
  );
  const qrPayment = paymentQrs.find((payment) => payment.id === method);
  const methodIds = [
    ...new Set([
      "現金",
      "QR決済",
      ...paymentQrs.map((payment) => payment.id),
      "クレジットカード",
      "その他",
    ]),
  ];
  const { ready: draftReady, busy: draftBusy, payment: uncertainPayment } = useCartDrafts();
  const cartEditDisabled = !draftReady || Boolean(uncertainPayment);
  const cartLocked = cartEditDisabled || draftBusy;
  const add = useCallback(async (p: Product) => {
    try {
      await mutateCartDraft(current => {
        const old = current.cart.find(x => x.p.id === p.id);
        if (p.stock !== null && (old?.q ?? 0) >= p.stock) throw Error("在庫が不足しています");
        return {
          ...current, id: current.id || crypto.randomUUID(), discount: "",
          cart: old ? current.cart.map(line => line.p.id === p.id ? { ...line, q: line.q + 1 } : line)
            : [{ p, q: 1 }, ...current.cart],
        };
      });
      notify(p.name + " を追加しました");
      return true;
    } catch (error) {
      if (sound?.enabled && sound.volume && error instanceof Error && error.message.includes("在庫")) {
        audio.current = prepareAudio(audio.current);
        playSound(audio.current, sound, true);
      }
      fail(error);
      return false;
    }
  }, [sound]);
  const units = cart.reduce((sum, line) => sum + line.q, 0);
  const subtotal = cart.reduce((sum, x) => sum + x.p.price * x.q, 0),
    total = subtotal - Number(discount),
    received = method === "現金" ? Number(paid) : total;
  const valid = Number.isSafeInteger(subtotal) && subtotal >= 0 &&
    Number.isSafeInteger(Number(discount)) && Number(discount) >= 0 &&
    Number.isSafeInteger(total) && total >= 0;
  function beginPayment() {
    if (cartLocked) return;
    void detailTransition("forward",()=>{set(true);scrollToPageTop();});
  }
  async function finish(retry?: CartPayment) {
    if (busy || draftBusy || !draftReady || !valid || !cart.length || (!retry && uncertainPayment)) return;
    lock(true);
    const stop = startLoading("会計を確定中…");
    try {
      if (sound?.enabled && sound.volume)
        audio.current = prepareAudio(audio.current);
      const payment = retry ?? { paid: received, method: qrPayment?.name ?? method, cashPayment: method === "現金" && !qrPayment };
      const chosen = receiptChoice?.checkoutId===checkoutId ? receiptChoice : undefined;
      await checkoutCartDraft(payment, (draft, confirmed, authorization) => checkout(
        draft.checkoutId, draft.cart, Number(draft.discount), confirmed.paid, confirmed.method, confirmed.cashPayment, authorization,
        { notes: draft.notes },
      ));
      if (sound) {
        try {
          playSound(audio.current, { ...sound, tone: "チャリン" });
        } catch (error) {
          console.warn(error);
        }
      }
      // Deferred shared sales already persisted locally remain valid.
      if(!remoteId || !useShared.getState().pendingCount)noteStorageSuccess();
      cash("");
      choose("現金");
      set(false);
      toggle(false);
      notify("会計完了 ・ お釣り " + yen((retry?.paid ?? received) - total) +
        (remoteId && useShared.getState().pendingCount ? "（未同期）" : ""));
      scrollToPageTop();
      setReceiptChoice(undefined);
      if(chosen && receiptScopeCurrent(chosen.scope)) {
        try {
          if(!remoteId || !await db.pendingSales.get(checkoutId)) setReceiptRequest({saleId:checkoutId,fields:chosen.fields,scope:chosen.scope});
          else notify("会計を保存しました。領収書は同期完了後に売上履歴から発行してください");
        } catch {notify("会計は完了しました。領収書は売上履歴から発行してください");}
      }
    } catch (e) {
      if(isStorageQuotaError(e)){
        const unresolved=Boolean(useCartDrafts.getState().payment);
        if(!unresolved){set(false);scrollToPageTop();}
        fail(e,unresolved?"checkout-uncertain":"checkout-failed");
      }else fail(e);
    } finally {
      stop();
      lock(false);
    }
  }
  return (
    <>
      {receiptRequest&&<ReceiptIssuance key={receiptRequest.saleId} request={receiptRequest} onClose={()=>setReceiptRequest(undefined)}/>}
      {uncertainPayment && (
        <section role="status" className="stack">
          <h2>会計結果の確認が必要です</h2>
          <p>前回の会計結果が未確定です。同じ会計ID・支払内容で結果を確認します。</p>
          <Button disabled={busy || draftBusy || !draftReady} onClick={() => void finish(uncertainPayment)}>会計結果を確認</Button>
        </section>
      )}
      {!draftReady && !preview && <section><p>カートを確認中…</p><Button variant="outline" disabled={draftBusy} onClick={() => void initializeCartDrafts().catch(fail)}>読み込み直す</Button></section>}
      {pay && !uncertainPayment && (
        <section>
          <BackHeading
            title="お支払い"
            disabled={busy}
            onBack={() => set(false)}
          />
          <PaymentAmountEditor cart={cart} discount={discount} subtotal={subtotal} total={total}
            disabled={busy || cartLocked || !valid || !cart.length} />
          {checkoutNotesAvailable && <CheckoutNotesEditor disabled={busy || cartLocked || !cart.length}/>}
          <ReceiptPreview cart={cart} subtotal={subtotal} total={total} checkoutId={checkoutId} choice={receiptChoice} onChoice={setReceiptChoice} enabled={receiptAvailable&&!busy&&!cartLocked&&valid&&!!cart.length}/>
          <dialog
            ref={customerView}
            className="customer-view"
            aria-label="お客さま向け会計表示"
          >
            <BackHeading slide={false} onBack={() => customerView.current?.close()} />
            <div className="customer-view-content">
              <div className="text-center">
                <p>お会計金額</p>
                <strong>{yen(total)}</strong>
              </div>
              {qrPayment && <PaymentQrCard payment={qrPayment} />}
            </div>
          </dialog>
          <label>
            支払い方法
            <select value={method} onChange={(e) => choose(e.target.value)}>
              {methodIds.map((x) => (
                <option key={x} value={x}>
                  {paymentQrs.find((payment) => payment.id === x)?.name ?? x}
                </option>
              ))}
            </select>
          </label>
          {method === "現金" && (
            <>
              <label>
                お預かり（円）
                <input
                  inputMode="numeric"
                  value={paid}
                  placeholder="0"
                  onChange={(e) =>
                    cash(e.target.value.replace(/\D/g, "").slice(0, 12))
                  }
                />
              </label>
              <div className="row">
                {[total, 1000, 5000, 10000].map((v, i) => (
                  <Button
                    key={i}
                    disabled={v < total}
                    variant="outline"
                    onClick={() => cash(String(v))}
                  >
                    {i ? yen(v) : "丁度"}
                  </Button>
                ))}
              </div>
              <div className="between">
                <h2>{received < total ? "不足" : "お釣り"}</h2>
                <b className="total">{yen(Math.abs(received - total))}</b>
              </div>
            </>
          )}
          <Button
            type="button"
            variant="outline"
            onClick={() => customerView.current?.showModal()}
          >
            お客さま向けに反転
          </Button>
          {qrPayment && (
            <small>
              決済QRはお客さま向け画面に表示されます。決済アプリで入金を確認してから会計を完了してください。
            </small>
          )}
          <Button disabled={busy || cartLocked || !valid || !cart.length || received < total} onClick={() => void finish()}>
            会計を完了
          </Button>
        </section>
      )}
      <div className="split" style={pay && !uncertainPayment ? { display: "none" } : undefined}>
        <div className="stack">
          <Scanner
            total={valid ? yen(total) : "値引き超過"}
            add={add}
            disabled={cartLocked}
            onViewCart={() => {
              cartSection.current?.focus({ preventScroll: true });
              cartSection.current?.scrollIntoView({ block: "start" });
            }}
            editOutOfStock={editOutOfStock}
            onCreateProduct={onCreateProduct}
            checkout={!cartLocked && valid && cart.length ? beginPayment : undefined}
          />
          {!manual ? (
            <Button variant="outline" disabled={cartLocked} onClick={() => void detailTransition("forward",()=>toggle(true))}>
              <LayoutGrid size={20} />
              商品一覧から追加
            </Button>
          ) : (
            <section>
              <BackHeading title="商品一覧" onBack={() => toggle(false)} />
              {products.length > 0 && controls}
              {filtered.length ? (
                <List
                  key={filterKey}
                  hideSearch
                  products={filtered}
                  select={async (p) => {
                    if (!cartLocked && await add(p)) {
                      void detailTransition("back",()=>{toggle(false);scrollToPageTop();});
                    }
                  }}
                />
              ) : (
                <p>
                  {products.length
                    ? "該当する商品はありません。"
                    : "下の「商品」から商品を登録してください。"}
                </p>
              )}
            </section>
          )}
          <HeldCarts disabled={cartLocked} onResume={() => { cash(""); choose("現金"); set(false); toggle(false); scrollToPageTop(); }} />
        </div>
        <section ref={cartSection} tabIndex={-1} aria-label="カート">
          <div className="between">
            <h2>
              <ShoppingCart />
              カート{" "}
              <span key={units} className="quantity text-sm muted">
                {units} 点
              </span>
            </h2>
            {!!cart.length && (
              <div className="cart-header-actions">
                <HoldCartButton disabled={cartLocked} />
                <Button variant="ghost" className="danger" disabled={cartLocked}
                  onClick={async () => {
                    if (!await confirmAction("カートを空にしますか？")) return;
                    try { await discardActiveCart(); } catch (error) { fail(error); }
                  }}>クリア</Button>
              </div>
            )}
          </div>
          {!cart.length ? (
            <div className="empty">
              <ShoppingBasket size={42} strokeWidth={1.5} />
              <p>カートは空です</p>
            </div>
          ) : (
            <>
              <div className="cart">
                <Paginated items={cart} label="カート" render={(page) => page.map((x) => (
                  <div className="line" key={x.p.id}>
                    <div className="flex-1">
                      <b>{x.p.name}</b>
                      <p>{productPrice(x.p.price * x.q, x.p.taxRate)}</p>
                    </div>
                    <Button
                      aria-label="減らす"
                      variant="ghost"
                      disabled={cartLocked}
                      onClick={() => void mutateCartDraft(current => ({
                        ...current, discount: "",
                        cart: current.cart.map(t => t.p.id === x.p.id ? { ...t, q: t.q - 1 } : t).filter(t => t.q),
                      })).catch(fail)}
                    >
                      <Minus />
                    </Button>
                    <span className="quantity" key={x.q}>
                      {x.q}
                    </span>
                    <Button
                      aria-label="増やす"
                      variant="ghost"
                      disabled={cartLocked}
                      onClick={() => void add(x.p)}
                    >
                      <Plus />
                    </Button>
                    <Button
                      aria-label="取り消す"
                      variant="ghost"
                      disabled={cartLocked}
                      onClick={() => void mutateCartDraft(current => ({
                        ...current, cart: current.cart.filter(t => t.p.id !== x.p.id), discount: "",
                      })).catch(fail)}
                    >
                      <Trash2 size={18} />
                    </Button>
                  </div>
                ))} />
              </div>
              <label className="between">
                値引き（円）
                <span className="w-28">
                  <input
                    inputMode="numeric"
                    placeholder="0"
                    value={discount}
                    disabled={cartEditDisabled}
                    onChange={event => {
                      const discount = event.target.value.replace(/\D/g, "").slice(0, 12);
                      void mutateCartDraft(current => ({ ...current, discount })).catch(fail);
                    }}
                  />
                </span>
              </label>
            </>
          )}
          <div className="paybar stack">
            <div className="between">
              <b>合計金額</b>
              {cart.length ? (
                <input
                  aria-label="合計金額（円）"
                  className="total-input"
                  disabled={cartEditDisabled}
                  inputMode="numeric"
                  value={valid ? total : ""}
                  placeholder={valid ? "0" : "値引き超過"}
                  onChange={(event) => {
                    const amount = Number(event.target.value.replace(/\D/g, "").slice(0, 12));
                    void mutateCartDraft(current => ({
                      ...current,
                      discount: String(Math.max(0, current.cart.reduce((sum, {p,q}) => sum + p.price * q, 0) - amount)),
                    })).catch(fail);
                  }}
                />
              ) : (
                <strong className="total">{yen(0)}</strong>
              )}
            </div>
            <Button disabled={cartLocked || !cart.length || !valid} onClick={beginPayment}>
              会計へ進む
              <ChevronRight size={20} />
            </Button>
          </div>
        </section>
      </div>
    </>
  );
}
