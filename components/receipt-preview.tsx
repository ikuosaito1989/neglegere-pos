import { Pencil, ReceiptText } from "lucide-react";
import { useRef, useState } from "react";
import { includedTax, saleLines } from "../lib/sales";
import { useShared } from "../lib/shared";
import { currentShopId, localShops } from "../lib/shops";
import { type Line, yen } from "../lib/store";
import { Button } from "./button";

export function ReceiptPreview({
  cart,
  subtotal,
  total,
}: {
  cart: Line[];
  subtotal: number;
  total: number;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [receipt, setReceipt] = useState<{
    date: string;
    shop: string;
    breakdown: [number, number][];
  }>();

  function open() {
    const amounts = new Map<number, number>();
    for (const { p, net } of saleLines(cart, subtotal, total)) {
      const rate = p.taxRate ?? 0;
      amounts.set(rate, (amounts.get(rate) ?? 0) + net);
    }
    setReceipt({
      date: new Date().toLocaleDateString("ja-JP", {
        dateStyle: "long",
        timeZone: "Asia/Tokyo",
      }),
      shop:
        useShared.getState().active?.name ??
        localShops().find((shop) => shop.id === currentShopId)?.name ??
        "",
      breakdown: [...amounts].sort(([a], [b]) => b - a),
    });
    dialog.current?.showModal();
    dialog.current?.scrollTo(0, 0);
  }

  return (
    <>
      <Button variant="ghost" onClick={open}>
        <ReceiptText size={19} />
        領収書の見本を見る
      </Button>
      <dialog
        className="receipt-preview"
        ref={dialog}
        aria-label="領収書の見本"
        onClose={() => setReceipt(undefined)}
      >
        {receipt && (
          <div className="stack">
            <div className="relative text-center">
              <h2 className="tracking-widest">領収書</h2>
              <span className="absolute top-0 right-0 rounded border px-2 text-sm text-rose-700">
                見本
              </span>
            </div>
            <div className="flex items-center gap-2 text-sm">
              <mark className="inline-flex items-center gap-1">
                <Pencil size={14} aria-hidden="true" />
                記入箇所
              </mark>
              <span>紙の領収書に記入してください</span>
            </div>
            <div className="text-right">
              <mark>{receipt.date}</mark>
            </div>
            <div className="flex items-center gap-2 border-b pb-1">
              <mark className="flex-1 text-center">宛名（お客様のお名前）</mark>
              様
            </div>
            <strong className="border-b py-2 text-center text-3xl">
              <mark>{yen(total)}－</mark>
            </strong>
            <div>
              但し　<mark>商品代として</mark>
            </div>
            <div>上記正に領収いたしました。</div>
            <div className="rounded-lg border border-slate-200 p-3 text-sm">
              <b>内訳</b>
              {receipt.breakdown.map(([rate, value]) => (
                <div
                  key={rate}
                  className="py-1.5 not-last:border-b border-slate-200"
                >
                  <div className="between">
                    <span>{rate ? rate + "％対象（税込）" : "税設定なし"}</span>
                    <mark>{yen(value)}</mark>
                  </div>
                  {rate > 0 && (
                    <div className="between text-slate-600">
                      <span>内消費税額</span>
                      <mark>{yen(includedTax(value, rate))}</mark>
                    </div>
                  )}
                </div>
              ))}
            </div>
            <b className="text-right wrap-anywhere">
              <mark>{receipt.shop}</mark>
            </b>
          </div>
        )}
        <Button
          className="mt-4 w-full"
          variant="outline"
          onClick={() => dialog.current?.close()}
        >
          閉じる
        </Button>
      </dialog>
    </>
  );
}
