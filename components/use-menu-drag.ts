import { useRef, type PointerEvent, type MouseEvent } from "react";

export function useMenuDrag(visit: (index: number) => void) {
  const drag = useRef<{ id: number; x: number; moved: boolean } | null>(null);
  const suppress = useRef(false);
  function move(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (!start || start.id !== event.pointerId) return;
    const bar = event.currentTarget;
    if (!start.moved) {
      if (Math.abs(event.clientX - start.x) < 6) return;
      bar.setPointerCapture(start.id);
      start.moved = true;
      bar.dataset.dragging = "";
      suppress.current = true;
    }
    const rect = bar.getBoundingClientRect();
    const count = bar.querySelectorAll("button").length;
    const position = Math.max(
      0,
      Math.min(
        count - 1,
        ((event.clientX - rect.left) * count) / rect.width - 0.5,
      ),
    );
    bar.style.setProperty("--drag-x", position * 100 + "%");
    return Math.round(position);
  }
  function reset(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.id !== event.pointerId) return;
    delete event.currentTarget.dataset.dragging;
    event.currentTarget.style.removeProperty("--drag-x");
    drag.current = null;
  }
  return {
    onPointerDown(event: PointerEvent<HTMLDivElement>) {
      if (!event.isPrimary || event.button !== 0) return;
      suppress.current = false;
      drag.current = { id: event.pointerId, x: event.clientX, moved: false };
    },
    onPointerMove: move,
    onPointerUp(event: PointerEvent<HTMLDivElement>) {
      const index = move(event);
      reset(event);
      if (index !== undefined) visit(index);
    },
    onLostPointerCapture(event: PointerEvent<HTMLDivElement>) {
      if (event.target === event.currentTarget) reset(event);
    },
    onPointerCancel: reset,
    onClickCapture(event: MouseEvent<HTMLDivElement>) {
      if (suppress.current && event.detail) event.stopPropagation();
    },
  };
}
