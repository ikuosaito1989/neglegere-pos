import { confirmAction } from "./confirmation-dialog";
import { Paginated } from "./paginated";
import { ReceiptPreview } from "./receipt-preview";
import { PaymentAmountEditor } from "./payment-amount-editor";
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
import { insufficientStock, usePOS, notify, fail, productPrice, yen } from "../lib/store";
import { db, type Product } from "../lib/db";
import { checkout } from "../lib/sales";
import { remoteId, useShared } from "../lib/shared";
const reset = { cart: [], discount: "", id: "" };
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
  const { cart, discount } = usePOS();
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
  const add = useCallback((p: Product) => {
    const { cart, id } = usePOS.getState();
    const old = cart.find((x) => x.p.id === p.id);
    if (insufficientStock(p)) {
      if (sound?.enabled && sound.volume) {
        audio.current = prepareAudio(audio.current);
        playSound(audio.current, sound, true);
      }
      notify("在庫が不足しています");
      return false;
    }
    usePOS.setState({
      id: id || crypto.randomUUID(),
      discount: "", // A changed cart requires a newly confirmed discount.
      cart: old
        ? cart.map((line) => (line === old ? { ...line, q: line.q + 1 } : line))
        : [{ p, q: 1 }, ...cart],
    });
    notify(p.name + " を追加しました");
    return true;
  }, [sound]);
  const units = cart.reduce((sum, line) => sum + line.q, 0);
  const subtotal = cart.reduce((sum, x) => sum + x.p.price * x.q, 0),
    total = subtotal - Number(discount),
    received = method === "現金" ? Number(paid) : total;
  const valid = Number.isSafeInteger(subtotal) && subtotal >= 0 &&
    Number.isSafeInteger(Number(discount)) && Number(discount) >= 0 &&
    Number.isSafeInteger(total) && total >= 0;
  function beginPayment() {
    set(true);
    scrollToPageTop();
  }
  async function finish() {
    if (busy || !valid || !cart.length) return;
    lock(true);
    const stop = startLoading("会計を確定中…");
    try {
      if (sound?.enabled && sound.volume)
        audio.current = prepareAudio(audio.current);
      const state = usePOS.getState();
      await checkout(
        state.id,
        state.cart,
        Number(state.discount),
        received,
        qrPayment?.name ?? method,
        method === "現金" && !qrPayment,
      );
      if (sound) {
        try {
          playSound(audio.current, { ...sound, tone: "チャリン" });
        } catch (error) {
          console.warn(error);
        }
      }
      usePOS.setState(reset);
      cash("");
      choose("現金");
      set(false);
      toggle(false);
      notify("会計完了 ・ お釣り " + yen(received - total) +
        (remoteId && useShared.getState().pendingCount ? "（未同期）" : ""));
      scrollToPageTop();
    } catch (e) {
      fail(e);
    } finally {
      stop();
      lock(false);
    }
  }
  return (
    <>
      {pay && (
        <section>
          <BackHeading
            title="お支払い"
            disabled={busy}
            onBack={() => set(false)}
          />
          <PaymentAmountEditor cart={cart} discount={discount} subtotal={subtotal} total={total}
            disabled={busy || !valid || !cart.length} />
          <Button
            type="button"
            variant="outline"
            onClick={() => customerView.current?.showModal()}
          >
            お客さま向けに反転
          </Button>
          <ReceiptPreview cart={cart} subtotal={subtotal} total={total} />
          <dialog
            ref={customerView}
            className="customer-view"
            aria-label="お客さま向け会計表示"
          >
            <BackHeading onBack={() => customerView.current?.close()} />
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
          {qrPayment && (
            <>
              <PaymentQrCard payment={qrPayment} />
              <small>
                決済アプリで入金を確認してから会計を完了してください。
              </small>
            </>
          )}
          <Button disabled={busy || !valid || !cart.length || received < total} onClick={finish}>
            会計を完了
          </Button>
        </section>
      )}
      <div className="split" style={pay ? { display: "none" } : undefined}>
        <div className="stack">
          <Scanner
            total={valid ? yen(total) : "値引き超過"}
            add={add}
            onViewCart={() => {
              cartSection.current?.focus({ preventScroll: true });
              cartSection.current?.scrollIntoView({ block: "start" });
            }}
            editOutOfStock={editOutOfStock}
            onCreateProduct={onCreateProduct}
            checkout={valid && cart.length ? beginPayment : undefined}
          />
          {!manual ? (
            <Button variant="outline" onClick={() => toggle(true)}>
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
                  select={(p) => {
                    if (add(p)) {
                      toggle(false);
                      scrollToPageTop();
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
              <Button
                variant="ghost"
                className="danger"
                onClick={async () => {
                  if (await confirmAction("カートを空にしますか？")) usePOS.setState(reset);
                }}
              >
                クリア
              </Button>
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
                      onClick={() =>
                        usePOS.setState({
                          discount: "",
                          cart: cart
                            .map((t) => (t === x ? { ...t, q: t.q - 1 } : t))
                            .filter((t) => t.q),
                        })
                      }
                    >
                      <Minus />
                    </Button>
                    <span className="quantity" key={x.q}>
                      {x.q}
                    </span>
                    <Button
                      aria-label="増やす"
                      variant="ghost"
                      onClick={() => add(x.p)}
                    >
                      <Plus />
                    </Button>
                    <Button
                      aria-label="取り消す"
                      variant="ghost"
                      onClick={() =>
                        usePOS.setState({ cart: cart.filter((t) => t !== x), discount: "" })
                      }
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
                    onChange={(e) =>
                      usePOS.setState({
                        discount: e.target.value
                          .replace(/\D/g, "")
                          .slice(0, 12),
                      })
                    }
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
                  inputMode="numeric"
                  value={valid ? total : ""}
                  placeholder={valid ? "0" : "値引き超過"}
                  onChange={(event) => {
                    const amount = Number(event.target.value.replace(/\D/g, "").slice(0, 12));
                    usePOS.setState({
                      discount: String(Math.max(0, subtotal - amount)),
                    });
                  }}
                />
              ) : (
                <strong className="total">{yen(0)}</strong>
              )}
            </div>
            <Button disabled={!cart.length || !valid} onClick={beginPayment}>
              会計へ進む
              <ChevronRight size={20} />
            </Button>
          </div>
        </section>
      </div>
    </>
  );
}
