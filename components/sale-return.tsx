import {ActionReason,RequiredMark} from "./required-field";
import {SignatureSkeletonImage} from "./refund-sign-preview";
import {useUnsavedGuard} from "./unsaved-guard";
import { Paginated } from "./paginated";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Item, Refund, Sale } from "../lib/db";
import { flushSync } from "react-dom";
import { startLoading } from "../lib/loading";
import {
  activeRefunds,
  refundLine,
  refundTotal,
  returnDay,
  returnedQuantity,
} from "../lib/refunds";
import { returnProducts, refreshRecordedRefund } from "../lib/sales";
import { reportPublicError } from "../lib/public-error";
import { fail, notify, yen } from "../lib/store";
import { RefundSignEditor } from "./refund-sign-editor";
import { canUseRefundSignature, captureRefundScope, assertRefundScope, refundScopeCurrent, type RefundScope } from "../lib/refund-scope";
import { SharedNetworkError, useShared } from "../lib/shared";
import { PenLine } from "lucide-react";
import { Button } from "./button";
import {rememberPageScrollPosition,scrollToListStart} from "../lib/scroll";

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
  const [selectionPage,setSelectionPage]=useState(0);
  const stepRoot=useRef<HTMLDivElement>(null);
  const selectionReturn=useRef<(()=>boolean)|undefined>(undefined);
  const confirming=Boolean(request);
  useLayoutEffect(()=>{
    const node=stepRoot.current;
    if(!node)return;
    if(!confirming){
      const restore=selectionReturn.current;
      selectionReturn.current=undefined;
      if(restore?.())return;
    }
    scrollToListStart(node);
  },[confirming]);
  const [restock, setRestock] = useState(true);
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [submitted, setSubmitted] = useState<{refund:Refund;signature?:string}>();
  const [signature,setSignature] = useState<string>();
  const [previewFailed,setPreviewFailed] = useState(false);
  const [editor,setEditor] = useState<string>();
  const [baseSaleVersion,setBaseSaleVersion] = useState<number>();
  const [scope,setScope] = useState<RefundScope>();
  const [online,setOnline] = useState(()=>typeof navigator!== "undefined" && navigator.onLine);
  const submitting = useRef(false);
  const observedSale=useRef(sale),alive=useRef(true);
  useLayoutEffect(()=>{observedSale.current=sale;},[sale]);
  useLayoutEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  const guard=useUnsavedGuard(()=>Object.values(quantities).some(q=>q>0)||request||signature?JSON.stringify([quantities,request,restock,signature]):undefined);
  useShared(state=>state.active);
  useShared(state=>state.offline);
  useShared(state=>state.pendingCount);
  useShared(state=>state.error);
  useShared(state=>state.account?.refundSignatures);
  useEffect(()=>{
    const changed=()=>setOnline(navigator.onLine);
    const invalidate=()=>{if(scope && !refundScopeCurrent(scope)){setSignature(undefined);setEditor(undefined);}};
    window.addEventListener("online",changed);window.addEventListener("offline",changed);
    window.addEventListener("offline",invalidate);window.addEventListener("storage",invalidate);
    const unsub=useShared.subscribe(invalidate);
    return()=>{window.removeEventListener("online",changed);window.removeEventListener("offline",changed);window.removeEventListener("offline",invalidate);window.removeEventListener("storage",invalidate);unsub();};
  },[scope]);
  const current = scope && refundScopeCurrent(scope);
  const stale = Boolean(request && !submitted && baseSaleVersion !== sale.updatedAt);
  function clearSign(){setSignature(undefined);setEditor(undefined);setPreviewFailed(false);}
  const earliest = returnDay(sale.createdAt);
  const today = request ? returnDay(request.createdAt) : earliest;
  const visibleSignature = current && !stale ? (submitted?.signature ?? signature) : undefined;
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
    if(submitting.current || confirmed || !scope || stale) return;
    const pending = submitted ?? {refund,signature};
    submitting.current = true;
    setSubmitted(pending);
    setBusy(true);
    const stop=startLoading("返品を登録中…");
    try {
      assertRefundScope(scope);
      const result=await returnProducts(sale.id, pending.refund, pending.signature,scope);
      if(!refundScopeCurrent(scope))return;
      if(result==="confirmed-pending"||!await waitForProjection(pending.refund,scope)){
        if(!alive.current||!refundScopeCurrent(scope))return;
        setConfirmed(true);
        notify("返品は登録済みです。履歴の更新を確認してください。");
        return;
      }
      finishConfirmed();
    } catch (error) {
      // Once a response was lost, a later rejection need not prove the first
      // request did not commit. Keep the original ID and signature immutable.
      if(!submitted && !(error instanceof SharedNetworkError)) setSubmitted(undefined);
      fail(error);
    } finally {
      submitting.current = false;
      flushSync(()=>setBusy(false));
      stop();
    }
  }
  async function waitForProjection(refund:Refund,scope:RefundScope){
    // Committed financial state is definitive; wait briefly for the actual
    // same-sale history row instead of closing into the old visible history.
    const until=performance.now()+1500;
    while(alive.current&&refundScopeCurrent(scope)){
      if(observedSale.current.id===sale.id&&observedSale.current.refunds?.some(row=>row.id===refund.id))return true;
      if(performance.now()>=until)break;
      await new Promise<void>(resolve=>setTimeout(resolve,16));
    }
    return false;
  }
  function finishConfirmed(){
    // The transaction has completed. An unrelated scroll/close failure can
    // never be interpreted as a rejected financial mutation.
    try{close();}catch(error){reportPublicError(error);}
    notify("返品を登録しました");
  }
  async function checkConfirmed(){
    if(!scope||!submitted||submitting.current)return;
    submitting.current=true;setBusy(true);
    const stop=startLoading("返品履歴を確認中…");
    try{
      if(await refreshRecordedRefund(sale.id,submitted.refund,submitted.signature,scope)&&await waitForProjection(submitted.refund,scope))finishConfirmed();
      else if(alive.current&&refundScopeCurrent(scope))notify("返品は登録済みです。履歴の更新を確認してください。");
    }catch(error){reportPublicError(error);if(refundScopeCurrent(scope))notify("返品は登録済みです。履歴の更新を確認してください。");}
    finally{submitting.current=false;flushSync(()=>setBusy(false));stop();}
  }

  if (request)
    return (
      <div ref={stepRoot} className="sale-return scroll-mt-4" aria-label="返品の確認">
        <h3>返品の確認</h3>
        <Paginated key="confirmation" items={request.lines} label="返品確認の明細" render={(page) => page.map((line) => (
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
          返品日 <RequiredMark/>
          <input aria-required="true"
            type="date"
            min={earliest}
            max={today}
            value={request.returnDate ?? ""}
            disabled={busy || !!submitted}
            onChange={(e) =>
              {clearSign();setRequest({ ...request, returnDate: e.target.value });}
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
              onChange={(e) => {clearSign();setRestock(e.target.checked);}}
            />
          </label>
        )}
        <p>返金は元のお支払い方法に応じて別途行ってください。</p>
        {stale && <p role="alert">返品内容が更新されました。商品選択に戻って確認し直してください。</p>}
        <div className="refund-sign-field">
          <div className="between"><b>受領サイン（任意）</b><small>{visibleSignature ? "署名済み" : "未署名"}</small></div>
          {visibleSignature && (previewFailed ? <>
            <div role="alert" className="muted text-sm"><p>署名画像をこの端末で表示できません。署名は受領済みです。必要に応じて書き直すか削除してください。</p><details><summary>サポート用の番号</summary>V03</details></div>
            <Button variant="outline" onClick={()=>setPreviewFailed(false)}>再表示</Button>
          </> : <SignatureSkeletonImage src={visibleSignature} alt="受領サインの確認画像" onError={()=>setPreviewFailed(true)}/>)}
          {current && !stale && online && canUseRefundSignature() && <Button type="button" variant="outline" disabled={busy || !!submitted}
            onClick={()=>setEditor(crypto.randomUUID())}><PenLine aria-hidden="true" size={18}/>{signature ? "サインを書き直す" : "受領サインを追加"}</Button>}
          {!signature && (!online || !canUseRefundSignature()) && <small>{online ? "署名保存はこの店舗では利用できません。" : "署名画面は通信接続時に利用できます。"}署名なしで返品を登録できます。</small>}
          {visibleSignature && <Button variant="ghost" disabled={busy || !!submitted} onClick={clearSign}>サインを削除</Button>}
          {editor && current && !stale && <RefundSignEditor session={editor} isCurrent={()=>!!scope && refundScopeCurrent(scope) && !!request && !submitted}
            onCancel={()=>setEditor(undefined)} onResult={image=>{setPreviewFailed(false);setSignature(image);setEditor(undefined);}}/>}
        </div>
        {confirmed ? <p role="status">返品は登録済みです。再度返品せず履歴を確認してください。</p> : submitted && !busy && <p role="status">返品結果を確認中です。同じ内容で再試行してください。</p>}
        {!confirmed&&<ActionReason id="return-date-reason" reason={!busy&&(!current?"店舗または権限を確認してください。":stale?"返品内容を確認し直してください。":!request.returnDate||request.returnDate<earliest||request.returnDate>today?"返品日を入力可能な範囲で指定してください。":false)}/>}
        {confirmed ? <Button disabled={busy||!current} onClick={()=>void checkConfirmed()}>履歴を確認</Button> : <Button
          aria-describedby={!busy&&(!current||stale||!request.returnDate||request.returnDate<earliest||request.returnDate>today)?"return-date-reason":undefined}
          disabled={
            busy || !current || stale ||
            !request.returnDate ||
            request.returnDate < earliest ||
            request.returnDate > today
          }
          onClick={() =>
            void submit(
              submitted?.refund ?? { ...request, restock: canRestock && restock },
            )
          }
        >
          {yen(refundTotal(request))}の返品を確定
        </Button>}
        <Button
          variant="ghost"
          disabled={busy || !!submitted}
          onClick={() => {
            const back=()=>{clearSign();setSubmitted(undefined);setRequest(undefined);};
            // Product quantities remain selected; only confirm when leaving
            // actually discards a signature, custom return date or restock choice.
            if(signature||request.returnDate!==returnDay(request.createdAt)||restock!==request.restock)guard(back);
            else back();
          }}
        >
          商品選択に戻る
        </Button>
      </div>
    );

  return (
    <div ref={stepRoot} className="sale-return scroll-mt-4" aria-label="返品する商品">
      <h3>返品する商品を選ぶ</h3>
      <Paginated key="selection" items={items} label="返品する商品" page={selectionPage} onPageChange={setSelectionPage} render={(page) => page.map((item) => {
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
      <ActionReason id="return-items-reason" reason={!selected.length&&"返品する商品の数量を1点以上選んでください。"}/><Button
        aria-describedby={!selected.length?"return-items-reason":undefined}
        disabled={!selected.length}
        onClick={() => {
          try {setScope(captureRefundScope());setBaseSaleVersion(sale.updatedAt);} catch(error){fail(error);return;}
          selectionReturn.current=rememberPageScrollPosition();
          clearSign();
          setRequest({
            id: crypto.randomUUID(),
            createdAt: Date.now(),
            returnDate: returnDay(Date.now()),
            restock,
            lines: selected,
          });
        }}
      >
        返品内容を確認
      </Button>
      <Button variant="ghost" onClick={()=>guard(close)}>
        取引詳細に戻る
      </Button>
    </div>
  );
}
