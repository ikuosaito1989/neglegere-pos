import { useLayoutEffect, useRef, type ReactNode } from "react";
import { Button } from "./button";
import { scrollToPageTop,scrollToListStart } from "../lib/scroll";
import { reportPageSize } from "../lib/report-read";
/** Same controls as the in-memory pager, but rows come from an indexed query. */
export function IndexedPager({label,count,page,pending,go,children,scrollToList=false}:{label:string;count:number;page:number;pending:boolean;go:(n:number)=>void;children:ReactNode;scrollToList?:boolean}){
  const start=useRef<HTMLDivElement>(null);
  const pages=Math.ceil(count/reportPageSize);
  const requested=useRef<{page:number;keyboard:boolean}|undefined>(undefined);
  useLayoutEffect(()=>{
    if(pending||requested.current?.page!==page)return;
    const keyboard=requested.current.keyboard;requested.current=undefined;
    if(keyboard)start.current?.focus({preventScroll:true});
    // Embedded cash history sits below the opening/closing controls. Keep
    // its newly loaded rows in the usable viewport, not the whole screen top.
    if(scrollToList&&start.current)scrollToListStart(start.current);
    else scrollToPageTop();
  },[pending,page,scrollToList]);
  function move(n:number,keyboard:boolean){
    if(pending||n<0||n>=pages)return;
    requested.current={page:n,keyboard};go(n);
  }
  return <>
    {pages>1&&<div ref={start} className="scroll-mt-4" tabIndex={-1} aria-label={label+"の先頭"}/>}
    <div aria-busy={pending} inert={pending||undefined}>{children}</div>
    {pages>1&&<div role="group" aria-label={label+"のページ切り替え"} className="my-3 flex items-center justify-between gap-2">
      <Button type="button" variant="outline" disabled={pending||page===0} onClick={event=>move(page-1,event.detail===0)}>前へ</Button>
      <small aria-live="polite">{pending?"読み込み中…":(page+1)+" / "+pages+" ページ"}</small>
      <Button type="button" variant="outline" disabled={pending||page+1===pages} onClick={event=>move(page+1,event.detail===0)}>次へ</Button>
    </div>}
  </>;
}
