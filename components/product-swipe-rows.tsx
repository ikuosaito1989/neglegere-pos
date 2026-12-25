import { useEffect, useRef, useState, type ReactNode, type PointerEvent } from "react";
import { Trash2 } from "lucide-react";
import type { Product } from "../lib/db";

const revealWidth = 74;

export function ProductSwipeRows({ products, select, remove, renderContent }: {
  products: Product[];
  select: (product: Product) => void;
  remove: (product: Product) => void;
  renderContent: (product: Product) => ReactNode;
}) {
  const [openId, setOpenId] = useState<string>();
  const list = useRef<HTMLDivElement>(null);
  const dismissedRow = useRef<string | undefined>(undefined);
  useEffect(() => {
    function rowFor(event: Event) {
      const row = event.target instanceof Element ? event.target.closest<HTMLElement>(".product-swipe-row") : null;
      return row && list.current?.contains(row) ? row.dataset.productId : undefined;
    }
    function dismissPointer(event: globalThis.PointerEvent) {
      dismissedRow.current = undefined;
      if (!openId) return;
      const targetId = rowFor(event);
      if (targetId === openId) return;
      dismissedRow.current = targetId;
      setOpenId(undefined);
    }
    function dismissClick(event: MouseEvent) {
      const targetId = rowFor(event);
      const dismissOnly = targetId && targetId === dismissedRow.current;
      dismissedRow.current = undefined;
      if (openId && targetId !== openId) setOpenId(undefined);
      // A tap outside must close even when Chromium suppresses a synthetic
      // click after horizontal touch movement. An actual click on another
      // row must not navigate as part of dismissing the action.
      if (dismissOnly || (openId && targetId && targetId !== openId)) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
    document.addEventListener("pointerdown", dismissPointer, true);
    document.addEventListener("click", dismissClick, true);
    return () => {
      document.removeEventListener("pointerdown", dismissPointer, true);
      document.removeEventListener("click", dismissClick, true);
    };
  }, [openId]);
  return (
    <div className="product-swipe-list" ref={list}>
      {products.map(p => <SwipeRow key={p.id} product={p} open={openId === p.id}
        onOpen={value => setOpenId(value ? p.id : undefined)}
        onSelect={() => select(p)} onDelete={() => { setOpenId(undefined); remove(p); }}>
        {renderContent(p)}
      </SwipeRow>)}
    </div>
  );
}

function SwipeRow({ product, open, onOpen, onSelect, onDelete, children }: {
  product: Product;
  open: boolean;
  onOpen: (open: boolean) => void;
  onSelect: () => void;
  onDelete: () => void;
  children: ReactNode;
}) {
  const [drag, setDrag] = useState<number>();
  const gesture = useRef<{ id: number; x: number; y: number; horizontal: boolean } | undefined>(undefined);
  const suppressClick = useRef(false);
  const rowButton = useRef<HTMLButtonElement>(null);
  function reset() {
    gesture.current = undefined;
    setDrag(undefined);
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const g = gesture.current;
    if (!g || g.id !== event.pointerId) return;
    const dx = event.clientX - g.x;
    const dy = Math.abs(event.clientY - g.y);
    if (!g.horizontal) {
      if (Math.max(Math.abs(dx), dy) < 8) return;
      suppressClick.current = true;
      if (dy > Math.abs(dx) * .65 || (!open && dx > 0)) return reset();
      // Touch already captures to the original target. Transferring capture to
      // the wrapper would fire a bubbling lostpointercapture on that child,
      // prematurely cancelling this gesture on mobile Chromium.
      g.horizontal = true;
    }
    setDrag(Math.max(-revealWidth, Math.min(0, (open ? -revealWidth : 0) + dx)));
  }
  function finish(event: PointerEvent<HTMLDivElement>) {
    const g = gesture.current;
    if (!g || g.id !== event.pointerId) return;
    if (g.horizontal) {
      const dx = event.clientX - g.x;
      if (Math.abs(event.clientY - g.y) <= Math.abs(dx) * .65 && Math.abs(dx) >= 36)
        onOpen(dx < 0);
    }
    reset();
  }
  return (
    <div className="product-swipe-row" data-product-id={product.id} data-open={open ? "" : undefined}
      onPointerDown={event => {
        suppressClick.current = false;
        if (!event.isPrimary) { reset(); return; }
        if (event.pointerType !== "touch" || event.clientX < 32 ||
          (event.target as Element).closest(".product-swipe-delete")) return;
        gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, horizontal: false };
      }}
      onPointerMove={move}
      onPointerUp={finish}
      onPointerCancel={reset}
      onLostPointerCapture={reset}
      onClickCapture={event => {
        if (!suppressClick.current) return;
        suppressClick.current = false;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <button className="line text-left product-swipe-content" ref={rowButton}
        type="button" aria-keyshortcuts="ArrowLeft ArrowRight Escape"
        data-dragging={drag !== undefined ? "" : undefined}
        style={{ transform: `translateX(${drag ?? (open ? -revealWidth : 0)}px)` }}
        onClick={() => open ? onOpen(false) : onSelect()}
        onKeyDown={event => {
          if (event.key === "ArrowLeft" || ((event.key === "ArrowRight" || event.key === "Escape") && open)) {
            event.preventDefault();
            onOpen(event.key === "ArrowLeft");
          }
        }}>
        {children}
      </button>
      <button type="button" className="product-swipe-delete" aria-label={product.name + "を削除"}
        aria-hidden={!open} tabIndex={open ? 0 : -1} disabled={!open}
        style={{ visibility: open || (drag ?? 0) < 0 ? "visible" : "hidden" }}
        onClick={onDelete}
        onKeyDown={event => {
          if (event.key === "Escape" || event.key === "ArrowRight") {
            event.preventDefault(); onOpen(false); rowButton.current?.focus();
          }
        }}>
        <Trash2 size={18} aria-hidden="true" />
        <span>削除</span>
      </button>
    </div>
  );
}
