"use client";
import {usePosMotionPresentation} from "../components/pos-motion-presentation";
import { publicErrorMessage } from "../lib/public-error";

import dynamic from "next/dynamic";
import { DeviceStorageWarning, DeviceStorageDialog, useStorageMonitoring } from "../components/device-storage";
import { guardUnsaved } from "../lib/unsaved-drafts";
import { confirmAction } from "../components/confirmation-dialog";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import {flushSync} from "react-dom";
import {AutomaticFirstGuide} from "../components/first-guide-auto";
import { InstallGuide } from "../components/install-guide";
import {SkeletonRows} from "../components/skeleton";
import { DelayedLoadingOverlay, LoadingOverlay } from "../components/loading-overlay";
import { NavigationOverlay } from "../components/navigation-overlay";
import { OperationRecovery } from "../components/operation-recovery";
import {closeOperationRecovery} from "../lib/operation-recovery";
import { useNavigationPreparation,cancelNavigationPreparation,prepareNavigation } from "../lib/navigation-preparation";
import { useLoading, useVisibleLoading } from "../lib/loading";
import { useShared, remoteId, refresh, selectShared,sharedStorageReadFailed,sharedStorageReadInterrupted } from "../lib/shared";
import {retryIdbRead} from "../lib/shared-recovery";
import { useSharing, ExternalInvite, Sharing } from "../components/sharing";
import { ShopSwitcher, ShopManagement, type ShopManagementMode } from "../components/shops";
import { usePullToRefresh } from "../components/use-pull-to-refresh";
import { useTabNavigation } from "../components/use-tab-navigation";
import { TabGlassMarker } from "../components/tab-glass-marker";
import {useNativeLaunch,useNativeCheckpoint} from "../components/use-native-resume";
import { Logo } from "../components/logo";
import { UpdateNotice } from "../components/app-update";
import { useLiveQuery } from "dexie-react-hooks";
import {
  Package,
  Barcode,
  ScanLine,
  ChartNoAxesColumn,
  Settings,
  CircleCheck,
  LoaderCircle,
} from "lucide-react";
import { db } from "../lib/db";
import {authorizedCatalogScope,prepareProductCatalog,useProductCatalog} from "../components/use-product-catalog";
import {ProductReadingContext,useProductReadingPreparation,readingSearchStatus} from "../components/product-reading-context";
import type { Product } from "../lib/db";
import { Products } from "../components/products";
import { Print } from "../components/print";
import { Register } from "../components/register";
import { useQuickPreparation } from "../components/use-quick-preparation";
import { useReportWarm } from "../components/use-report-warm";
import { Scanner } from "../components/scanner";
import { Reports, Preferences,prepareReports,type PreparedReports } from "../components/reports";
import { usePOS, fail, notify } from "../lib/store";
import { initializeCartDrafts, invalidateCartDrafts, useCartDrafts } from "../lib/cart-drafts";
import { offlineCheckoutExpiredMessage } from "../lib/shared-offline";
import { expiryGuidance } from "../components/offline-checkout-notice";
import { canRegisterScannedProduct, currentRegistrationHandoff, type ProductRegistrationHandoff } from "../lib/product-registration";
const HelpOverlay = dynamic(() => import("../components/help-overlay"), { ssr: false });
const ManualOverlay = dynamic(() => import("../components/manual-overlay"), { ssr: false });
const tabs = ["商品", "バーコード", "レジ", "売上", "設定"];
const icons = [Package, Barcode, ScanLine, ChartNoAxesColumn, Settings];
const cashierDisabledTabs = [0, 1, 3];
const offlineDisabledTabs = [0, 1, 3, 4];
const allTabsEnabled: number[] = [];
const tabScope=()=>db.name+":"+(localStorage.getItem("pos.session")??"")+":"+(useShared.getState().active?.role??"local");
const subscribeToShop = () => () => {};
export default function App() {
  usePosMotionPresentation();
  useStorageMonitoring();
  const [helpOpen, setHelpOpen] = useState(false);
  const [settingsMenuVisit, setSettingsMenuVisit] = useState(0);
  const [settingsAccountEntry,setSettingsAccountEntry]=useState(false);
  const [settingsShopEntry,setSettingsShopEntry]=useState<ShopManagementMode>();
  const [helpMounted, setHelpMounted] = useState(false);
  const helpClosing = useRef(false);
  const [manualOpen,setManualOpen]=useState(false);
  const [manualMounted,setManualMounted]=useState(false);
  const manualClosing=useRef(false);
  useEffect(() => {
    // Same-URL history entries keep the mounted POS screen and its draft state.
    function sync() {
      helpClosing.current = false;
      const opened = history.state?.posAiHelp === true;
      if (opened) setHelpMounted(true);
      setHelpOpen(opened);
      manualClosing.current=false;
      const manual=history.state?.posManual===true;
      if(manual)setManualMounted(true);
      setManualOpen(manual);
    }
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  function openHelp() {
    if (helpClosing.current || history.state?.posAiHelp || history.state?.posManual) return;
    const scope=tabScope();
    void prepareNavigation("ai-chat",()=>import("../components/help-overlay"),()=>{
      history.pushState({ ...history.state, posAiHelp: true }, "", location.href);
      setHelpMounted(true);setHelpOpen(true);
    },()=>tabScope()===scope&&!history.state?.posAiHelp&&!history.state?.posManual,false).catch(fail);
  }
  function closeHelp() {
    setHelpOpen(false);
    if (!helpClosing.current && history.state?.posAiHelp) {
      helpClosing.current = true;
      history.back();
    }
  }
  function openManual(article?:string){
    if(manualClosing.current||history.state?.posManual||history.state?.posAiHelp)return;
    const scope=tabScope();
    // Same URL: opening documentation never tears down a mounted cart/form.
    void prepareNavigation("manual",()=>import("../components/manual-overlay"),()=>{
      history.pushState({...history.state,posManual:true,guideDepth:0,guideY:0,guideView:{q:"",...(article?{article}:{})}},"",location.href);
      setManualMounted(true);setManualOpen(true);
    },()=>tabScope()===scope&&!history.state?.posAiHelp&&!history.state?.posManual,false).catch(fail);
  }
  function closeManual(){
    if(manualClosing.current||!history.state?.posManual)return;
    manualClosing.current=true;
    history.back();
  }
  const [scanEdit, setScanEdit] = useState<Product>();
  const [createProductEntry,setCreateProductEntry]=useState(false);
  const consumeProductEntry=useCallback(()=>setCreateProductEntry(false),[setCreateProductEntry]);
  const [scanNew, setScanNew] = useState<ProductRegistrationHandoff>();
  const { active, error, archived, offline, syncError, syncingInitial, syncProgress,refreshing,account,offlineExpiryStatus } = useShared();
  const disabledTabs = offline && active ? offlineDisabledTabs :
    active?.role === "cashier" ? cashierDisabledTabs : allTabsEnabled;
  const [preparedReports,setPreparedReports]=useState<{data:PreparedReports;scope:string}>();
  const tabReadiness=useRef<{catalogScope?:string;quickScope?:string}>({});
  function prepareTab(next:number,commit:()=>void){
    if(next<=1){
      // Product and barcode tabs share the same mounted authorized catalog.
      if(tabReadiness.current.catalogScope&&tabReadiness.current.catalogScope===authorizedCatalogScope()){setPreparedReports(undefined);commit();return;}
      const scope=authorizedCatalogScope();
      const current=()=>!!scope&&authorizedCatalogScope()===scope&&!useShared.getState().offline&&useShared.getState().active?.role!=="cashier";
      void prepareNavigation("tab:catalog",prepareProductCatalog,()=>{setPreparedReports(undefined);commit();},current,false).catch(fail);
      return;
    }
    if(next!==3){setPreparedReports(undefined);commit();return;}
    const scope=tabScope();
    void prepareNavigation("tab:reports",()=>prepareReports(),data=>{setPreparedReports({data,scope});commit();},()=>tabScope()===scope&&!useShared.getState().offline,false).catch(fail);
  }
  const nativeLaunch=useNativeLaunch();
  const { tab, restored, visit, gestures, menu } = useTabNavigation(2,tabs.length,disabledTabs,prepareTab,tabScope,nativeLaunch.initialTab);
  const nativeRestore=nativeLaunch.restore?.snapshot.tab===tab?nativeLaunch.restore:undefined;
  function openCloudSettings(){
    if(tab===4)guardUnsaved(()=>{flushSync(()=>{setSettingsShopEntry(undefined);setSettingsAccountEntry(true);setSettingsMenuVisit(n=>n+1);});visit(4);});
    else visit(4,()=>{setSettingsShopEntry(undefined);setSettingsAccountEntry(true);setSettingsMenuVisit(n=>n+1);});
  }
  const consumeAccountEntry=useCallback(()=>setSettingsAccountEntry(false),[setSettingsAccountEntry]);
  const consumeShopEntry=useCallback(()=>setSettingsShopEntry(undefined),[]);
  function openShopManagement(mode:ShopManagementMode){
    if(mode==="add"&&usePOS.getState().cart.length){notify("会計を完了するか、カートを空にしてください");return;}
    const entry=()=>{setSettingsAccountEntry(false);setSettingsShopEntry(mode);setSettingsMenuVisit(n=>n+1);};
    // In particular, a product draft must be discarded before we leave
    // that tab. Never render a store form beside the active product form.
    if(tab===4)guardUnsaved(()=>{flushSync(entry);visit(4);});
    else visit(4,entry);
  }

  const external = useSharing(restored ? tab : undefined);
  const sharedId = useSyncExternalStore(
    subscribeToShop,
    () => remoteId,
    () => undefined,
  );
  const cartEpoch = useCartDrafts(state => state.epoch);
  const loadedCartEpoch = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (sharedId === undefined) return; // Wait for the client shop selection after hydration.
    if (external || (!sharedId && archived) || (sharedId && active?.id !== sharedId)) {
      if (useCartDrafts.getState().ready) invalidateCartDrafts();
      return;
    }
    if (loadedCartEpoch.current === cartEpoch) return;
    loadedCartEpoch.current = cartEpoch;
    void initializeCartDrafts().catch(fail);
  }, [external, sharedId, active?.id, active?.role, archived, cartEpoch]);
  const shopLoading = Boolean(sharedId && !active && !error);
  const canRefresh = Boolean(sharedId && !external && !shopLoading);
  usePullToRefresh(gestures.ref, canRefresh, tab);
  const canReadCatalog=sharedId!==undefined&&(!sharedId||active?.id===sharedId);
  const catalogAllowed=canReadCatalog&&!external&&!(!sharedId&&archived);
  const catalogScreen=[0,1].includes(tab);
  const {products:loadedProducts,denied:catalogDenied}=useProductCatalog(catalogAllowed&&catalogScreen);
  const products = loadedProducts ?? [];
  const readings=useProductReadingPreparation(loadedProducts,catalogAllowed&&catalogScreen);
  const restoringProduct=tab===0&&nativeRestore?.snapshot.product&&readingSearchStatus(readings,nativeRestore.snapshot.product.query)==="pending";
  useNativeCheckpoint(tab,sharedId!==undefined&&catalogAllowed&&!shopLoading,nativeLaunch);
  const preparedQuick = useQuickPreparation(sharedId !== undefined && !external && !(!sharedId && archived) && (!sharedId || active?.id === sharedId),tab);
  useLayoutEffect(()=>{tabReadiness.current={catalogScope:loadedProducts!==undefined?authorizedCatalogScope():undefined,quickScope:preparedQuick!==undefined?tabScope():undefined};},[loadedProducts,preparedQuick,active?.id,active?.role,sharedId]);
  useReportWarm(sharedId !== undefined && !external && !(!sharedId && archived) && (!sharedId || active?.id === sharedId),tab);
  const cachedPendingCount=useShared(s=>s.pendingCount);
  const pendingCount = useLiveQuery(async()=>{
    if(!canReadCatalog||!sharedId)return undefined;
    let interrupted=false;
    try{
      const count=await retryIdbRead(()=>db.pendingSales.count(),()=>{interrupted=true;sharedStorageReadInterrupted();});
      if(interrupted){void refresh().catch(()=>undefined);return undefined;}
      return count;
    }catch(error){sharedStorageReadFailed(error);return undefined;}
  },[canReadCatalog,sharedId,active?.role]) ?? cachedPendingCount;
  const message = usePOS((s) => s.message);
  const operation = useLoading((s) => s.operations.at(-1));
  const checkoutInProgress=useLoading(s=>s.operations.some(op=>op.label==="会計を確定中…"));
  const visibleOperation=useVisibleLoading();
  const navigationPending=useNavigationPreparation(s=>s.visible);
  useEffect(()=>{cancelNavigationPreparation();if(!active?.id&&sharedId)closeOperationRecovery();},[sharedId,active?.id,active?.role]);
  // Never leave a mounted conversation displaying a prior shared scope
  // when another tab changes the store, account, or its authorization.
  useEffect(()=>{
    if(!sharedId||active?.id===sharedId||!helpOpen)return;
    if(!helpClosing.current&&history.state?.posAiHelp){helpClosing.current=true;history.back();}
  },[sharedId,active?.id,helpOpen]);
  // The document's initial selection, verified store and first authorized
  // catalog are one startup. Do not expose a placeholder tab or remove the
  // store loader while the catalog observation is still preparing. Once the
  // initial destination is ready, normal navigation and refresh take over.
  const [startupFinished,setStartupFinished]=useState(false);
  const catalogWaiting=catalogScreen&&catalogAllowed&&!catalogDenied&&(loadedProducts===undefined||Boolean(restoringProduct));
  const startupPending=!startupFinished&&(!restored||sharedId===undefined||nativeLaunch.waiting||shopLoading||catalogWaiting);
  useLayoutEffect(()=>{
    if(startupFinished||startupPending)return;
    // Latch only after the ready frame commits, before the next paint. A
    // superseding render/cleanup must not publish a stale readiness decision.
    let cancelled=false;
    queueMicrotask(()=>{if(!cancelled)setStartupFinished(true);});
    return()=>{cancelled=true;};
  },[startupFinished,startupPending]);
  const blocked = startupPending || shopLoading || Boolean(operation);
  const initialSync = shopLoading && syncingInitial;
  const startupCatalogLoading=startupPending&&!shopLoading&&catalogWaiting;
  if (external)
    return (
      <>
        <main inert={Boolean(operation)}><ExternalInvite code={external} /></main>
        {visibleOperation&&<LoadingOverlay label={visibleOperation.label} progress={visibleOperation.progress} progressUnit="ページ" cancel={visibleOperation.cancel}/>}
      </>
    );
  function screen(index: number) {
    if (!sharedId && archived&&index===4&&settingsShopEntry==="add")
      return <><ShopSwitcher onHelp={openHelp} onCloud={openCloudSettings} onManagement={openShopManagement}/>
        <ShopManagement mode="add" onBack={consumeShopEntry}/></>;
    if (!sharedId && archived)
      return (
        <>
          <ShopSwitcher onHelp={openHelp} onCloud={openCloudSettings} onManagement={openShopManagement}/>
          <DeviceStorageWarning/>
          <section>
            <h2>店舗を選択してください</h2>
            <p>店舗を選ぶか、設定からログインしてください。</p>
            {usePOS.getState().cart.length > 0 && (
              <button
                onClick={async () => {
                  if (await confirmAction("端末内の未完了会計を保存したまま共有店舗へ移動しますか？")) {
                    usePOS.setState({ cart: [], id: "", discount: "", discountMode:"yen", notes:undefined });
                    selectShared(archived);
                  }
                }}
              >
                共有店舗へ移動
              </button>
            )}
          </section>
          <Sharing />
        </>
      );
    if (shopLoading) return syncingInitial ? (
      <section className="stack">
        <Scanner disabled />
      </section>
    ) : null;
    if (sharedId && !active)
      return (
        <>
        <DeviceStorageWarning/>
        <section>
          <p role="alert">{publicErrorMessage(error,"店舗データを読み込めませんでした。もう一度読み込んでください。")}</p>
          {error===offlineCheckoutExpiredMessage && <>
            <p>{expiryGuidance}</p>
            {offlineExpiryStatus==="uncommitted" ? <p>カートの会計は未確定です。再接続後に元のカートと金額を確認してください。</p> : offlineExpiryStatus==="uncertain" ? <p>会計結果は未確認です。再接続後に同じ会計の結果を確認してください。</p> : null}
            {pendingCount>0 && <p>クラウド保存結果は未確認です。新しく会計せず、再接続後に同じ会計の保存結果を確認してください。</p>}
            <p>端末に保存したカートや会計は削除しません。</p>
          </>}
          {pendingCount > 0 && <p>クラウド保存待ちの会計 {pendingCount} 件。会計データは端末に保存されています。元のアカウントで再接続してください。</p>}
          <button
            className="primary"
            onClick={() =>
              void refresh().catch(() => {
                // refresh reports the failure on this screen.
              })
            }
          >
            もう一度読み込む
          </button>
          <button
            onClick={async () => {
              if (
                !usePOS.getState().cart.length ||
                await confirmAction("端末内の未完了会計を保存したまま戻りますか？")
              ) {
                usePOS.setState({ cart: [], id: "", discount: "", discountMode:"yen", notes:undefined });
                void selectShared(undefined, true);
              }
            }}
          >
            店舗を選び直す
          </button>
        </section>
        </>
      );
    // The inert startup surface covers the existing catalog preparation.
    // Keep its normal layout mounted for native cold scroll restoration.
    return (
      <>
        <ShopSwitcher onHelp={openHelp} onCloud={openCloudSettings} onManagement={openShopManagement}/>
        <DeviceStorageWarning/>
        {sharedId && !checkoutInProgress && (offline || pendingCount > 0) && (
          <section role="status" className="stack shared-sync-notice">
            <strong>{offline ? "オフライン（会計のみ）" : "共有店舗の同期中"}</strong>
            <p>クラウド保存待ちの会計 {pendingCount} 件</p>
            {syncError ? <p role="alert">{publicErrorMessage(syncError,"会計を同期できませんでした").replace(/。$/,"")}。会計データは端末に保存されています。</p> :
              <small>会計は端末に保存されています。通信が戻ると自動でクラウドに保存されます。</small>}
            <button type="button" onClick={() => void refresh().catch(() => undefined)}>クラウド保存を確認</button>
          </section>
        )}
        {index<=1 && (loadedProducts===undefined||Boolean(restoringProduct)) ? catalogDenied ? (
          <section className="stack" role="alert" aria-label="店舗の確認が必要">
            <p>店舗または権限を確認し、開き直してください。</p>
            <button type="button" className="primary" onClick={()=>window.location.reload()}>開き直す</button>
          </section>
        ) : <section className="catalog-preparing"><SkeletonRows label="商品一覧を準備中" thumbnails rows={4}/></section> : index === 0 ? (
          <Products products={products} nativeRestore={nativeRestore} initialEdit={scanEdit} onEditOpened={setScanEdit} initialNew={createProductEntry} onNewOpened={consumeProductEntry}
            initialRegistration={scanNew} onRegistrationOpened={setScanNew}/>
        ) : index === 1 ? (
          <Print products={products} nativeRestore={nativeRestore} onProducts={()=>visit(0,()=>setCreateProductEntry(true))} onManual={()=>openManual("labels")}/>
        ) : index === 2 ? (
          <Register
            preview={false}
            catalogAllowed={catalogAllowed}
            onProducts={active?.role!=="cashier"&&!offline?()=>visit(0,()=>setCreateProductEntry(true)):undefined}
            preparedQuick={preparedQuick}
            onCreateProduct={canRegisterScannedProduct() ? (handoff) => {
              if (!currentRegistrationHandoff(handoff)) return;
              visit(0,()=>{if(!currentRegistrationHandoff(handoff))return false;setScanEdit(undefined);setScanNew(handoff);});
            } : undefined}
            editOutOfStock={!offline && active?.role !== "cashier" ? (product) => {
              visit(0,()=>setScanEdit(product));
            } : undefined}
          />
        ) : index === 3 ? (
          <Reports nativeRestore={nativeRestore} onRegister={()=>visit(2)} prepared={preparedReports&&preparedReports.scope===tabScope()?preparedReports.data:undefined}/>
        ) : (
          <Preferences nativeRestore={nativeRestore} initialAccount={settingsAccountEntry} onAccountOpened={consumeAccountEntry} initialShopManagement={settingsShopEntry} onShopManagementOpened={consumeShopEntry} key={db.name + ":" + (active?.role ?? "local") + ":" + settingsMenuVisit} onHelp={openHelp} onManual={()=>openManual()} />
        )}
      </>
    );
  }
  return (
    <ProductReadingContext.Provider value={readings}>
      <header inert={blocked}>
        <div>
          <a
            className="brand"
            href="https://neglegere.com"
            aria-label="neglegere ホーム"
            target="_blank"
            rel="noopener noreferrer"
          >
            <Logo alt="" width={84} height={57} />
          </a>
        </div>
      </header>
      {!startupPending&&!shopLoading && <InstallGuide inert={Boolean(operation)} /> }
      <main
        {...gestures}
        key={tab}
        aria-label={tabs[tab]}
        inert={Boolean(operation)||navigationPending||(startupPending&&!shopLoading&&sharedId!==undefined)}
        data-shop-initial={sharedId === undefined ? "" : undefined}
      >
        {canRefresh && (
          <div className="pull-refresh">
            <LoaderCircle aria-hidden="true" className="size-6" />
          </div>
        )}
        {screen(tab)}
      </main>
      {!blocked&&<NavigationOverlay/>}
      {!blocked&&!navigationPending&&[0,1].includes(tab)&&catalogAllowed&&!catalogDenied&&loadedProducts===undefined&&(
        <DelayedLoadingOverlay navigation label="商品を読み込んでいます…" cancel={()=>visit(2)}/>
      )}
      {(startupPending || shopLoading || visibleOperation && visibleOperation.presentation!=="dialog") && (
        <LoadingOverlay
          startup={startupPending}
          startupInitial={sharedId===undefined}
          visible={sharedId!==undefined||!startupPending}
          label={initialSync ? "店舗のデータを更新中" : startupCatalogLoading ? "商品を読み込んでいます…" : startupPending||shopLoading ? "店舗を確認中…" : visibleOperation?.label ?? "店舗を確認中…"}
          progress={startupPending||shopLoading ? undefined : visibleOperation?.progress}
          initialSyncProgress={initialSync ? syncProgress : undefined}
          progressUnit="ページ"
          cancel={startupPending||shopLoading ? startupCatalogLoading&&!nativeLaunch.waiting&&!operation ? ()=>visit(2) : undefined : visibleOperation?.cancel}
        />
      )}
      <UpdateNotice settings={tab === 4 || blocked} />
      {message && (
        <div role="status" className="notification-toast">
          {message.startsWith("会計完了") && <CircleCheck aria-hidden="true" />}
          {message}
        </div>
      )}
      <nav aria-label="メインメニュー" inert={blocked}>
        <div {...menu}>
          <TabGlassMarker tab={tab} tabs={tabs} icons={icons} disabled={disabledTabs} enabled={restored&&!blocked}/>
          {tabs.map((t, i) => {
            const I = icons[i];
            return (
              <button
                key={t}
                aria-current={i === tab}
                disabled={disabledTabs.includes(i)}
                onClick={() => {
                  if (i === 4 && tab === 4) guardUnsaved(() => {flushSync(()=>{setSettingsAccountEntry(false);setSettingsShopEntry(undefined);setSettingsMenuVisit(n => n + 1);});visit(i);});
                  else visit(i,()=>{setSettingsAccountEntry(false);setSettingsShopEntry(undefined);},false,true);
                }}
              >
                <I />
                {t}
              </button>
            );
          })}
        </div>
      </nav>
      <AutomaticFirstGuide waitingForRegister={tab===2&&preparedQuick===undefined} authorized={sharedId!==undefined&&(!sharedId&&!archived||Boolean(sharedId&&active?.id===sharedId&&active.role==="owner"&&account?.owner&&!offline&&!error))}
        ready={!restoringProduct&&!nativeLaunch.waiting&&sharedId!==undefined&&(!catalogScreen||loadedProducts!==undefined)&&!blocked&&!navigationPending&&!external&&!helpOpen&&!manualOpen&&!syncingInitial&&!refreshing&&(!sharedId||!syncError)&&(!sharedId&&!archived||Boolean(sharedId&&active?.id===sharedId&&active.role==="owner"&&account?.owner&&!offline&&!error))}/>
      <DeviceStorageDialog/>
      <OperationRecovery/>
      {helpMounted && (!sharedId || active?.id===sharedId) && <HelpOverlay open={helpOpen} close={closeHelp} />}
      {manualMounted && <ManualOverlay open={manualOpen} close={closeManual} />}
    </ProductReadingContext.Provider>
  );
}
