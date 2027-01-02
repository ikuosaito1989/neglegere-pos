import {SkeletonRows,SkeletonBlock} from "./skeleton";
import {withLoading,startLoading,useVisibleLoading} from "../lib/loading";
import {LoadingOverlay} from "./loading-overlay";
import { publicErrorMessage, reportPublicError } from "../lib/public-error";
import { isNavigationInterruption } from "../lib/page-lifecycle";
import { safeCartTotals } from "../lib/checkout-discounts";
import { ChevronRight, Pause, X, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../lib/db";
import { deleteHeldCart, holdActiveCart, previewHeldCart, resumeHeldCart, useCartDrafts, type ResumePlan } from "../lib/cart-drafts";
import { fail, notify, usePOS, yen } from "../lib/store";
import { Button } from "./button";
import { confirmAction } from "./confirmation-dialog";

const date = new Intl.DateTimeFormat("ja-JP", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Tokyo" });

export function HoldCartButton({ disabled }: { disabled: boolean }) {
  return <Button type="button" variant="outline" className="cart-hold-button" disabled={disabled}
    onClick={async () => {
      try { await withLoading("会計を保留中…",holdActiveCart); notify("会計を保留しました"); } catch (error) { fail(error); }
    }}>
    <Pause size={17} aria-hidden="true" />保留
  </Button>;
}

export function HeldCarts({ disabled, onResume }: { disabled: boolean; onResume: () => void }) {
  const scope = useCartDrafts(state => state.scope);
  const epoch = useCartDrafts(state => state.epoch);
  const changing = useCartDrafts(state => state.busy);
  const hasCart = usePOS(state => state.cart.length > 0);
  const lookup=useLiveQuery(async()=>({scope,epoch,records:scope?(await db.cartDrafts.where("scope").equals(scope).filter(row=>row.status==="held").toArray()).sort((a,b)=>b.updatedAt-a.updatedAt||a.id.localeCompare(b.id)):[]}),[scope,epoch]);
  const recordsKnown=lookup?.scope===scope&&lookup?.epoch===epoch;
  const records=recordsKnown?lookup.records:[];
  const dialog = useRef<HTMLDialogElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const [plan, setPlan] = useState<ResumePlan>();
  const [working, setWorking] = useState(false);
  const [opening,setOpening]=useState<{scope:string;epoch:number;hasCart:boolean;records:typeof records}>();
  const displayed=working&&opening?.scope===scope&&opening.epoch===epoch?opening:undefined;
  const [problem, setProblem] = useState("");
  const visibleLoading=useVisibleLoading();
  const showProblem = (error: unknown) => {if(isNavigationInterruption(error))return;reportPublicError(error);setProblem(publicErrorMessage(error,"保留中の会計を確認できませんでした"));};
  function close() {
    dialog.current?.close();
    setPlan(undefined);
    setProblem("");
  }
  async function resume(mode: "empty" | "hold" | "discard") {
    if (!plan || working || changing) return;
    if (mode === "discard" && !await confirmAction("現在のカートを破棄して保留中の会計を再開しますか？")) return;
    setOpening({scope,epoch,hasCart,records});setWorking(true);
    setProblem("");
    const stop=startLoading("会計を再開中…","dialog");
    try {
      await resumeHeldCart(plan,mode);
      flushSync(()=>{close();onResume();});
      notify("保留中の会計を再開しました");
    } catch (error) { showProblem(error); }
    finally { flushSync(()=>{setOpening(undefined);setWorking(false);});stop(); }
  }
  return <>
    <button type="button" className="held-carts-open line text-left" disabled={disabled} aria-haspopup="dialog"
      onClick={() => {
        setPlan(undefined);
        setProblem("");
        dialog.current?.showModal();
        dialog.current?.querySelector<HTMLElement>(".held-carts-content")?.focus({ preventScroll: true });
      }}>
      <Pause size={20} aria-hidden="true" />
      <b className="flex-1">保留中の会計</b>
      <span className="held-carts-count" aria-label={recordsKnown?records.length+"件":"保留中の会計を確認中"}>{recordsKnown?records.length:<SkeletonBlock className="pos-skeleton-inline"/>}</span>
      <ChevronRight size={18} aria-hidden="true" />
    </button>
    <dialog className="held-carts-dialog" ref={dialog} aria-label="保留中の会計" onClose={() => setPlan(undefined)} onCancel={e=>{if(working)e.preventDefault();}}>
      <div className="held-carts-content" inert={working} tabIndex={-1} ref={node => { node?.setAttribute("autofocus", ""); }}>
        <div className="held-carts-grip" aria-hidden="true" onPointerDown={event => {
          if (!event.isPrimary || working) return;
          drag.current = { x: event.clientX, y: event.clientY };
          event.currentTarget.setPointerCapture(event.pointerId);
        }} onPointerCancel={() => { drag.current = null; }} onPointerUp={event => {
          const start = drag.current;
          drag.current = null;
          if (!working && start && event.clientY - start.y > 70 && Math.abs(event.clientX - start.x) < (event.clientY - start.y) / 2) close();
        }}><div className="held-carts-handle" /></div>
        <div className="between">
          <h2>保留中の会計</h2><small>別のお客様に切り替えるために、この端末に一時保存したカートです。まだ売上には記録されていません。</small>
          <Button type="button" variant="ghost" size="icon" aria-label="閉じる" onClick={close}><X aria-hidden="true" /></Button>
        </div>
        {problem && <p role="alert" className="danger">{problem}</p>}
        <div className="held-carts-body">
          {plan ? <>
            <h3>会計の再開を確認</h3>
            {plan.changes.length > 0 && <>
              <p>商品情報が変更されています。最新の価格・税率で再開し、値引きを解除します。</p>
              <ul className="held-carts-changes">{plan.changes.map((change, i) => <li key={i}>{change}</li>)}</ul>
            </>}
            {(displayed?.hasCart??hasCart) ? <>
              <p>現在のカートをどうしますか？</p>
              <Button disabled={working || changing} onClick={() => void resume("hold")}>現在のカートを保留して再開</Button>
              <Button variant="outline" className="danger" disabled={working || changing} onClick={() => void resume("discard")}>現在のカートを破棄して再開</Button>
            </> : <Button disabled={working || changing} onClick={() => void resume("empty")}>{plan.changes.length ? "最新の内容で再開" : "再開する"}</Button>}
            <Button variant="ghost" onClick={() => setPlan(undefined)}>キャンセル</Button>
          </> : !displayed&&!recordsKnown?<SkeletonRows label="保留中の会計を読み込み中" rows={2}/>: (displayed?.records??records).length ? (displayed?.records??records).map(row => {
            const units = row.cart.reduce((n, item) => n + item.q, 0);
            const total = safeCartTotals(row.cart,row.discount,row.discountMode)?.total ?? 0;
            return <article key={row.id} className="held-cart-card">
              <small>{date.format(row.updatedAt)}</small>
              <div className="between"><span>{units}点</span><strong>{yen(total)}</strong></div>
              <div className="row">
                <Button disabled={working || changing} onClick={async () => {
                  setOpening({scope,epoch,hasCart,records});setWorking(true);
                  setProblem("");
                  const stop=startLoading("保留中の会計を確認中…","dialog");
                  try {
                    const next=await previewHeldCart(row.id);
                    const resumed=!next.changes.length&&!hasCart;
                    if(resumed)await resumeHeldCart(next,"empty");
                    if (resumed) {
                      flushSync(()=>{close();onResume();});
                      notify("保留中の会計を再開しました");
                    } else setPlan(next);
                  } catch (error) { showProblem(error); }
                  finally { flushSync(()=>{setOpening(undefined);setWorking(false);});stop(); }
                }}>再開</Button>
                <Button variant="outline" className="danger" disabled={working || changing}
                  onClick={async () => {
                    if (!await confirmAction("この保留中の会計を削除しますか？")) return;
                    setWorking(true);
    setProblem("");
                    try { await withLoading("保留を削除中…",()=>deleteHeldCart(row.id),"dialog"); notify("保留を削除しました"); }
                    catch (error) { showProblem(error); }
                    finally { setWorking(false); }
                  }}><Trash2 size={16} aria-hidden="true" />削除</Button>
              </div>
            </article>;
          }) : <p>保留中の会計はありません。</p>}
        </div>
        <Button variant="outline" onClick={close}>閉じる</Button>
        <small>保留はこの端末だけに保存されます。売上登録まで在庫は変更されません。</small>
      </div>
      {working&&visibleLoading?.presentation==="dialog"&&<LoadingOverlay label={visibleLoading.label}/>}
    </dialog>
  </>;
}
