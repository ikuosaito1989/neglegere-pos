import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "./button";
import { flushSync } from "react-dom";
import { scrollToPageTop, scrollToListStart } from "../lib/scroll";

const pageSize = 20;

export function Paginated<T>({
  items,
  label,
  render,
  scrollToTop = false,
  page: controlledPage,
  onPageChange,
}: {
  items: T[];
  label: string;
  render: (items: T[]) => ReactNode;
  scrollToTop?: boolean;
  page?: number;
  onPageChange?: (page: number) => void;
}) {
  const [internalPage, setInternalPage] = useState(0);
  const page = controlledPage ?? internalPage;
  const setPage = onPageChange ?? setInternalPage;
  const start = useRef<HTMLDivElement>(null);
  const pages = Math.ceil(items.length / pageSize);
  const current = Math.min(page, Math.max(0, pages - 1));
  const offset = current * pageSize;
  // If rows disappeared while the detail screen was open, keep the selection
  // on the last available page instead of resurrecting a nonexistent page.
  useLayoutEffect(() => {
    if (controlledPage !== undefined && controlledPage !== current)
      onPageChange?.(current);
  }, [controlledPage, current, onPageChange]);
  function go(next: number,keyboard:boolean) {
    if(next===current||next<0||next>=pages)return;
    // Commit the new rows before measuring the destination; a shorter last
    // page must not restore the old list's scroll anchor.
    flushSync(()=>setPage(next));
    if(keyboard)start.current?.focus({preventScroll:true});
    if(scrollToTop)scrollToPageTop();
    else if(start.current)scrollToListStart(start.current);
  }
  return (
    <>
      {pages > 1 && <div ref={start} className="scroll-mt-4" tabIndex={-1} aria-label={label+"の先頭"} />}
      {render(items.slice(offset, offset + pageSize))}
      {pages > 1 && (
        <div role="group" aria-label={label + "のページ切り替え"} className="my-3 flex items-center justify-between gap-2">
          <Button type="button" variant="outline" disabled={current === 0} onClick={event => go(current - 1,event.detail===0)}>
            前へ
          </Button>
          <small aria-live="polite">
            {current + 1} / {pages} ページ
          </small>
          <Button type="button" variant="outline" disabled={current + 1 === pages} onClick={event => go(current + 1,event.detail===0)}>
            次へ
          </Button>
        </div>
      )}
    </>
  );
}
