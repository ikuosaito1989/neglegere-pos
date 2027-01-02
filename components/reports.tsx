import {useRetainedBackScreen} from "./use-retained-back-screen";
import {useNativeResumeView,type NativeRestore} from "./use-native-resume";
import {SkeletonRows,SkeletonBlock} from "./skeleton";
import { native } from "../lib/platform";
import {GuideArt} from "./guide-art";
import {CloudStoreGuide} from "./cloud-store-guide";
import {guardUnsaved} from "../lib/unsaved-drafts";
import { discountYen } from "../lib/checkout-discounts";
import {FirstGuideDialog} from "./first-guide";
import {StoreInfoScreen,prepareStoreInfo,type PreparedStoreInfo} from "./store-info-screen";
import {prepareNavigation,cancelNavigationPreparation} from "../lib/navigation-preparation";
import {readSound,type ScanSound} from "../lib/scan-sound";
import {storeInfoScopeCurrent} from "../lib/store-info";
import {cancelPendingNavigation} from "../lib/detail-transition";
import { ReceiptIssuance,prepareReceipt,type ReceiptRequest } from "./receipt-preview";
import { captureReceiptScope } from "../lib/receipts";
import { MessageCircle, FileText, ShieldCheck, CalendarDays, Package } from "lucide-react";
import { confirmAction } from "./confirmation-dialog";
import { Paginated } from "./paginated";
import { startLoading, withLoading } from "../lib/loading";
import { UpdateSettings } from "./app-update";
import { Sharing } from "./sharing";
import { ShopManagement, useShopManagementAvailability, type ShopManagementMode } from "./shops";
import { RefundSignPreview } from "./refund-sign-preview";
import { SaleReturn } from "./sale-return";
import { sharedDestination, currentShopId } from "../lib/shops";
import {
  activeRefunds,
  refundTotal,
  returnedQuantity,
  returnDay,
} from "../lib/refunds";
import { remoteId, useShared, ownStaffStore, effectiveStaffDisplayName } from "../lib/shared";
import release from "../version.json";
import { BackHeading } from "./back-heading";
import { SoundSettings } from "./sound-settings";
import { ThemeSettings, useThemeLabel } from "./theme-settings";
import { PaymentQrSettings } from "./payment-qr";
import { useState,useRef,useEffect,useLayoutEffect,useId } from "react";
import { flushSync } from "react-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { scrollToPageTop,rememberPageScrollPosition,scrollToListStart } from "../lib/scroll";
import { db,type Sale,type Item,type PaymentQr } from "../lib/db";
import { backupDevice, restoreDevice } from "../lib/backup";
import {
  cancelRefund,
  cancel,
  day,
  includedTax,
} from "../lib/sales";
import {
  download,
  fail,
  notify,
  usePOS,
  productPrice,
  yen,
} from "../lib/store";
import { BookOpen, ChevronRight, Wallet, Store, Users, UserRound, UserRoundPlus, Palette, Volume2, Gauge, DatabaseBackup, Info, Plus } from "lucide-react";
import { CashClosing,prepareCashClosing,type PreparedCashClosing } from "./cash-closing";
import { SalesExport } from "./sales-export";
import { isStorageQuotaError } from "../lib/device-storage";
import { SharedStorageUsage, canSeeSharedStorageUsage,prepareUsage,type PreparedUsage } from "./shared-storage-usage";
import { Button } from "./button";
import { SalesTrend, useSalesDay } from "./sales-trend";
import { SalesSummaryChart } from "./sales-summary-chart";
import { readOverview, readReportHistory, readReportSummary, captureReportScope, type PreparedReports, type PreparedSummary, type HistoryPage } from "../lib/report-read";
import { IndexedPager } from "./indexed-pager";
import { GrossProfit, grossMonthPeriod, prepareGross, type PreparedGross } from "./gross-profit";
export type { PreparedReports } from "../lib/report-read";
export function prepareReports(){return readOverview(returnDay(Date.now()));}
function HistoryPanel({initial,onBack,indexReady,onPageReady}:{initial:HistoryPage;onBack:()=>void;indexReady:boolean;onPageReady?:(page:number)=>void}){
  const [page,setPage]=useState(initial.page);
  const cache=useRef(initial);
  const loaded=useLiveQuery(async()=>{const data=await readReportHistory(page,cache.current,indexReady);cache.current=data;return data;},[page,indexReady])??initial;
  useLayoutEffect(()=>{if(loaded.requested===page)onPageReady?.(loaded.page);},[loaded.requested,loaded.page,page,onPageReady]);
  return <section>
    <BackHeading title="売上履歴一覧" onBack={onBack}/>
    <IndexedPager count={loaded.count} page={loaded.page} pending={loaded.requested!==page} label="売上履歴" go={setPage}>
      <SaleRows sales={loaded.sales} items={loaded.items}/>
    </IndexedPager>
  </section>;
}
function SummaryPanel({initial,onBack,today,indexReady,children,exportButton,exportCard}:{initial:PreparedSummary;onBack:()=>void;today:string;indexReady:boolean;children:React.ReactNode;exportButton:React.ReactNode;exportCard:React.ReactNode}){
  const [mode,setMode]=useState(initial.mode);
  const [gross,setGross]=useState<PreparedGross>();
  const canGross=useShared(s=>!remoteId||Boolean(s.account?.productDetails));
  const grossReady=useShared(s=>!remoteId||Boolean(s.account?.productDetails&&s.active?.id===remoteId&&!s.syncingInitial&&!s.syncError&&!s.pendingCount&&!s.offline&&!s.error));
  function openGross(){
    if(gross||!grossReady)return;
    const scope=captureReportScope();
    void prepareNavigation("report-gross",()=>prepareGross(grossMonthPeriod(today.slice(0,7))),setGross,scope.current,false).catch(fail);
  }
  const [prepared,setPrepared]=useState(initial);
  const cache=useRef(prepared);
  const loaded=useLiveQuery(async()=>{const data=await readReportSummary(mode,cache.current,indexReady);cache.current=data;return data;},[mode,indexReady]);
  const result=loaded?.mode===mode?loaded:prepared;
  function change(next:string){
    const scope=captureReportScope();
    void prepareNavigation("report-summary:"+next,()=>readReportSummary(next),data=>{
      cache.current=data;setPrepared(data);setMode(next);
    },scope.current,false).catch(fail);
  }
  return <div className="split">
    <section><BackHeading title="売上の詳細" onBack={onBack}/>{exportButton}</section>
    <section>
      <h2>売上集計</h2>
      {canGross&&<div className="grid grid-cols-2 gap-2" role="group" aria-label="売上集計の表示">
        <Button type="button" variant={!gross?"default":"outline"} aria-pressed={!gross} onClick={()=>{cancelNavigationPreparation();setGross(undefined);}}>売上</Button>
        <Button type="button" variant={gross?"default":"outline"} aria-pressed={!!gross} disabled={!grossReady} onClick={openGross}>粗利</Button>
      </div>}
      {gross&&canGross?(grossReady&&gross.scope.current()?<GrossProfit initial={gross} today={today}/>:<p role="status">同期を完了してから粗利を確認してください。</p>):<>
      <select aria-label="集計方法" value={mode} onChange={e=>change(e.target.value)}>
        {["日別","月別","商品別","支払い別","税率別"].map(x=><option key={x}>{x}</option>)}
      </select>
      <SalesSummaryChart rows={result.rows} mode={mode} today={today}/>
      <Paginated key={mode} items={result.rows} label="売上集計" render={page=>page.map((r,i)=>
        <div key={i} className="line"><b className="flex-1">{r.label}</b><small>{r.count} 点</small><b>{yen(r.value)}</b></div>
      )}/></>}
    </section>
    {exportCard}
    {children}
  </div>;
}
function ReportOverviewSkeleton(){return <div className="split"><section className="sales-overview"><h2>本日の売上</h2><SkeletonBlock className="pos-skeleton-total"/><SkeletonRows label="売上を読み込み中" rows={2}/><SkeletonBlock className="pos-skeleton-panel"/></section><section><h2>売上履歴</h2><SkeletonRows label="売上履歴を読み込み中" rows={2}/></section></div>;}
export function Reports({prepared,onRegister,nativeRestore}:{prepared?:PreparedReports;onRegister?:()=>void;nativeRestore?:NativeRestore}={}) {
  const currentDay=useSalesDay();
  const exportSection=useRef<HTMLElement>(null),summaryExportSection=useRef<HTMLElement>(null);
  function openExport(){
    // Keep ordinary chart/detail navigation unchanged. Jump directly to the
    // existing report options, without adding a second export form or state.
    const target=summary?summaryExportSection.current:exportSection.current;
    target?.focus({preventScroll:true});
    if(target)scrollToListStart(target);
  }
  const [history,setHistory]=useState<HistoryPage>();
  const [historyPage,setHistoryPage]=useState(0);
  const resumeHistoryPage=nativeRestore?.snapshot.sales?.page;
  const [restoreHistoryFailed,setRestoreHistoryFailed]=useState(false);
  const restoringHistory=resumeHistoryPage!==undefined&&!history&&!restoreHistoryFailed;
  const [summary,setSummary]=useState<PreparedSummary>();
  const [cashPrepared,setCashPrepared]=useState<PreparedCashClosing>();
  const canCloseCash=useShared(s=>!remoteId||(s.active?.role==="owner"&&s.account?.cashClosing));
  const scopeReady=useShared(s=>!remoteId||(s.active?.id===remoteId&&s.active?.role!=="cashier"&&!s.offline&&!s.error));
  const completeHistory=useShared(s=>!remoteId||Boolean(s.active?.id===remoteId&&!s.offline&&!s.syncingInitial&&!s.syncError&&!s.pendingCount));
  const overviewRetained=useRetainedBackScreen(Boolean(summary||history||cashPrepared&&canCloseCash),()=>scopeReady);
  const summaryRetained=useRetainedBackScreen(Boolean(history&&summary),()=>scopeReady);
  const [lastOverview,setLastOverview]=useState<{data:PreparedReports;scope:ReturnType<typeof captureReportScope>}>();
  const overviewReturn=useRef<(()=>boolean)|undefined>(undefined);
  const restoringOverview=useRef(false);
  const cache=useRef(prepared);
  const cacheScope=useRef<ReturnType<typeof captureReportScope>|undefined>(undefined);
  const progress=useLiveQuery(async()=>{
    if(!scopeReady)return undefined;
    const scope=captureReportScope();if(!scope.current())return undefined;
    const totals=await scope.database.reportTotals.get("global");
    return scope.current()?{ready:!!totals?.ready,processed:totals?.saleCount??0}:undefined;
  },[scopeReady]);
  const indexReady=progress?.ready??Boolean(prepared?.revision);
  const result=useLiveQuery(async()=>{
    if(!currentDay||!scopeReady)return undefined;
    const scope=captureReportScope();if(!scope.current())return undefined;
    // Retain the authorized overview while a detail is open, without rereading
    // it or leaving an empty layout when Back restores the prior scroll.
    if(history||cashPrepared)return cacheScope.current?.current()?cache.current:prepared;
    const next=await readOverview(currentDay,cacheScope.current?.current()?cache.current:prepared,indexReady);
    if(!scope.current())return undefined;
    cache.current=next;cacheScope.current=scope;
    // The live query briefly clears its value as dependency keys change.
    // Keep the last authorized complete layout for Back until the fresh read resolves.
    setLastOverview({data:next,scope});return next;
  },[currentDay,!!history,!!cashPrepared,scopeReady,indexReady])??(lastOverview?.scope.current()&&lastOverview.data.day===currentDay?lastOverview.data:prepared?.day===currentDay?prepared:undefined);
  useEffect(()=>{
    if(!restoringHistory||resumeHistoryPage===undefined||!scopeReady)return;
    const selected=captureReportScope();let cancelled=false;
    void readReportHistory(resumeHistoryPage).then(data=>{
      if(cancelled||!selected.current())return;
      setHistoryPage(data.page);setHistory(data);
    }).catch(()=>{
      if(cancelled)return;
      setRestoreHistoryFailed(true);nativeRestore?.finish();
    });
    return()=>{cancelled=true;};
  // Resume identity is a fixed startup page, never re-issued on every render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[restoringHistory,resumeHistoryPage,scopeReady]);
  useNativeResumeView(3,scopeReady&&!restoringHistory&&!summary&&!cashPrepared&&(!!history||!!result&&result.day===currentDay),nativeRestore,undefined,history?{view:"history",page:historyPage}:undefined);
  // Native PWA focus restoration can reset the pane after the detail has
  // unmounted. Restore only an explicit Back, after the overview's actual rows
  // exist. Cancel the delayed restoration as soon as the user interacts.
  useLayoutEffect(()=>{
    if(history||summary||cashPrepared||!result||result.day!==currentDay||!scopeReady||!restoringOverview.current)return;
    const restore=overviewReturn.current;if(!restore)return;
    let frame=0,active=true;
    const cleanup=()=>{active=false;cancelAnimationFrame(frame);window.removeEventListener("pointerdown",cancel,true);window.removeEventListener("touchstart",cancel,true);window.removeEventListener("wheel",cancel,true);window.removeEventListener("keydown",cancel,true);};
    const cancel=()=>{restoringOverview.current=false;overviewReturn.current=undefined;cleanup();};
    window.addEventListener("pointerdown",cancel,true);window.addEventListener("touchstart",cancel,true);window.addEventListener("wheel",cancel,true);window.addEventListener("keydown",cancel,true);
    frame=requestAnimationFrame(()=>{if(active){if(!restore()){cancel();return;}frame=requestAnimationFrame(()=>{if(active){restore();cancel();}});}});
    return cleanup;
  },[history,summary,cashPrepared,result,scopeReady,currentDay]);
  function openHistory(){
    const scope=captureReportScope(),restore=rememberPageScrollPosition();
    void prepareNavigation("report-history",()=>readReportHistory(0),data=>{if(summary)summaryRetained.capture();else{overviewReturn.current=restore;overviewRetained.capture();}setHistoryPage(data.page);setHistory(data);scrollToPageTop();},scope.current).catch(fail);
  }
  function openDetail(){
    const scope=captureReportScope(),restore=rememberPageScrollPosition();
    void prepareNavigation("report-detail",()=>readReportSummary("日別"),data=>{overviewReturn.current=restore;overviewRetained.capture();setSummary(data);scrollToPageTop();},scope.current).catch(fail);
  }
  if(!scopeReady)return null;
  if(!currentDay||restoringHistory)return <ReportOverviewSkeleton/>;
  if(!result||result.day!==currentDay){
    if(history&&!summary)return <HistoryPanel indexReady={indexReady} initial={history} onPageReady={setHistoryPage} onBack={()=>setHistory(undefined)}/>;
    return <ReportOverviewSkeleton/>;
  }
  const lower=<>
    <section>
      <h2>税率別売上（取消を除く全期間）</h2>
      {(!indexReady||!result.tax)&&<><p className="muted">全期間の税率別売上を集計しています</p><SkeletonRows label="税率別売上を集計中" rows={4}/></>}{indexReady&&result.tax&&([0,1,8,10] as const).map(rate=>{
        const total=result.tax![rate];return <div className="line" key={rate}><span>{rate?rate+"％":"税設定なし"}</span><b>{yen(total)}</b><small>内税 {yen(includedTax(total,rate))}</small></div>;
      })}
    </section>
    <section>
      <h2>売上履歴</h2>
      <SaleRows sales={result.sales} items={result.items}/>
      {result.count>5&&<Button variant="outline" onClick={openHistory}>すべて見る（{result.count}件）</Button>}
    </section>
  </>;
  const exportButton=<Button variant="outline" className="w-full justify-between" onClick={openExport}><span className="flex items-center gap-2"><FileText aria-hidden="true" size={18}/>帳票を出力する</span><ChevronRight aria-hidden="true" size={18}/></Button>;
  const exportCard=<SalesExport today={currentDay} sectionRef={exportSection}/>;

  const today=indexReady?result.days?.[6]:undefined;
  return <><div {...overviewRetained.props}><div className="split">
    <section className="sales-overview">
      <h2>本日の売上</h2>
      {result.count===0&&completeHistory&&<div className="pos-empty-guide"><GuideArt name="empty-guide/sales"/><small>イラストは表示例です</small><h2>売上はここで確認できます</h2><p>会計を完了すると、売上・履歴・グラフ・帳票を自動で確認できます。</p>{onRegister&&<Button onClick={onRegister}>レジへ移動</Button>}</div>}
      {today?<div className="between"><strong className="total">{yen(today.value)}</strong>{today.transactions} 件</div>:<p role="status" className="muted">売上を集計しています{result.count? "（"+Math.min(100,Math.floor((progress?.processed??0)*100/result.count))+"%）":""}</p>}
      {canCloseCash&&<Button variant="outline" className="w-full justify-between" onClick={()=>{
        const scope=captureReportScope(),restore=rememberPageScrollPosition();
        void prepareNavigation("cash-closing",()=>prepareCashClosing(),data=>{overviewReturn.current=restore;overviewRetained.capture();setCashPrepared(data);scrollToPageTop();},scope.current).catch(fail);
      }}>
        <span className="flex items-center gap-2"><Wallet aria-hidden="true"/>レジ締め</span>
        <span className="flex items-center gap-2 text-sm font-normal">{result.cash.open?"営業中":result.cash.last?.close&&returnDay(result.cash.last.close.at)===currentDay?"締め済み":"未実施"}<ChevronRight aria-hidden="true"/></span>
      </Button>}
      {exportButton}
      {indexReady&&result.days?<SalesTrend days={result.days}/>:<SkeletonBlock className="pos-skeleton-panel"/>}
      <Button variant="outline" className="w-full justify-between" onClick={openDetail}>売上の詳細を見る <ChevronRight aria-hidden="true" size={18}/></Button>
    </section>
    {exportCard}
    {lower}
  </div></div>
    {(summary||history||cashPrepared&&canCloseCash)&&<div data-back-retained-front>
      {summary&&<div {...summaryRetained.props}><SummaryPanel indexReady={indexReady} initial={summary} onBack={()=>{restoringOverview.current=true;setSummary(undefined);}} today={currentDay} exportButton={exportButton} exportCard={<SalesExport today={currentDay} sectionRef={summaryExportSection}/>}>{lower}</SummaryPanel></div>}
      {history&&<div data-back-retained-front><HistoryPanel indexReady={indexReady} initial={history} onPageReady={setHistoryPage} onBack={()=>{if(!summary)restoringOverview.current=true;setHistory(undefined);}}/></div>}
      {cashPrepared&&canCloseCash&&<CashClosing prepared={cashPrepared} onBack={()=>{restoringOverview.current=true;setCashPrepared(undefined);}}/>}
    </div>}
  </>;
}
export function SaleRows({ sales, items, preview=false, refundId }: { sales: Sale[]; items: Item[]; preview?: boolean; refundId?:string }) {
  const [returnId, setReturnId] = useState<string>();
  const returnOrigin=useRef<{saleId:string;restore:()=>boolean}|undefined>(undefined);
  const [receiptRequest,setReceiptRequest]=useState<ReceiptRequest>();
  const receiptAvailable=useShared(s=>!preview && (!remoteId||Boolean(s.account?.receipts&&!s.offline&&!s.error&&s.active?.role!=="cashier")));
  const canCancel = useShared((s) => !preview && (!remoteId || s.active?.role === "owner"));
  const canViewInternalNotes = useShared(s => !preview && (!remoteId || Boolean(s.active && s.active.role !== "cashier" && !s.offline && !s.error && s.account?.stores.some(store => store.id === remoteId && store.role === s.active?.role))));
  const canReturn = !preview && (remoteId ? canCancel : !sharedDestination(currentShopId));
  const lines = new Map<string, Item[]>();
  for (const item of items) {
    const group = lines.get(item.saleId);
    if (group) group.push(item);
    else lines.set(item.saleId, [item]);
  }
  return (
    <>
      {receiptRequest&&<ReceiptIssuance key={receiptRequest.saleId} request={receiptRequest} onClose={()=>setReceiptRequest(undefined)}/>}
      {!sales.length && <p>会計を完了すると履歴が表示されます。</p>}
      {sales.map((s) => {
        const items = lines.get(s.id) ?? [];
        const hasRefunds = activeRefunds(s).length > 0;
        const hasRemaining = items.some(
          (item) => returnedQuantity(s, item.id) < item.quantity,
        );
        return (
          <details key={s.id} className="sale-history-entry" open={preview || undefined}>
            <summary>
              {new Date(s.createdAt).toLocaleString("ja-JP")}　{yen(s.total)}{" "}
              {s.void
                ? "取消済み"
                : hasRefunds
                  ? hasRemaining
                    ? "一部返品済み"
                    : "返品済み"
                  : ""}
            </summary>
            <Paginated items={items} label="会計明細" render={(page) => page.map((l) => (
              <div key={l.id} className="line">
                <div>{l.name} × {l.quantity}{l.adHoc&&<small className="muted">（未登録商品）</small>}{l.lineDiscount&&<small className="block muted">商品値引き {l.lineDiscount.mode==="percent"?l.lineDiscount.value+"%・":""}−{yen(discountYen(l.price*l.quantity,l.lineDiscount))}</small>}</div>
                <div className="text-right"><b>{productPrice(l.price, l.taxRate)} / 点</b>{s.cartDiscount&&<small className="block">お会計時 {yen(l.net)}</small>}</div>
              </div>
            ))} />
            <p>
              {s.method} ・ 値引き {yen(s.discount)} ・ 預かり {yen(s.paid)}
            </p>
            {s.cartDiscount&&<small>会計全体の値引き：{s.cartDiscount.mode==="percent"?s.cartDiscount.value+"%":yen(s.cartDiscount.value)}</small>}
            {!preview && s.cashier && <p>担当 {s.cashier}</p>}
            {canViewInternalNotes && s.memo && <div className="whitespace-pre-wrap break-words"><b>会計メモ</b><p>{s.memo}</p></div>}
            {canViewInternalNotes && s.discountReason && <div className="whitespace-pre-wrap break-words"><b>値引き理由</b><p>{s.discountReason}</p></div>}
            {s.offlineSyncedAt !== undefined && (
              <p>オフライン会計 ・ クラウド保存 {new Date(s.offlineSyncedAt).toLocaleString("ja-JP")}。締め済みの履歴には後から反映されないため、必要に応じて現金残高を確認してください。</p>
            )}
            {!!s.offlineStockReview && <p role="alert">在庫差異 {s.offlineStockReview} 点：実在庫を確認してください。</p>}
            {!!s.refunds?.length && (
              <div className="refund-history">
                <h3>返品履歴</h3>
                <Paginated items={refundId ? (s.refunds ?? []).filter(r=>r.id===refundId) : s.refunds ?? []} label="返品履歴" render={(page) => page.map((refund) => (
                  <div
                    key={refund.id}
                    data-focused-refund={refundId===refund.id ? "" : undefined}
                    className="refund-history-entry"
                  >
                    <div className="refund-history-heading" data-cancelled={refund.cancelledAt !== undefined || undefined}>
                      <span className="refund-history-date">
                        <CalendarDays size={18} aria-hidden="true"/>
                        <span>返品日{" "}{(refund.returnDate ?? day(refund.createdAt)).replaceAll("-", "/")}</span>
                      </span>
                      <b className="refund-history-amount">返金 {yen(refundTotal(refund))}</b>
                    </div>
                    <small>
                      登録 {new Date(refund.createdAt).toLocaleString("ja-JP")}
                    </small>
                    <div className="refund-history-lines">
                      <Paginated items={refund.lines} label="返品明細" render={(page) => page.map((line) => (
                        <div key={line.itemId}>
                          {items.find((item) => item.id === line.itemId)?.name} ×{" "}
                          {line.quantity}
                        </div>
                      ))} />
                    </div>
                    {refund.cancelledAt !== undefined ? (
                      <p className="refund-history-cancelled">
                        返品取消済み　
                        {new Date(refund.cancelledAt).toLocaleString("ja-JP")}
                      </p>
                    ) : (
                      <small className="refund-history-stock">
                        <Package size={18} aria-hidden="true"/>
                        <span>{refund.restock &&
                          refund.lines.some((line) =>
                            items.some(
                              (item) => item.id === line.itemId && item.tracked,
                            ),
                          )
                            ? "在庫に戻しました"
                            : "在庫の変更なし"}</span>
                      </small>
                    )}
                    {canReturn && (refund.signed || (refund.cancelledAt === undefined && !s.void && returnId !== s.id)) && (
                      <div className="refund-history-actions">
                        {refund.signed && <RefundSignPreview saleId={s.id} refundId={refund.id}/>}
                        {refund.cancelledAt === undefined && !s.void && returnId !== s.id && (
                          <Button
                            variant="outline"
                            className="danger refund-history-cancel"
                            onClick={async () => {
                              const amount = yen(refundTotal(refund));
                              if (
                                !await confirmAction(
                                  amount +
                                    "の返品を取り消しますか？\n売上と返品可能数を戻し、返品時に戻した在庫を減らします。\n返金済みの場合は、お客様から代金を受け取ってください。",
                                )
                              )
                                return;
                              void withLoading("返品を取り消し中…", () =>
                                cancelRefund(s.id, refund.id),
                              )
                                .then(() => notify("返品を取り消しました"))
                                .catch(fail);
                            }}
                          >
                            返品を取り消す
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                ))} />
              </div>
            )}
            <div className="sale-history-actions">{receiptAvailable&&!s.void&&!hasRefunds&&items.length>0&&<Button variant="outline" onClick={()=>{try{void prepareReceipt({saleId:s.id,scope:captureReceiptScope()},setReceiptRequest).catch(fail);}catch(e){fail(e);}}}>領収書を発行・再発行</Button>}
            {receiptAvailable&&(s.void||hasRefunds)&&<small>取消・返品済みのため領収書は発行できません。</small>}
            {canReturn &&
              !s.void &&
              (hasRemaining || returnId === s.id) &&
              (returnId === s.id ? (
                <SaleReturn
                  sale={s}
                  items={items}
                  close={() => {
                    const prior=returnOrigin.current;
                    returnOrigin.current=undefined;
                    flushSync(()=>setReturnId(undefined));
                    if(prior?.saleId===s.id)prior.restore();
                  }}
                />
              ) : (
                <Button variant="outline" onClick={() => guardUnsaved(()=>{returnOrigin.current={saleId:s.id,restore:rememberPageScrollPosition()};setReturnId(s.id);})}>
                  商品を返品
                </Button>
              ))}
            {canCancel && !s.void && !hasRefunds && returnId !== s.id && (
              <Button
                className="danger"
                variant="ghost"
                onClick={async () => {
                  if (
                    await confirmAction(
                      "会計を取り消し、在庫を戻しますか？ 削除済みの商品は、同名の商品がない場合に再登録されます。",
                    )
                  )
                    withLoading("会計を取り消し中…", () => cancel(s.id))
                      .then(() => notify("取り消しました"))
                      .catch(fail);
                }}
              >
                会計取消
              </Button>
            )}</div>
          </details>
        );
      })}
    </>
  );
}

type SettingPanel = "shop-management" | "shop-add" | "store" | "staff" | "join" | "account" | "payment" | "theme" | "sound" | "usage" | "backup" | "contact";

function SettingRow({ title, Icon, value, onClick, disabled, href }: {
  title: string; Icon: typeof Store; value?: string; onClick?: () => void; disabled?: boolean; href?: string;
}) {
  const valueId=useId();
  const body = <><Icon size={21} aria-hidden="true" className="setting-row-icon" /><span className="setting-row-title">{title}</span>{value && <small id={valueId} className="setting-row-value" title={value}>{value}</small>}<ChevronRight size={18} aria-hidden="true" className="setting-row-chevron" /></>;
  return href
    ? <a className="setting-row" href={href} aria-label={title} aria-describedby={value?valueId:undefined} onClick={onClick ? event => { if(event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;event.preventDefault(); onClick(); } : undefined}>{body}</a>
    : <button type="button" className="setting-row" aria-label={title} aria-describedby={value?valueId:undefined} disabled={disabled} onClick={onClick}>{body}</button>;
}

function BackupSettings({onBack}: {onBack: () => void}) {
  const [backupBusy, setBackupBusy] = useState(false);
  return (
          <section>
            <BackHeading title="バックアップ" onBack={onBack} disabled={backupBusy} />
            <p>端末内の全店舗が対象です。共有店舗は含みません。受領サイン画像も含まれます。保存ファイルの取り扱いにご注意ください。</p>
            <Button
              disabled={backupBusy}
              onClick={() => {
                setBackupBusy(true);
                void withLoading("バックアップを作成中…", backupDevice)
                  .then((data) =>
                    download(
                      new Blob([data], { type: "application/json" }),
                      "POS-全店舗-" + day(Date.now()) + ".json",
                    ),
                  )
                  .catch(fail)
                  .finally(() => setBackupBusy(false));
              }}
            >
              全データを保存
            </Button>
            <label>
              ファイルから復元
              <input
                type="file"
                accept=".json"
                disabled={backupBusy}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file) return;
                  setBackupBusy(true);
                  let stop = startLoading("バックアップを確認中…");
                  try {
                    const result = await restoreDevice(await file.text(), async (all) => {
                      stop();
                      const approved=await confirmAction(
                        all
                          ? "このPOSの全店舗とカートを置き換えます。他のタブを閉じてから復元してください。"
                          : "単一店舗のバックアップです。選択中の店舗のデータとカートを置き換えますか？",
                      );
                      if(approved)stop=startLoading("バックアップを復元中…");
                      return approved;
                    });
                    if (result === "device") window.location.reload();
                    else if (result) {
                      usePOS.setState({ cart: [], id: "", discount: "", discountMode:"yen", notes:undefined });
                      notify("復元しました");
                    }
                  } catch (error) {
                    if(isStorageQuotaError(error)) fail(error);
                    else if(error instanceof Error&&error.message==="会計中・保留中のカートを完了するか削除してください")notify(error.message);
                    else notify("復元できません。形式・バージョン・空き容量を確認してください");
                  } finally {
                    stop();
                    setBackupBusy(false);
                  }
                }}
              />
            </label>
          </section>
  );
}
function ContactSettings({onBack}: {onBack: () => void}) {
  return (
        <section>
          <BackHeading title="お問い合わせ・運営" onBack={onBack} />
          <div className="settings-rows contact-settings-rows">
            {[
              {title:"利用規約", href:"https://neglegere.com/terms#pos", Icon:FileText},
              {title:"プライバシーポリシー", href:"https://neglegere.com/privacy#pos", Icon:ShieldCheck},
              {title:"お問い合わせ", href:"https://neglegere.com/contact", Icon:MessageCircle},
              {title:"運営情報", href:"https://festive-yonath-a04e1e.netlify.app/", Icon:Info},
            ].map(({title,href,Icon})=><a key={title} className="setting-row" href={href} target="_blank" rel="noopener noreferrer">
              <span className="contact-setting-icon"><Icon size={22} aria-hidden="true"/></span>
              <span className="setting-row-title">{title}</span>
              <ChevronRight className="setting-row-chevron" size={19} aria-hidden="true"/>
            </a>)}
          </div>
        </section>
  );
}

export function Preferences({ preview = false, onHelp, onManual,initialAccount=false,onAccountOpened,initialShopManagement,onShopManagementOpened,nativeRestore }: { nativeRestore?:NativeRestore;preview?: boolean; onHelp?: () => void; onManual?:()=>void;initialAccount?:boolean;onAccountOpened?:()=>void;initialShopManagement?:ShopManagementMode;onShopManagementOpened?:()=>void }) {
  const admin = useShared((s) => !remoteId || s.active?.role === "owner");
  const account = useShared(s => s.account);
  const activeRole = useShared(s => s.active?.role);
  const canManage = account?.owner === true && activeRole === "owner";
  const staffStore=ownStaffStore(account,remoteId);
  const ownName=staffStore&&staffStore.role===activeRole
    ?effectiveStaffDisplayName(staffStore)??"未確認":undefined;
  const canJoin = account?.owner !== true;
  const profileReady = useShared(s => !remoteId || Boolean(s.account?.storeProfiles && !s.offline && !s.error));
  const hasSharedUsage = canSeeSharedStorageUsage(account);
  const savedState=useShared(s=>s.pendingCount?"クラウド保存待ち":s.offline||s.syncError||s.refreshing||s.syncingInitial?"クラウド保存状況を確認中":"クラウド保存");
  const theme = useThemeLabel();
  const {canRename,canAdd}=useShopManagementAvailability();
  const [panel, setPanel] = useState<SettingPanel|undefined>(preview?undefined:initialShopManagement==="rename"?"shop-management":initialShopManagement==="add"?"shop-add":initialAccount?"account":undefined);
  useEffect(()=>{if(initialAccount&&!preview)onAccountOpened?.();},[initialAccount,preview,onAccountOpened]);
  useEffect(()=>{if(initialShopManagement&&!preview)onShopManagementOpened?.();},[initialShopManagement,preview,onShopManagementOpened]);
  const [firstGuide,setFirstGuide]=useState(false);
  useNativeResumeView(4,!panel&&!preview&&!firstGuide,nativeRestore);
  const [prepared,setPrepared]=useState<{store?:PreparedStoreInfo;payment?:PaymentQr[];sound?:ScanSound;usage?:PreparedUsage}>({});
  const alive=useRef(true);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  const detailAllowed=panel==="shop-management"?canRename:panel==="shop-add"?canAdd:panel==="store"?admin&&profileReady:panel==="staff"?canManage:panel==="join"?canJoin:panel==="payment"?admin:panel==="usage"?hasSharedUsage:panel==="backup"?!remoteId:true;
  const settingRetained=useRetainedBackScreen(!preview&&Boolean(panel)&&detailAllowed,()=>!preview);
  function open(next: SettingPanel) {
    if (preview) return;
    if(next==="shop-add"&&usePOS.getState().cart.length){notify("会計を完了するか、カートを空にしてください");return;}
    const database=db, store=remoteId,token=localStorage.getItem("pos.session"), role=activeRole;
    const current=()=>alive.current&&db===database&&remoteId===store&&localStorage.getItem("pos.session")===token&&useShared.getState().active?.role===role;
    void prepareNavigation("settings:"+next,async()=>{
      if(next==="store")return {store:await prepareStoreInfo()};
      if(next==="payment")return {payment:await database.paymentQrs.toArray()};
      if(next==="sound")return {sound:await readSound()};
      if(next==="usage")return {usage:await prepareUsage(useShared.getState().account)};
      return {};
    },value=>{
      if(value.store&&!storeInfoScopeCurrent(value.store.scope))return;
      if(!panel)settingRetained.capture();setPrepared(value);setPanel(next);scrollToPageTop();
    },current).catch(fail);
  }
  function onBack() {
    cancelNavigationPreparation();
    setPanel(undefined);
    scrollToPageTop();
  }
  // A swipe preview always renders the parent list; it never mounts a second
  // authenticated detail panel or triggers its request while dragging.
  let detail:React.ReactNode;
  if (!preview && panel) {
    switch (panel) {
      case "shop-management": if(canRename){detail=<ShopManagement mode="rename" onBack={onBack} onAdd={()=>open("shop-add")}/>;} break;
      case "shop-add": if(canAdd){detail=<ShopManagement mode="add" onBack={onBack}/>;} break;
      case "store": if (admin && profileReady) {detail=<StoreInfoScreen onBack={onBack} prepared={prepared.store}/>;} break;
      case "staff": if (canManage) {detail=<Sharing panel="staff" onBack={onBack}/>;} break;
      case "join": if (canJoin) {detail=<Sharing panel="join" onBack={onBack}/>;} break;
      case "account": {detail=<Sharing panel="account" onBack={onBack}/>;} break;
      case "payment": if (admin) {detail=<PaymentQrSettings onBack={onBack} prepared={prepared.payment}/>;} break;
      case "theme": {detail=<ThemeSettings onBack={onBack}/>;} break;
      case "sound": {detail=<SoundSettings onBack={onBack} prepared={prepared.sound}/>;} break;
      case "usage": if (hasSharedUsage) {detail=<SharedStorageUsage onBack={onBack} prepared={prepared.usage}/>;} break;
      case "backup": if (!remoteId) {detail=<BackupSettings onBack={onBack}/>;} break;
      case "contact": {detail=<ContactSettings onBack={onBack}/>;} break;
    }
  }
  return (<>
    <div {...settingRetained.props}><div className="settings-groups">
      {!preview&&<section className="settings-storage-source">
        <div className="between"><b>データの保存先</b><span className="shop-storage-tag" data-cloud={Boolean(remoteId)}>{remoteId?savedState:"この端末に保存"}</span></div>
        {!remoteId&&!sharedDestination(currentShopId)&&(!account||account.owner)&&<CloudStoreGuide action={()=>open("account")}/>}
        {remoteId&&<small>クラウドに保存済みのデータは、別の端末からも引き継げます。通信断や保存待ちの場合は完了を確認してください。</small>}
      </section>}
      <div className="settings-group" role="group" aria-label="店舗・アカウント">
        <h2 className="settings-group-title">店舗・アカウント</h2>
        <div className="settings-rows">
          {canRename && <SettingRow title="店舗名変更・店舗削除" Icon={Store} disabled={preview} onClick={()=>open("shop-management")}/>}
          {canAdd && <SettingRow title="店舗を追加" Icon={Plus} disabled={preview} onClick={()=>open("shop-add")}/>}
          {admin && <SettingRow title="店舗情報" Icon={Store} value={!profileReady ? "要再接続" : undefined} disabled={preview || !profileReady} onClick={()=>open("store")}/>}
          {canManage && <SettingRow title="スタッフ・招待" Icon={Users} disabled={preview} onClick={()=>open("staff")}/>}
          {canJoin && <SettingRow title="店舗に参加する" Icon={UserRoundPlus} disabled={preview} onClick={()=>open("join")}/>}
          <SettingRow title="アカウント管理" Icon={UserRound} value={preview?undefined:ownName} disabled={preview} onClick={()=>open("account")}/>
        </div>
      </div>
      {admin && <div className="settings-group" role="group" aria-label="レジ・決済">
        <h2 className="settings-group-title">レジ・決済</h2>
        <div className="settings-rows"><SettingRow title="決済方法" Icon={Wallet} disabled={preview} onClick={()=>open("payment")}/></div>
      </div>}
      <div className="settings-group" role="group" aria-label="端末・画面">
        <h2 className="settings-group-title">端末・画面</h2>
        <div className="settings-rows">
          <SettingRow title="画面テーマ" Icon={Palette} value={theme} disabled={preview} onClick={()=>open("theme")}/>
          <SettingRow title="スキャン音" Icon={Volume2} disabled={preview} onClick={()=>open("sound")}/>
        </div>
      </div>
      {(!remoteId || hasSharedUsage) && <div className="settings-group" role="group" aria-label="データ管理">
        <h2 className="settings-group-title">データ管理</h2>
        <div className="settings-rows">
          {hasSharedUsage && <SettingRow title="ご利用状況" Icon={Gauge} disabled={preview} onClick={()=>open("usage")}/>}
          {!remoteId && <SettingRow title="バックアップ" Icon={DatabaseBackup} disabled={preview} onClick={()=>open("backup")}/>}
        </div>
      </div>}
      <div className="settings-group" role="group" aria-label="サポート・情報">
        <h2 className="settings-group-title">サポート・情報</h2>
        <div className="settings-rows">
          {!native&&typeof window!=="undefined"&&!matchMedia("(display-mode: standalone)").matches&&!document.documentElement.hasAttribute("data-ios-standalone")&&/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)&&<SettingRow title="ホーム画面への追加方法" Icon={Info} disabled={preview} onClick={()=>window.dispatchEvent(new Event("pos:show-install-guide"))}/>}
          <SettingRow title="はじめてガイド" Icon={BookOpen} disabled={preview} onClick={()=>{cancelPendingNavigation();setFirstGuide(true);}}/>
          <SettingRow title="操作マニュアル" Icon={BookOpen} href="/manual" onClick={onManual}/>
          <SettingRow title="AIチャット" Icon={MessageCircle} href="/help" onClick={onHelp}/>
          <SettingRow title="お問い合わせ・運営" Icon={Info} disabled={preview} onClick={()=>open("contact")}/>
        </div>
      </div>

      {!preview&&firstGuide&&<FirstGuideDialog onDismiss={()=>setFirstGuide(false)}/>}
        <footer className="col-span-full py-3 text-center">
          <p>neglegere POS</p>
          <small>バージョン {release.version} <span className="settings-beta-badge">ベータ版</span></small>
          <p className="settings-beta-note">開発中のため、予期しない不具合が発生する場合があります。</p>
          <UpdateSettings />
        </footer>
    </div></div>
    {detail&&<div data-back-retained-front>{detail}</div>}
  </>);
}
