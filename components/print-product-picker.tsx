import { useId, useRef, useState, type RefObject, type TouchEvent } from "react";
import { ChevronLeft } from "lucide-react";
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
  const gesture = useRef<{ id: number; x: number; y: number; time: number } | null>(null);
  function close() {
    gesture.current = null;
    dialog.current?.close();
  }
  function onTouchStart(event: TouchEvent<HTMLDialogElement>) {
    gesture.current = null;
    const target = event.target as Element;
    const touch = event.touches[0];
    if (event.touches.length !== 1 || !touch ||
        target.closest("button,input,textarea,select,label,a,summary,[contenteditable]") ||
        window.getSelection()?.toString()) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = touch.clientX - rect.left;
    const standalone = document.documentElement.hasAttribute("data-ios-standalone");
    // Safari's browser history reserves its very edge outside standalone mode.
    // The narrow in-app edge and the explicit back button remain available.
    if (x < (standalone ? 0 : 32) || x > Math.min(52, rect.width * 0.15)) return;
    gesture.current = { id: touch.identifier, x: touch.clientX, y: touch.clientY, time: event.timeStamp };
  }
  function onTouchMove(event: TouchEvent<HTMLDialogElement>) {
    const start = gesture.current;
    if (!start) return;
    const touch = event.touches[0];
    if (event.touches.length !== 1 || !touch || touch.identifier !== start.id) {
      gesture.current = null;
      return;
    }
    const dx = touch.clientX - start.x;
    const dy = Math.abs(touch.clientY - start.y);
    if (Math.max(Math.abs(dx), dy) < 8) return;
    if (dx <= 0 || dy > dx * 0.55) gesture.current = null;
  }
  function onTouchEnd(event: TouchEvent<HTMLDialogElement>) {
    const start = gesture.current;
    gesture.current = null;
    if (!start || event.touches.length || window.getSelection()?.toString()) return;
    const end = Array.from(event.changedTouches).find((touch) => touch.identifier === start.id);
    if (!end) return;
    const dx = end.clientX - start.x;
    const dy = Math.abs(end.clientY - start.y);
    const fast = dx >= 48 && dx >= (event.timeStamp - start.time) * 0.45;
    if ((fast || dx >= Math.min(120, event.currentTarget.clientWidth * 0.3)) && dy <= dx * 0.45)
      close();
  }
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
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onTouchCancel={() => { gesture.current = null; }}
      onClose={() => { gesture.current = null; }}
    >
      <div
        className="stack print-picker-controls"
        tabIndex={-1}
        ref={(container) => {
          // Native showModal must see an internal non-input focus target in
          // advance. It keeps focus in the modal without opening the keyboard.
          container?.setAttribute("autofocus", "");
        }}
      >
        <div className="flex items-center gap-1">
          <Button type="button" size="icon" variant="ghost" aria-label="戻る" onClick={close}>
            <ChevronLeft />
          </Button>
          <h2 id={title}>印刷する商品</h2>
        </div>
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
        <Button onClick={close}>完了</Button>
      </footer>
    </dialog>
  );
}
