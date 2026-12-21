import { Paginated } from "./paginated";
import { useState } from "react";
import type { Item, Refund, Sale } from "../lib/db";
import { withLoading } from "../lib/loading";
import {
  activeRefunds,
  refundLine,
  refundTotal,
  returnDay,
  returnedQuantity,
} from "../lib/refunds";
import { returnProducts } from "../lib/sales";
import { fail, notify, yen } from "../lib/store";
import { Button } from "./button";

export function SaleReturn({
  sale,
  items,
  close,
}: {
  sale: Sale;
  items: Item[];
  close: () => void;
}) {
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [request, setRequest] = useState<Refund>();
  const [restock, setRestock] = useState(true);
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState<Refund>();
  const earliest = returnDay(sale.createdAt);
  const today = request ? returnDay(request.createdAt) : earliest;
  const selected = items.flatMap((item) => {
    const returned = returnedQuantity(sale, item.id);
    const quantity = Math.min(
      quantities[item.id] ?? 0,
      item.quantity - returned,
    );
    return quantity > 0
      ? [refundLine(item, returned, quantity, activeRefunds(sale))]
      : [];
  });
  const canRestock = (request?.lines ?? selected).some((line) =>
    items.some((item) => item.id === line.itemId && item.tracked),
  );

  async function submit(refund: Refund) {
    setSubmitted(refund);
    setBusy(true);
    try {
      await withLoading("返品を登録中…", () => returnProducts(sale.id, refund));
      notify("返品を登録しました");
      close();
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  }

  if (request)
    return (
      <div className="sale-return" aria-label="返品の確認">
        <h3>返品の確認</h3>
        <Paginated items={request.lines} label="返品確認の明細" render={(page) => page.map((line) => (
          <div className="line" key={line.itemId}>
            <span>
              {items.find((item) => item.id === line.itemId)?.name} ×{" "}
              {line.quantity}
            </span>
            <b>{yen(line.net)}</b>
          </div>
        ))} />
        <div className="between">
          <b>返金額</b>
          <strong>{yen(refundTotal(request))}</strong>
        </div>
        <label className="date-field">
          返品日
          <input
            type="date"
            min={earliest}
            max={today}
            value={request.returnDate ?? ""}
            disabled={busy || !!submitted}
            onChange={(e) =>
              setRequest({ ...request, returnDate: e.target.value })
            }
          />
        </label>
        {canRestock && (
          <label className="between">
            在庫に戻す
            <input
              type="checkbox"
              checked={restock}
              disabled={busy || !!submitted}
              onChange={(e) => setRestock(e.target.checked)}
            />
          </label>
        )}
        <p>返金は元のお支払い方法に応じて別途行ってください。</p>
        <Button
          disabled={
            busy ||
            !request.returnDate ||
            request.returnDate < earliest ||
            request.returnDate > today
          }
          onClick={() =>
            void submit(
              submitted ?? { ...request, restock: canRestock && restock },
            )
          }
        >
          {yen(refundTotal(request))}の返品を確定
        </Button>
        <Button
          variant="ghost"
          disabled={busy}
          onClick={() => {
            setSubmitted(undefined);
            setRequest(undefined);
          }}
        >
          商品選択に戻る
        </Button>
      </div>
    );

  return (
    <div className="sale-return" aria-label="返品する商品">
      <h3>返品する商品を選ぶ</h3>
      <Paginated items={items} label="返品する商品" render={(page) => page.map((item) => {
        const returned = returnedQuantity(sale, item.id);
        const available = item.quantity - returned;
        const quantity = Math.min(quantities[item.id] ?? 0, available);
        function change(next: number) {
          setQuantities((previous) => ({ ...previous, [item.id]: next }));
        }
        return (
          <div className="sale-return-item" key={item.id}>
            <div className="between">
              <b>{item.name}</b>
              <span>{yen(item.net)}</span>
            </div>
            <small>
              購入 {item.quantity}点 ・ 返品済み {returned}点
            </small>
            <div className="between">
              <span>返品する数量</span>
              <div className="sale-return-quantity">
                <Button
                  variant="outline"
                  aria-label={item.name + "の返品数量を減らす"}
                  disabled={quantity === 0}
                  onClick={() => change(quantity - 1)}
                >
                  −
                </Button>
                <output aria-label={item.name + "の返品数量"}>
                  {quantity}
                </output>
                <Button
                  variant="outline"
                  aria-label={item.name + "の返品数量を増やす"}
                  disabled={quantity >= available}
                  onClick={() => change(quantity + 1)}
                >
                  ＋
                </Button>
              </div>
            </div>
          </div>
        );
      })} />
      <div className="between">
        <b>返金額</b>
        <strong>{yen(refundTotal({ lines: selected }))}</strong>
      </div>
      <Button
        disabled={!selected.length}
        onClick={() =>
          setRequest({
            id: crypto.randomUUID(),
            createdAt: Date.now(),
            returnDate: returnDay(Date.now()),
            restock,
            lines: selected,
          })
        }
      >
        返品内容を確認
      </Button>
      <Button variant="ghost" onClick={close}>
        取引詳細に戻る
      </Button>
    </div>
  );
}
