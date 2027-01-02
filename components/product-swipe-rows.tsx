import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type PointerEvent } from "react";
import { Copy, Pencil, Trash2, X } from "lucide-react";
import { BottomSheetGrip,dismissBottomSheet } from "./bottom-sheet";
import { Button } from "./button";
import { activeBackSurface, backControlEnabled, suppressCompatibilityClick } from "../lib/back-gesture";
import { createMotionTrack } from "../lib/pos-motion";
import { interactionFeedback } from "../lib/interaction-feedback";
import "./product-actions.css";
import type { Product } from "../lib/db";

const revealWidth = 74;

export function ProductSwipeRows({ products, select, remove, duplicate, renderContent }: {
  products: Product[];
  select: (product: Product) => void;
  remove: (product: Product) => void;
  duplicate?: (product: Product) => void;
  renderContent: (product: Product) => ReactNode;
}) {
  const [openId, setOpenId] = useState<string>();
  const [action, setAction] = useState<{id:string;updatedAt:number}>();
  const actionProduct=duplicate&&products.find(p=>action&&p.id===action.id&&p.updatedAt===action.updatedAt);
  const openActions=(p:Product)=>{if(!duplicate)return;setOpenId(undefined);setAction({id:p.id,updatedAt:p.updatedAt});interactionFeedback("menu");};
  if(action&&!actionProduct)setAction(undefined);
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
        onSelect={() => select(p)} onActions={duplicate?()=>openActions(p):undefined} onDelete={() => { setOpenId(undefined); remove(p); }}>
        {renderContent(p)}
      </SwipeRow>)}
      {actionProduct&&<ProductActionSheet key={actionProduct.id} product={actionProduct}
        close={()=>setAction(undefined)} edit={()=>select(actionProduct)}
        duplicate={()=>duplicate?.(actionProduct)}/>}
    </div>
  );
}

function SwipeRow({ product, open, onOpen, onSelect, onDelete, onActions, children }: {
  product: Product;
  open: boolean;
  onOpen: (open: boolean) => void;
  onSelect: () => void;
  onDelete: () => void;
  onActions?: () => void;
  children: ReactNode;
}) {
  const target=useRef(open?-revealWidth:0);
  const track=useRef<ReturnType<typeof createMotionTrack>|null>(null);
  const deleteButton=useRef<HTMLButtonElement>(null);
  const gesture = useRef<{ id: number; x: number; y: number; horizontal: boolean; started:number } | undefined>(undefined);
  const suppressClick = useRef(false);
  const rowButton = useRef<HTMLButtonElement>(null);
  const contactGuard=useRef<AbortController|undefined>(undefined);
  const touchContext=useRef(-Infinity);
  useLayoutEffect(()=>{
    const button=rowButton.current,remove=deleteButton.current;
    if(!button||!remove)return;
    const t=createMotionTrack(target.current,x=>{
      button.style.transform=`translateX(${x}px)`;
      remove.style.visibility=x<-.1||target.current<0?"visible":"hidden";
    });
    track.current=t;t.jump(target.current);
    return()=>{contactGuard.current?.abort();t.destroy();track.current=null;};
  },[]);
  useLayoutEffect(()=>{
    target.current=open?-revealWidth:0;
    if(!gesture.current?.horizontal)track.current?.settle(target.current,.18);
  },[open]);
  function reset() {
    contactGuard.current?.abort();contactGuard.current=undefined;
    gesture.current = undefined;
    rowButton.current?.removeAttribute("data-dragging");
    track.current?.settle(target.current,.18);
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
    rowButton.current?.setAttribute("data-dragging","");
    track.current?.jump(Math.max(-revealWidth, Math.min(0, (open ? -revealWidth : 0) + dx)));
  }
  function finish(event: PointerEvent<HTMLDivElement>) {
    const g = gesture.current;
    if (!g || g.id !== event.pointerId) return;
    if (g.horizontal) {
      const dx = event.clientX - g.x;
      if (Math.abs(event.clientY - g.y) <= Math.abs(dx) * .65 && Math.abs(dx) >= 36)
        onOpen(dx < 0);
    } else if(!open&&onActions&&performance.now()-g.started>=500&&
      Math.max(Math.abs(event.clientX-g.x),Math.abs(event.clientY-g.y))<8&&
      rowButton.current&&backControlEnabled(rowButton.current)&&activeBackSurface(rowButton.current)){
      suppressClick.current=true;
      if(event.cancelable)event.preventDefault();
      // The release may retarget a compatibility click onto the newly
      // displayed dialog or backdrop; block just that click, not the next tap.
      suppressCompatibilityClick();
      onActions();
    }
    reset();
  }
  return (
    <div className="product-swipe-row" data-product-id={product.id} data-open={open ? "" : undefined}
      onPointerDown={event => {
        if (!event.isPrimary) { if(gesture.current)suppressClick.current=true; reset(); return; }
        suppressClick.current = false;
        if (event.pointerType !== "touch" || event.clientX < 32 ||
          (event.target as Element).closest(".product-swipe-delete")) return;
        touchContext.current=performance.now();
        if(window.getSelection()?.toString())return;
        gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, horizontal: false, started:performance.now() };
        const interruption=new AbortController();contactGuard.current=interruption;
        const abort=()=>{if(gesture.current)suppressClick.current=true;reset();};
        const signal=interruption.signal;
        const pointerId=event.pointerId;
        document.addEventListener("pointerdown",e=>{if(e.pointerId!==pointerId)abort();},{capture:true,passive:true,signal});
        document.addEventListener("touchstart",e=>{if(e.touches.length!==1)abort();},{capture:true,passive:true,signal});
        document.addEventListener("visibilitychange",()=>{if(document.hidden)abort();},{signal});
        window.addEventListener("blur",abort,{signal});
        window.addEventListener("pagehide",abort,{signal});
      }}
      onPointerMove={move}
      onPointerUp={finish}
      onPointerCancel={()=>{if(gesture.current)suppressClick.current=true;reset();}}
      onLostPointerCapture={reset}
      onContextMenu={event=>{if(onActions&&(gesture.current||performance.now()-touchContext.current<900))event.preventDefault();}}
      onClickCapture={event => {
        if (!event.detail || !suppressClick.current) return;
        suppressClick.current = false;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <button className="line text-left product-swipe-content" ref={rowButton}
        type="button" aria-keyshortcuts={onActions?"ArrowLeft ArrowRight Escape Shift+F10":"ArrowLeft ArrowRight Escape"}
        aria-haspopup={onActions?"dialog":undefined}

        onClick={() => open ? onOpen(false) : onSelect()}
        onKeyDown={event => {
          if(onActions&&(event.key==="ContextMenu"||(event.shiftKey&&event.key==="F10"))){event.preventDefault();onActions();return;}
          if (event.key === "ArrowLeft" || ((event.key === "ArrowRight" || event.key === "Escape") && open)) {
            event.preventDefault();
            onOpen(event.key === "ArrowLeft");
          }
        }}>
        {children}
      </button>
      <button type="button" ref={deleteButton} className="product-swipe-delete" aria-label={product.name + "を削除"}
        aria-hidden={!open} tabIndex={open ? 0 : -1} disabled={!open}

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

/** Non-destructive shortcuts only; deletion retains its existing reveal and
 * confirmation. The original row stays mounted and is restored on cancel. */
function ProductActionSheet({product,close,edit,duplicate}:{product:Product;close:()=>void;edit:()=>void;duplicate:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null);
  useLayoutEffect(()=>{
    const d=dialog.current;if(!d)return;
    d.showModal();
    return()=>{if(d.open)d.close();};
  },[]);
  function dismiss(action?:()=>void){
    dialog.current?.close();close();action?.();
  }
  return <dialog ref={dialog} className="product-action-sheet" data-sheet-panel
    aria-label={product.name+"の操作"} onCancel={e=>{e.preventDefault();dismissBottomSheet(dialog.current,()=>dismiss());}}
    onClick={e=>{if(e.target===dialog.current&&e.clientY<dialog.current.getBoundingClientRect().top)dismissBottomSheet(dialog.current,()=>dismiss());}}>
    <BottomSheetGrip/>
    <div className="product-action-heading"><h2>{product.name}</h2><Button type="button" variant="ghost" size="icon"
      data-sheet-dismiss aria-label="商品操作を閉じる" onClick={()=>dismissBottomSheet(dialog.current,()=>dismiss())}><X/></Button></div>
    <Button type="button" variant="outline" onClick={()=>dismiss(edit)}><Pencil/>編集</Button>
    <Button type="button" variant="outline" onClick={()=>dismiss(duplicate)}><Copy/>複製</Button>
  </dialog>;
}
