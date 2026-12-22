import { useId, useState, type RefObject } from "react";
import type { Product } from "../lib/db";
import { productPrice } from "../lib/store";
import { Button } from "./button";
import { Paginated } from "./paginated";
import { useProductFilter } from "./product-filter";

export function PrintProductPicker({
  dialog,
  products,
  counts,
  update,
  catalog,
}: {
  dialog: RefObject<HTMLDialogElement | null>;
  products: Product[];
  counts: Record<string, number>;
  update: (
    change: (previous: Record<string, number>) => Record<string, number>,
  ) => void;
  catalog: boolean;
}) {
  const title = useId();
  const [selectedOnly, setSelectedOnly] = useState(false);
  const { filtered, controls, filterKey } = useProductFilter(products);
  const visible = selectedOnly
    ? filtered.filter((p) => counts[p.id] > 0)
    : filtered;
  const allSelected = visible.every((p) => counts[p.id] > 0);
  const selectedCount = products.filter((p) => counts[p.id] > 0).length;
  const setCount = (id: string, value: number) =>
    update((previous) => ({ ...previous, [id]: value }));

  return (
    <dialog
      ref={dialog}
      className="print-product-picker"
      aria-labelledby={title}
    >
      <div className="stack print-picker-controls">
        <h2
          id={title}
          tabIndex={-1}
          ref={(heading) => {
            // Safari must see this before showModal chooses a focus target.
            heading?.setAttribute("autofocus", "");
          }}
        >
          印刷する商品
        </h2>
        {controls}
        <label>
          <input
            type="checkbox"
            checked={selectedOnly}
            onChange={(event) => setSelectedOnly(event.target.checked)}
          />
          選択済みのみ
        </label>
        {visible.length > 0 && (
          <Button
            variant="outline"
            onClick={() =>
              update((previous) => ({
                ...previous,
                ...Object.fromEntries(
                  visible.map((p) => [
                    p.id,
                    allSelected ? 0 : previous[p.id] || 1,
                  ]),
                ),
              }))
            }
          >
            表示対象をすべて{allSelected ? "解除" : "選択"}（{visible.length}
            件）
          </Button>
        )}
      </div>
      <div className="print-picker-results">
        {!visible.length && <p>該当する商品はありません。</p>}
        <Paginated
          key={filterKey + selectedOnly}
          items={visible}
          label="印刷する商品"
          render={(page) =>
            page.map((p) => (
              <div className="between line" key={p.id}>
                <label className="flex-1">
                  <input
                    type="checkbox"
                    checked={!!counts[p.id]}
                    onChange={(event) => setCount(p.id, +event.target.checked)}
                  />
                  {p.name} <small>{productPrice(p.price, p.taxRate)}</small>
                </label>
                {!catalog && (
                  <div className="w-20">
                    <input
                      aria-label={p.name + "の枚数"}
                      type="number"
                      min={0}
                      max={500}
                      value={counts[p.id] || ""}
                      placeholder="0"
                      onChange={(event) =>
                        setCount(
                          p.id,
                          Math.min(
                            500,
                            Math.max(0, Math.floor(+event.target.value)),
                          ),
                        )
                      }
                    />
                  </div>
                )}
              </div>
            ))
          }
        />
      </div>
      <footer className="between">
        <strong aria-live="polite">{selectedCount}商品を選択中</strong>
        <Button onClick={() => dialog.current?.close()}>完了</Button>
      </footer>
    </dialog>
  );
}
