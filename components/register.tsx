import {slideDetailDialog} from "../lib/detail-transition";
import {useRetainedBackScreen} from "./use-retained-back-screen";
import {ActionReason,RequiredMark} from "./required-field";
import { interactionFeedback } from "../lib/interaction-feedback";
import "./cart-discount.css";
import {useSurfaceBackSwipe} from "./use-surface-back-swipe";
import {SkeletonRows,SkeletonBlock} from "./skeleton";
import {GuideArt} from "./guide-art";
import {CashClosing,prepareCashClosing,type PreparedCashClosing} from "./cash-closing";
import {readCashStatus,captureReportScope} from "../lib/report-read";
import {returnDay} from "../lib/refunds";
import {refresh,offlineCheckoutBlocked} from "../lib/shared";
import {OfflineCheckoutNotice,useOfflineCheckoutValidity} from "./offline-checkout-notice";
import {OfflineCheckoutExpiredError,offlineCheckoutExpiredMessage} from "../lib/shared-offline";
import { maskedErrorType } from "../lib/public-error";
import { useUnsavedGuard } from "./unsaved-guard";
import {detailTransition} from "../lib/detail-transition";
import { isStorageQuotaError, noteStorageSuccess } from "../lib/device-storage";
import { confirmAction } from "./confirmation-dialog";
import { Paginated } from "./paginated";
import { ReceiptPreview, ReceiptIssuance,prepareReceipt, type ReceiptChoice, type ReceiptRequest } from "./receipt-preview";
import { receiptScopeCurrent,receiptIdentityCurrent } from "../lib/receipts";
import { safeCartTotals, lineDiscounts, discountLines, discountYen, type DiscountMode } from "../lib/checkout-discounts";
import { LineDiscountEditor } from "./line-discount-editor";
import { PaymentAmountEditor } from "./payment-amount-editor";
import { CartQuantityEditor } from "./cart-quantity-editor";
import "./register-quantity.css";
import { CheckoutNotesEditor } from "./checkout-notes";
import {prepareNavigation} from "../lib/navigation-preparation";
import { startLoading } from "../lib/loading";
import {DelayedLoadingOverlay} from "./loading-overlay";
import {authorizedCatalogScope,prepareProductCatalog,useProductCatalog} from "./use-product-catalog";
import {useProductReadingPreparation} from "./product-reading-context";
import { useProductFilter } from "./product-filter";
import { BackHeading } from "./back-heading";
import { useRegisterWakeLock } from "./use-register-wake-lock";
import { playSound, prepareAudio, readSound,type ScanSound } from "../lib/scan-sound";
import { scrollToPageTop, clearDetailScroll } from "../lib/scroll";
import { useLiveQuery } from "dexie-react-hooks";
import { PaymentQrCard } from "./payment-qr";
import { paymentMethodChoices, isBuiltinPaymentMethod, samePaymentMethod, PaymentMethodUnavailableError } from "../lib/payment-methods";
import { initialPaymentChoice } from "../lib/last-payment-method";
import { useState, useCallback, useEffect, useRef, useMemo, useId } from "react";
import { flushSync } from "react-dom";
import {
  ShoppingBasket,
  Plus,
  Minus,
  Trash2,
  ChevronRight,
  Pin,
  ShoppingCart,
  RefreshCw, CheckCircle2,
} from "lucide-react";
import { Button } from "./button";
import { Scanner } from "./scanner";
import type { ProductRegistrationHandoff } from "../lib/product-registration";
import { List } from "./products";
import { usePOS, notify, fail, productPrice, yen } from "../lib/store";
import { checkoutCartDraft, discardActiveCart, initializeCartDrafts, mutateCartDraft, mutateCartDraftForProduct, useCartDrafts, verifiedPaymentPreferenceScope, type CartValues, type CartPreferenceScope, type CartPayment } from "../lib/cart-drafts";
import { QuickProductCard, QuickPinEditor } from "./quick-products";
import { readQuickSelection, saveQuickPins, quickPinsEditable, quickSelectionMayDisplay, type QuickSelection } from "../lib/quick-products";
import { HeldCarts, HoldCartButton } from "./cart-holds";
import { AdHocItemEntry } from "./ad-hoc-item";
import { validateAdHocLine } from "../lib/ad-hoc-item";
import type { Line } from "../lib/store";
import { db, type Product,type PaymentQr } from "../lib/db";
import { checkout } from "../lib/sales";
import { remoteId, useShared } from "../lib/shared";
const EMPTY_PRODUCTS:Product[]=[];
const EMPTY_PAYMENT_QRS:PaymentQr[]=[];
type PaymentSession={scope:string;epoch:number;checkoutId:string;initialMethod:string};
type CheckoutPresentation = {
  scope:string;epoch:number;cart:Line[];checkoutId:string;
  subtotal:number;total:number;discount:string;discountMode:DiscountMode;
  retry?:CartPayment;
};
export function Register({
  catalogAllowed,
  preview,
  preparedQuick,
  editOutOfStock,
  onCreateProduct,
  onProducts,
}: {
  catalogAllowed:boolean;
  preview: boolean;
  preparedQuick: QuickSelection | null | undefined;
  editOutOfStock?: (p: Product) => void;
  onCreateProduct?: (handoff: ProductRegistrationHandoff) => void;
  onProducts?:()=>void;
}) {
  const discountGroupId=useId();
  useRegisterWakeLock(!preview);
  const [manualList,setManualList]=useState<{key:string;page:number}>();
  const [cartPage,setCartPage]=useState(0);
  const { cart, discount, discountMode,id: checkoutId } = usePOS();
  const discountsAvailable=useShared(s=>!remoteId||Boolean(s.active?.id===remoteId&&(s.account?.checkoutDiscounts||(s.offline&&s.cachedCheckoutDiscounts))));
  const checkoutNotesAvailable = useShared(s => !remoteId || Boolean(s.active && (s.account?.checkoutNotes || (s.offline && s.cachedCheckoutNotes))));
  const [receiptChoice,setReceiptChoice]=useState<ReceiptChoice>();
  const [receiptRequest,setReceiptRequest]=useState<ReceiptRequest>();
  const [receiptDone,setReceiptDone]=useState<{choice:ReceiptChoice;change:number;cash:boolean;pending:boolean}>();
  const receiptOpening=useRef(false);
  const openingDialog=useRef<HTMLDialogElement>(null);
  const openingBusy=useRef(false);
  const openingRequest=useRef<{key:string;cartId:string;scope:string;alreadySold:boolean}|undefined>(undefined);
  const [openingNotice,setOpeningNotice]=useState(false);
  const [openingPriorSales,setOpeningPriorSales]=useState(false);
  const [cashOpening,setCashOpening]=useState<PreparedCashClosing>();

  const receiptAvailable=useShared(s=>!remoteId||Boolean(s.account?.receipts&&!s.offline&&!s.error));
  const receiptVisible=receiptDone&&receiptIdentityCurrent(receiptDone.choice.scope)?receiptDone:undefined;
  useEffect(()=>{if(receiptDone&&!receiptVisible)queueMicrotask(()=>setReceiptDone(current=>current===receiptDone?undefined:current));},[receiptDone,receiptVisible]);
  const [pay, set] = useState(false),
    [paid, cash] = useState(""),
    [method, choose] = useState("現金"),
    [selectedQr,setSelectedQr] = useState<PaymentQr>(),
    [paymentSession,setPaymentSession] = useState<PaymentSession>(),
    [busy, lock] = useState(false),
    [manual, toggle] = useState(false), [editPins,setEditPins]=useState(false);
  const {products:loadedProducts,denied:catalogDenied}=useProductCatalog(catalogAllowed&&manual&&!preview);
  const products=loadedProducts??EMPTY_PRODUCTS;
  const readings=useProductReadingPreparation(loadedProducts,catalogAllowed&&manual&&!preview);
  const { filtered, controls, relatedControls, filterKey,searchPending,readingStatus,searchAttach,searchAttribute,finishSearch } = useProductFilter(products,()=>setManualList(undefined),manual&&!preview,readings);
  // The ranking is frozen for this register visit; the app prepares a fresh
  // snapshot before the next visit. Only an explicit save or completed checkout
  // refreshes the current ordering (security changes take precedence).
  const [quick,setQuick]=useState<QuickSelection|null|undefined>(preparedQuick);
  const pinProtection=useRef<(action:()=>void)=>void>(action=>action());
  const cartSection = useRef<HTMLElement>(null);
  const [completed,setCompleted]=useState<{scope:string;epoch:number;total:number;change:number;cash:boolean;pending:boolean}>();
  const completedScope=useCartDrafts(state=>state.scope),completedEpoch=useCartDrafts(state=>state.epoch);
  const paymentSessionCurrent=Boolean(paymentSession&&paymentSession.scope===completedScope&&paymentSession.epoch===completedEpoch&&paymentSession.checkoutId===checkoutId);
  // Returning to the same cart keeps input. An inherited default is not an
  // edit, and a different cart/actor must never inherit transient inputs.
  useUnsavedGuard(()=>!preview&&paymentSessionCurrent&&cart.length>0&&!busy&&(paid!==""||method!==paymentSession?.initialMethod||receiptChoice?.checkoutId===checkoutId)?JSON.stringify([paid,method,receiptChoice?.checkoutId===checkoutId?receiptChoice.fields:null]):undefined);
  const completion=completed?.scope===completedScope&&completed.epoch===completedEpoch&&!cart.length&&!checkoutId&&!manual&&!pay?completed:undefined;
  useEffect(()=>{if(completed&&!completion)queueMicrotask(()=>setCompleted(current=>current===completed?undefined:current));},[completed,completion]);
  const customerView = useRef<HTMLDialogElement>(null);
  useSurfaceBackSwipe(!preview,()=>customerView.current);
  const [preparedPayment,setPreparedPayment]=useState<{qrs:PaymentQr[];sound:ScanSound;scope:CartPreferenceScope}>();
  const livePaymentQrs=useLiveQuery(async()=>{
    if(!preparedPayment)return undefined;
    try{
      preparedPayment.scope.verify();
      const rows=await db.paymentQrs.toArray();
      preparedPayment.scope.verify();
      return {prepared:preparedPayment,rows};
    }catch{return {prepared:preparedPayment,rows:EMPTY_PAYMENT_QRS};}
  },[preparedPayment,completedScope,completedEpoch]);
  // Opening the payment screen uses the exact prepared options, atomically
  // with its default. Ignore the previous live-query result on re-entry.
  let paymentOptionsAuthorized=false;
  try{preparedPayment?.scope.verify();paymentOptionsAuthorized=!!preparedPayment;}catch{/* An old scope may not publish a previously loaded QR. */}
  const paymentQrs = !paymentOptionsAuthorized?EMPTY_PAYMENT_QRS:livePaymentQrs?.prepared===preparedPayment&&livePaymentQrs ? livePaymentQrs.rows : preparedPayment?.qrs??EMPTY_PAYMENT_QRS;
  const sound = useLiveQuery(readSound)??preparedPayment?.sound;
  const audio = useRef<AudioContext | null>(null);
  useEffect(
    () => () => {
      void audio.current?.close().catch(error=>console.warn("POS audio",{code:"A02",type:maskedErrorType(error)}));
    },
    [],
  );
  const methodChoices = useMemo(()=>paymentMethodChoices(paymentQrs),[paymentQrs]);
  const availableQr = methodChoices.find(choice=>choice.id===method)?.qr;
  const qrPayment = selectedQr&&samePaymentMethod(availableQr,selectedQr)?availableQr:undefined;
  // A removed or changed QR must be deliberately selected again. A native
  // select without a matching option otherwise visually falls back to cash.
  const methodAvailable = isBuiltinPaymentMethod(method)||Boolean(qrPayment);
  const methodNeedsSelection = !methodAvailable;
  useEffect(()=>{
    if(methodNeedsSelection&&customerView.current?.open)customerView.current.close();
  },[methodNeedsSelection]);
  function chooseMethod(value:string) {
    const choice=methodChoices.find(item=>item.id===value);
    if(!choice||busy)return;
    setSelectedQr(choice.qr);
    choose(choice.id);
  }
  const { ready: draftReady, busy: draftBusy, payment: uncertainPayment } = useCartDrafts();
  // The durable cart may clear before its promise and the post-sale catalog
  // read finish. Keep only this operation's already visible payment values,
  // not a stale store/auth snapshot or a source for additional writes.
  const [checkoutOpening,setCheckoutOpening]=useState<CheckoutPresentation>();
  const checkoutLock=useRef(false);
  const ownCheckout=busy&&checkoutOpening&&checkoutOpening.scope===completedScope&&checkoutOpening.epoch===completedEpoch&&draftReady?checkoutOpening:undefined;
  const shownUncertainPayment=ownCheckout?ownCheckout.retry:uncertainPayment;
  if(!busy&&paymentSession&&!paymentSessionCurrent){
    setPaymentSession(undefined);setPreparedPayment(undefined);
    cash("");choose("現金");setSelectedQr(undefined);setReceiptChoice(undefined);set(false);
  }
  const safeFrozen=quick&&quickSelectionMayDisplay(quick)?quick:undefined;
  const unsafeFrozen=Boolean(quick&&!safeFrozen);
  const candidate=preparedQuick&&quickSelectionMayDisplay(preparedQuick)?preparedQuick:undefined;
  const adoptPrepared=quick===undefined||unsafeFrozen||(quick===null&&Boolean(candidate));
  const visibleQuick=safeFrozen??(adoptPrepared?candidate:undefined);
  const preparing=quick===undefined&&preparedQuick===undefined;
  // Adjust the retained snapshot before painting the first prepared frame.
  if(!preview&&adoptPrepared&&preparedQuick!==undefined)
    setQuick(candidate??null);
  async function refreshQuick() {
    try { setQuick(await readQuickSelection()); } catch { setQuick(previous=>previous&&quickSelectionMayDisplay(previous)?previous:null); }
  }
  const guideConfirmed=useShared(s=>!remoteId||Boolean(s.active?.id===remoteId&&s.active.role!=="cashier"&&!s.offline&&!s.syncingInitial&&!s.error&&!s.syncError&&!s.pendingCount));
  const firstStatus=useLiveQuery(async()=>{
    const scope=visibleQuick?.scope;
    if(preview||!guideConfirmed||!draftReady||!scope||!visibleQuick?.salesReadable)return undefined;
    try{
      scope.verify();
      const result=await db.transaction("r",db.sales,db.products,db.cartDrafts,db.pendingSales,async()=>{
        scope.verify();
        const [sales,products,holds,pending]=await Promise.all([db.sales.count(),db.products.filter(p=>!p.deleted).limit(1).count(),db.cartDrafts.where("scope").equals(scope.key).filter(row=>row.status==="held"||Boolean(row.payment)).count(),db.pendingSales.count()]);
        scope.verify();return {sales,products,holds,pending,key:scope.key};
      });
      scope.verify();return result;
    }catch{return undefined;}
  },[preview,guideConfirmed,draftReady,visibleQuick?.scope.key,visibleQuick?.salesReadable])??visibleQuick?.firstStatus;
  const firstCheckout=guideConfirmed&&draftReady&&firstStatus?.key===visibleQuick?.scope.key&&firstStatus?.sales===0&&!firstStatus?.holds&&!firstStatus?.pending&&!cart.length&&!uncertainPayment;
  const offlineValidity=useOfflineCheckoutValidity();
  const cartEditDisabled = !draftReady || Boolean(uncertainPayment) || offlineValidity.blocked;
  const cartLocked = cartEditDisabled || draftBusy;
  const registerBack=useRetainedBackScreen<HTMLDivElement>(Boolean(cashOpening||pay&&!shownUncertainPayment),()=>draftReady&&!cartLocked&&!busy&&!offlineValidity.blocked&&(!pay||paymentSessionCurrent));
  const quickBack=useRetainedBackScreen<HTMLDivElement>(manual,()=>catalogAllowed&&!cartLocked);
  const pinBack=useRetainedBackScreen<HTMLDivElement>(editPins,()=>catalogAllowed&&!cartLocked);
  const add = useCallback(async (p: Product, preference?:CartPreferenceScope) => {
    try {
      const update=(current:CartValues,fresh=p)=> {
        const old = current.cart.find(x => x.p.id === fresh.id);
        if(preference&&(fresh.name!==p.name||fresh.price!==p.price||fresh.taxRate!==p.taxRate||old&&(old.p.name!==fresh.name||old.p.price!==fresh.price||old.p.taxRate!==fresh.taxRate))) throw Error("商品が変更されました。商品一覧を確認してください");
        if (fresh.stock !== null && (old?.q ?? 0) >= fresh.stock) throw Error("在庫が不足しています");
        return {
          ...current, id: current.id || crypto.randomUUID(), discount: current.discountMode==="percent"?current.discount:"",
          cart: old ? current.cart.map(line => line.p.id === fresh.id ? { ...line, q: line.q + 1 } : line)
            : [{ p:fresh, q: 1 }, ...current.cart],
        };
      };
      if(preference)await mutateCartDraftForProduct(p.id,preference,update);
      else await mutateCartDraft(update);
      notify(p.name + " を追加しました");
      return true;
    } catch (error) {
      if (sound?.enabled && sound.volume && error instanceof Error && error.message.includes("在庫")) {
        audio.current = prepareAudio(audio.current);
        playSound(audio.current, sound, true);
      }
      fail(error);
      return false;
    }
  }, [sound]);
  async function quickAdd(p:Product) {
    if(cartLocked||!visibleQuick)return;
    if(sound?.enabled&&sound.volume)audio.current=prepareAudio(audio.current);
    if(await add(p,visibleQuick.scope)&&sound){try{playSound(audio.current,sound)}catch(error){console.warn("POS audio", {code:"A01",type:maskedErrorType(error)})}}
  }
  async function savePins(pins:string[]) {
    try {
      if(!visibleQuick||cartLocked)throw Error("店舗と通信状況を確認してください");
      await saveQuickPins(visibleQuick.scope,pins);
      await detailTransition("back",()=>setEditPins(false));
      await refreshQuick();
      notify("固定商品を保存しました");
      return true;
    }catch(error){fail(error);return false;}
  }
  const adHocAvailable = useShared(s=>!remoteId || Boolean(s.account?.adHocCheckout && s.active?.id===remoteId && !s.offline && !s.error && !s.pendingCount));
  const addAdHoc = async (line: Line) => {
    try {
      if (!adHocAvailable) throw Error("未登録商品はオンラインで追加してください");
      validateAdHocLine(line);
      await mutateCartDraft(current=>({...current, id:current.id || crypto.randomUUID(), discount:current.discountMode==="percent"?current.discount:"", cart:[line,...current.cart]}));
      notify(line.p.name + " を追加しました");
      return true;
    } catch(error) {fail(error);return false;}
  };
  const adHocBlocked = cart.some(line=>line.adHoc) && !adHocAvailable;
  const units = cart.reduce((sum, line) => sum + line.q, 0);
  const calculation=safeCartTotals(cart,discount,discountMode);
  const subtotal=calculation?.gross??cart.reduce((sum,x)=>sum+x.p.price*x.q,0);
  const total=calculation?.total??0;
  const received=method==="現金"?Number(paid):total;
  const valid=Boolean(calculation)&&(!cart.some(x=>x.discount)||discountsAvailable)&&(discountMode!=="percent"||discountsAvailable);
  function advancePayment() {
    if (offlineCheckoutBlocked()) { notify(offlineCheckoutExpiredMessage); return; }
    if (cartLocked || adHocBlocked) return;
    const id=checkoutId,{scope,epoch,resumed}=useCartDrafts.getState();
    const sameCart=paymentSessionCurrent;
    void prepareNavigation("checkout-payment",async()=>{
      const authorized=await verifiedPaymentPreferenceScope();
      const [qrs,sound]=await Promise.all([db.paymentQrs.toArray(),readSound()]);
      // Held carts retain their existing cash/re-entry behavior rather than
      // using the most recent other customer's method. An uncertain payment
      // never enters this path (cartLocked above and again at commit).
      const initial=sameCart||resumed?{id:"現金",qr:undefined}:await initialPaymentChoice({database:db.name,key:authorized.key,shared:!!authorized.store,verify:authorized.verify},qrs);
      authorized.verify();
      return {qrs,sound,scope:authorized,initial};
    },value=>{
      value.scope.verify();
      setPreparedPayment(value);
      if(!sameCart){
        cash("");choose(value.initial.id);setSelectedQr(value.initial.qr);
        setReceiptChoice(undefined);
        setPaymentSession({scope,epoch,checkoutId:id,initialMethod:value.initial.id});
      }
      registerBack.capture();set(true);scrollToPageTop();
    },()=>{
      const state=useCartDrafts.getState();
      return !offlineCheckoutBlocked()&&state.ready&&!state.payment&&state.epoch===epoch&&state.scope===scope&&usePOS.getState().id===id&&usePOS.getState().cart.length>0;
    }).catch(fail);
  }
  function openingCurrent(request:NonNullable<typeof openingRequest.current>){
    return useCartDrafts.getState().scope===request.scope&&usePOS.getState().id===request.cartId&&!!usePOS.getState().cart.length&&request.key==="pos.cash-opening-guide:"+db.name+":"+returnDay(Date.now());
  }
  function dismissOpening(continuePayment:boolean) {
    const request=openingRequest.current;openingRequest.current=undefined;
    openingDialog.current?.close();setOpeningNotice(false);
    if(request&&openingCurrent(request)&&continuePayment){try{localStorage.setItem(request.key,"1");}catch{/* optional guide */}advancePayment();}
  }
  async function beginPayment() {
    if (offlineCheckoutBlocked()) { notify(offlineCheckoutExpiredMessage); return; }
    if(cartLocked||adHocBlocked||openingBusy.current||openingNotice)return;
    const state=useShared.getState();
    const request={key:"pos.cash-opening-guide:"+db.name+":"+returnDay(Date.now()),cartId:checkoutId,scope:useCartDrafts.getState().scope,alreadySold:false};
    // Cashier/staff cannot see authoritative cash-session data. Never infer an
    // unopened session from their restricted local cache.
    if(remoteId&&(state.active?.role!=="owner"||!state.account?.cashClosing||state.offline||state.pendingCount||state.error)){advancePayment();return;}
    try{if(localStorage.getItem(request.key)){advancePayment();return;}}catch{/* keep optional */}
    openingBusy.current=true;
    try{
      const scope=captureReportScope();scope.guard();
      if(remoteId){await refresh();scope.guard();if(useShared.getState().syncError||useShared.getState().pendingCount){if(openingCurrent(request))advancePayment();return;}}
      const day=returnDay(Date.now()),start=Date.parse(day+"T00:00:00+09:00");
      const [cashStatus,sales]=await Promise.all([readCashStatus(scope.database),scope.database.sales.where("createdAt").between(start,start+86400000,true,false).count()]);
      scope.guard();if(!openingCurrent(request))return;
      if(cashStatus.open||cashStatus.last?.close&&returnDay(cashStatus.last.close.at)===day){try{localStorage.setItem(request.key,"1");}catch{}advancePayment();return;}
      openingRequest.current={...request,alreadySold:sales>0};setOpeningPriorSales(sales>0);setOpeningNotice(true);openingDialog.current?.showModal();
    }catch{if(openingCurrent(request))advancePayment();}finally{openingBusy.current=false;}
  }
  function startCashOpening(){
    const request=openingRequest.current;if(!request||!openingCurrent(request)||openingBusy.current)return;
    openingBusy.current=true;
    void prepareNavigation("cash-opening-guide",prepareCashClosing,prepared=>{
      if(!openingCurrent(request))return;
      if(prepared.active){dismissOpening(true);return;}
      openingDialog.current?.close();setOpeningNotice(false);registerBack.capture();setCashOpening(prepared);scrollToPageTop();
    },()=>openingCurrent(request)).catch(fail).finally(()=>{openingBusy.current=false;});
  }
  async function finish(retry?: CartPayment) {
    if (offlineCheckoutBlocked()) { notify(offlineCheckoutExpiredMessage); return; }
    if (checkoutLock.current || busy || draftBusy || !draftReady || !valid || !cart.length || (!retry && (uncertainPayment || adHocBlocked || !methodAvailable))) return;
    checkoutLock.current=true;
    setCheckoutOpening({scope:completedScope,epoch:completedEpoch,cart,checkoutId,subtotal,total,discount,discountMode:discountMode??"yen",retry});
    lock(true);
    const stop = startLoading("会計を確定中…");
    try {
      if (sound?.enabled && sound.volume)
        audio.current = prepareAudio(audio.current);
      const payment = retry ?? { paid: received, method: qrPayment?.name ?? method, cashPayment: method === "現金" && !qrPayment };
      const chosen = receiptChoice?.checkoutId===checkoutId ? receiptChoice : undefined;
      const completedIdentity={scope:useCartDrafts.getState().scope,epoch:useCartDrafts.getState().epoch};
      await checkoutCartDraft(payment, (draft, confirmed, authorization) => checkout(
        draft.checkoutId, draft.cart, Number(draft.discount), confirmed.paid, confirmed.method, confirmed.cashPayment, authorization, {discountMode:draft.discountMode,notes:draft.notes},
      ), retry ? undefined : qrPayment);
      interactionFeedback("checkout", checkoutId);

      if (sound) {
        try {
          playSound(audio.current, { ...sound, tone: "チャリン" });
        } catch (error) {
          console.warn("POS audio", {code:"A01",type:maskedErrorType(error)});
        }
      }
      // Deferred shared sales already persisted locally remain valid.
      if(!remoteId || !useShared.getState().pendingCount)noteStorageSuccess();
      // Finish all fallible post-sale reads before leaving the payment screen.
      // There must never be a paint of an empty cart / zero amount between the
      // committed sale and its success or receipt action.
      await refreshQuick();
      const pending=Boolean(remoteId&&await db.pendingSales.get(checkoutId).catch(()=>true));
      const current=completedIdentity.scope===useCartDrafts.getState().scope&&completedIdentity.epoch===useCartDrafts.getState().epoch;
      clearDetailScroll();
      flushSync(()=>{
        cash("");choose("現金");setSelectedQr(undefined);setPaymentSession(undefined);setPreparedPayment(undefined);setCartPage(0);
        set(false);toggle(false);setEditPins(false);setReceiptChoice(undefined);
        setCompleted(!chosen&&current?{...completedIdentity,total,change:payment.paid-total,cash:payment.cashPayment,pending}:undefined);
        // A confirmed sale never triggers automatic receipt work.
        setReceiptDone(chosen&&current?{choice:chosen,change:payment.paid-total,cash:payment.cashPayment,pending}:undefined);
        setCheckoutOpening(undefined);lock(false);
      });
      scrollToPageTop();
    } catch (e) {
      if(e instanceof PaymentMethodUnavailableError){
        setSelectedQr(undefined);
        interactionFeedback("error");
        notify(e.message);
      }else if(isStorageQuotaError(e)){
        const unresolved=Boolean(useCartDrafts.getState().payment);
        if(!unresolved){void detailTransition("back",()=>set(false));}
        fail(e,unresolved?"checkout-uncertain":"checkout-failed");
      }else if(e instanceof OfflineCheckoutExpiredError){
        // A fresh attempt can expire before staging. The durable cart
        // retains its original ID; do not imply success or create a new sale.
        interactionFeedback("error");
        notify(offlineCheckoutExpiredMessage);
        void refresh().catch(()=>undefined);
      }else fail(e);
    } finally {
      checkoutLock.current=false;
      // Also reveal a genuine uncertain result atomically on failure/retry.
      flushSync(()=>{setCheckoutOpening(undefined);lock(false);});
      stop();
    }
  }
  const paymentView=ownCheckout??{cart,checkoutId,subtotal,total,discount,discountMode:discountMode??"yen"};
  const paymentReceived=method==="現金"?Number(paid):paymentView.total;

  // Never expose an empty quick section and grow it after first paint. While
  // the initial catalog/ranking is pending, the whole register waits; the
  // main menu remains usable. Once mounted, checkout state is never remounted.
  if(preparing||(preview&&quick===undefined)) return <section className="register-preparation" role="status" aria-label="レジ準備中">
    <SkeletonBlock className="pos-skeleton-panel"/><div className="stack"><SkeletonRows label="レジを準備中" rows={2}/></div>
    {!draftReady&&!preview&&<Button variant="outline" disabled={draftBusy} onClick={()=>void initializeCartDrafts().catch(fail)}>読み込み直す</Button>}
  </section>;
  return (
    <>
      <dialog ref={openingDialog} aria-label="本日の営業開始" className="cash-opening-guide" onCancel={e=>{e.preventDefault();dismissOpening(false);}}>
        <h2>本日の営業開始がまだです</h2><p>レジ締めを利用する場合は、お釣り用の現金を先に登録しましょう。</p>{openingPriorSales&&<p>営業開始前に行った会計は、今回のレジ締めの集計対象にはなりません。</p>}<Button onClick={startCashOpening}>営業を開始する</Button><Button variant="outline" onClick={()=>dismissOpening(true)}>今回は使わない</Button><small>任意の機能です。使わなくても会計できます。</small>
      </dialog>
      {receiptRequest&&<ReceiptIssuance key={receiptRequest.saleId} request={receiptRequest} onClose={()=>setReceiptRequest(undefined)}/>}
      {receiptVisible&&!busy&&<section role="status" className="checkout-receipt-done stack">
        <CheckCircle2 size={44} aria-hidden="true"/><h2>{receiptVisible.pending?"会計を端末に保存しました":"会計完了"}</h2>
        {receiptVisible.cash&&<p>お釣り <strong>{yen(receiptVisible.change)}</strong></p>}
        {receiptVisible.pending?<p>クラウド保存後、売上履歴から領収書を発行できます。</p>:!receiptScopeCurrent(receiptVisible.choice.scope)?<p>領収書は店舗と権限を確認してから売上履歴で発行してください。</p>:<Button disabled={Boolean(receiptRequest)} onClick={()=>{if(receiptOpening.current||!receiptScopeCurrent(receiptVisible.choice.scope))return;receiptOpening.current=true;void prepareReceipt({saleId:receiptVisible.choice.checkoutId,fields:receiptVisible.choice.fields,scope:receiptVisible.choice.scope},setReceiptRequest).catch(()=>notify("会計は完了しました。領収書は売上履歴から発行してください")).finally(()=>{receiptOpening.current=false;});}}>領収書を発行</Button>}
        <Button onClick={()=>{setReceiptDone(undefined);setReceiptRequest(undefined);scrollToPageTop();}}>次の会計へ</Button>
      </section>}
      {completion&&!receiptVisible&&!busy&&!uncertainPayment&&<section role="status" className="checkout-receipt-done checkout-next-sale stack">
        <CheckCircle2 size={38} aria-hidden="true"/><h2>会計完了{completion.pending?"（クラウド保存待ち）":""}</h2>
        <strong className="total">{yen(completion.total)}</strong>{completion.cash&&<p>お釣り <strong>{yen(completion.change)}</strong></p>}
        <Button onClick={()=>{setCompleted(undefined);scrollToPageTop();}}>次の会計へ <ChevronRight aria-hidden="true" size={18}/></Button>
      </section>}
      {shownUncertainPayment && (
        <section role="status" className="stack">
          <h2>会計結果の確認が必要です</h2>
          <p>前回の会計が保存されたか確認できません。新しく会計せず「会計結果を確認」を押してください。</p>
          {offlineValidity.blocked && <OfflineCheckoutNotice validity={offlineValidity}/>}
          <Button disabled={busy || draftBusy || !draftReady || offlineValidity.blocked} onClick={() => void finish(shownUncertainPayment)}>会計結果を確認</Button>
        </section>
      )}
      {!draftReady && !preview && <section><SkeletonRows label="カートを確認中" rows={2}/><Button variant="outline" disabled={draftBusy} onClick={() => void initializeCartDrafts().catch(fail)}>読み込み直す</Button></section>}
      {pay && !shownUncertainPayment && (
        <section data-back-retained-front className="payment-screen" aria-label="お支払い">
          <BackHeading
            title="お支払い"
            protect={action=>action()}
            disabled={busy}
            onBack={() => set(false)}
          />
          <OfflineCheckoutNotice validity={offlineValidity}/>
          <PaymentAmountEditor cart={paymentView.cart} discount={paymentView.discount} discountMode={paymentView.discountMode} subtotal={paymentView.subtotal} total={paymentView.total}
            disabled={busy || cartLocked || !valid || !cart.length} />
          <dialog
            ref={customerView}
            className="customer-view"
            aria-label="お客さま向け会計表示"
          >
            <BackHeading slide={false} onBack={() => {const node=customerView.current;if(node?.open)slideDetailDialog(node,"back",()=>node.close());}} />
            <div className="customer-view-content">
              <div className="text-center">
                <p>お会計金額</p>
                <strong>{yen(paymentView.total)}</strong>
              </div>
              {qrPayment && <PaymentQrCard payment={qrPayment} />}
            </div>
          </dialog>
          <label className="payment-method-row">
            <span>支払い方法</span>
            <select value={methodAvailable?method:""} onChange={e=>chooseMethod(e.target.value)} disabled={busy||cartLocked} aria-describedby={methodNeedsSelection?"payment-method-unavailable":undefined}>
              {methodNeedsSelection&&<option value="" disabled>選び直してください</option>}
              {methodChoices.map(choice => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
            </select>
          </label>
          {methodNeedsSelection&&<p id="payment-method-unavailable" role="alert" className="payment-method-warning">決済QRの設定が変わりました。お支払い方法を選び直してください。</p>}
          <Button
            type="button"
            variant="outline"
            className="payment-customer-flip"
            disabled={!methodAvailable||busy||cartLocked}
            onClick={() => customerView.current?.showModal()}
          >
            <RefreshCw size={18} aria-hidden="true" />
            お客さま向けに反転
          </Button>
          {methodAvailable&&method!=="現金"&&<small>{qrPayment?"決済QRはお客さま向け画面に表示されます。":""}実際の入金は決済サービスで確認してから会計を完了してください。「ぽす」の会計完了は売上の記録です。</small>}
          {method === "現金" && (
            <div className="payment-cash-card">
              <label className="payment-received-row">
                <span>お預かり（円） {paymentView.total>0&&<RequiredMark/>}</span>
                <input
                  aria-required={paymentView.total>0}
                  inputMode="numeric"
                  value={paid}
                  placeholder="0"
                  onChange={(e) =>
                    cash(e.target.value.replace(/\D/g, "").slice(0, 12))
                  }
                />
              </label>
              <div className="cash-tender-buttons">
                {[paymentView.total, 1000, 5000, 10000].map((v, i) => (
                  <Button
                    key={i}
                    disabled={busy || v < paymentView.total}
                    variant="outline"
                    onClick={() => cash(String(v))}
                  >
                    {i ? yen(v) : "丁度"}
                  </Button>
                ))}
              </div>
              <div className="payment-change-row" aria-live="polite">
                <h2>{paymentReceived < paymentView.total ? "不足" : "お釣り"}</h2>
                <b className="total">{yen(Math.abs(paymentReceived - paymentView.total))}</b>
              </div>
            </div>
          )}
          <div className="payment-options">
            {checkoutNotesAvailable && <CheckoutNotesEditor disabled={busy || cartLocked || !cart.length}/>}
            <ReceiptPreview cart={paymentView.cart} subtotal={paymentView.subtotal} total={paymentView.total} checkoutId={paymentView.checkoutId} choice={receiptChoice} onChoice={setReceiptChoice} enabled={receiptAvailable&&!busy&&!cartLocked&&valid&&!!cart.length}/>
          </div>
          <div className="payment-completion-action"><ActionReason id="payment-complete-reason" reason={!busy&&!cartLocked&&(adHocBlocked?"未登録商品を含む会計には通信接続が必要です。":!cart.length?"商品を追加してください。":!valid?"会計金額や値引きの入力を確認してください。":!methodAvailable?"お支払い方法を選んでください。":received<total?"お預かり金額が不足しています。":false)}/>
          <Button aria-describedby={!busy&&!cartLocked&&(adHocBlocked||!cart.length||!valid||!methodAvailable||received<total)?"payment-complete-reason":undefined} className="payment-complete checkout-sticky-action" disabled={busy || cartLocked || adHocBlocked || !valid || !cart.length || !methodAvailable || received < total} onClick={() => void finish()}>
            会計を完了
          </Button></div>
        </section>
      )}
      {!pay && !uncertainPayment && !receiptVisible && offlineValidity.blocked && <OfflineCheckoutNotice validity={offlineValidity}/>}
      <div {...registerBack.props} className="split" style={receiptVisible ? { display: "none" } : undefined}>
        <div className="stack register-actions">
          <Scanner
            total={valid ? yen(total) : "値引き超過"}
            add={add}
            disabled={cartLocked}
            onViewCart={() => {
              cartSection.current?.focus({ preventScroll: true });
              cartSection.current?.scrollIntoView({ block: "start" });
            }}
            editOutOfStock={editOutOfStock}
            onCreateProduct={onCreateProduct}
            checkout={!cartLocked && !adHocBlocked && valid && cart.length ? beginPayment : undefined}
          />
          {firstCheckout&&!manual&&<section className="pos-empty-guide"><GuideArt name="empty-guide/register"/><h2>会計をはじめましょう</h2><p>QR・バーコードを読み取るか、商品一覧から追加すると会計できます。商品登録なしでも金額を入力して会計できます。</p>{firstStatus?.products===0&&onProducts&&<Button variant="outline" onClick={onProducts}>商品を登録する</Button>}</section>}
          <div {...quickBack.props}>
            <QuickProductCard selection={visibleQuick} loading={!visibleQuick&&(unsafeFrozen||quick===null)} loadingFailed={preparedQuick===null} cart={cart} disabled={cartLocked}
              open={()=>{
                const scope=authorizedCatalogScope();
                void prepareNavigation("register:catalog",prepareProductCatalog,()=>{quickBack.capture();setManualList(undefined);setEditPins(false);toggle(true);},()=>!!scope&&authorizedCatalogScope()===scope&&!manual).catch(fail);
              }} add={p=>void quickAdd(p)}/>
          </div>
          {manual&& (
            <section data-back-retained-front data-back-retained-partial ref={searchAttach} className="search-focus-surface" data-search-focus={searchAttribute}>
              <div className="search-focus-hide"><BackHeading title={editPins?"固定商品を編集":"商品一覧"} protect={action=>editPins?pinProtection.current(action):action()} onBack={() => editPins?setEditPins(false):toggle(false)} /></div>
              {loadedProducts===undefined?(catalogDenied?<p role="alert">店舗または権限を確認し、開き直してください。</p>:<DelayedLoadingOverlay navigation label="商品を読み込んでいます…" cancel={()=>toggle(false)}/>):products.length>0&&controls}
              <div className="search-focus-results">
              {loadedProducts!==undefined&&<div {...pinBack.props}>
              {visibleQuick&&<Button variant="outline" className="quick-pin-open search-focus-hide" disabled={cartLocked||!quickPinsEditable(visibleQuick.scope)}
                onClick={()=>void detailTransition("forward",()=>{pinBack.capture();setEditPins(true);})}><Pin size={18}/>固定商品を編集 <small>{visibleQuick.pins.length} / 3</small></Button>}
              <div inert={searchPending} aria-busy={searchPending||undefined} >
              {filtered.length ? (
                <List key={filterKey} hideSearch products={filtered} page={manualList?.key===filterKey?manualList.page:0} onPageChange={page=>setManualList({key:filterKey,page})} select={async (p) => {
                    if (!cartLocked && !searchPending && await add(p)) {
                      finishSearch();
                      void detailTransition("back",()=>{toggle(false);scrollToPageTop();});
                    }
                  }}
                />
              ) : (
                !searchPending&&readingStatus==="ready"&&<p>{products.length?"該当する商品はありません。":"下の「商品」から商品を登録してください。"}</p>
              )}{relatedControls}</div></div>}
              {loadedProducts!==undefined&&editPins&&visibleQuick&&<div data-back-retained-front data-back-retained-shared-control data-back-retained-partial><QuickPinEditor products={products} filtered={filtered} initial={visibleQuick.pins} filterKey={filterKey}
                disabled={cartLocked||searchPending||!quickPinsEditable(visibleQuick.scope)} save={savePins} cancel={()=>void detailTransition("back",()=>setEditPins(false))} guardBridgeRef={pinProtection}/></div>}
              </div>
            </section>
          )}
          <AdHocItemEntry disabled={cartLocked} add={addAdHoc}/>
          <HeldCarts disabled={cartLocked} onResume={() => { clearDetailScroll();setCartPage(0);cash(""); choose("現金");setSelectedQr(undefined);setPaymentSession(undefined);setPreparedPayment(undefined);setReceiptChoice(undefined); set(false); toggle(false); setEditPins(false); scrollToPageTop(); }} />
        </div>
        <section ref={cartSection} tabIndex={-1} aria-label="カート">
          <div className="between">
            <h2>
              <ShoppingCart />
              カート{" "}
              <span key={units} className="quantity text-sm muted">
                {units} 点
              </span>
            </h2>
            {!!cart.length && (
              <div className="cart-header-actions">
                <HoldCartButton disabled={cartLocked} />
                <Button variant="ghost" className="danger" disabled={cartLocked}
                  onClick={async () => {
                    if (!await confirmAction("カートを空にしますか？")) return;
                    try { await discardActiveCart(); } catch (error) { fail(error); }
                  }}>クリア</Button>
              </div>
            )}
          </div>
          {!cart.length ? (
            <div className="empty">
              <ShoppingBasket size={42} strokeWidth={1.5} />
              <p>カートは空です。スキャンまたは商品一覧から追加しましょう。</p>
            </div>
          ) : (
            <>
              <div className="cart">
                <Paginated items={cart} label="カート" page={cartPage} onPageChange={setCartPage} render={(page) => page.map((x) => (
                  <div className="line" key={x.p.id}>
                    <div className="flex-1">
                      <b>{x.p.name}</b>{x.adHoc&&<small className="block muted">未登録商品</small>}
                      <p>{productPrice(x.p.price * x.q-discountYen(x.p.price*x.q,x.discount), x.p.taxRate)}</p>
                      {discountsAvailable&&<LineDiscountEditor line={x} disabled={cartLocked}/>}
                    </div>
                    <div className="cart-quantity-stepper" role="group" aria-label={x.p.name+"の数量"}>
                    <Button
                      aria-label="減らす"
                      variant="ghost" size="icon"
                      disabled={cartLocked}
                      onClick={() => void mutateCartDraft(current => ({
                        ...current, discount: current.discountMode==="percent"?current.discount:"",
                        cart: current.cart.map(t => t.p.id === x.p.id ? { ...t, q: t.q - 1, discount:t.discount?.mode==="yen"&&t.discount.value>t.p.price*(t.q-1)?undefined:t.discount } : t).filter(t => t.q),
                      })).catch(fail)}
                    >
                      <Minus />
                    </Button>
                    <CartQuantityEditor line={x} disabled={cartLocked}/>
                    <Button
                      aria-label="増やす"
                      variant="ghost" size="icon"
                      disabled={cartLocked}
                      onClick={() => void add(x.p)}
                    >
                      <Plus />
                    </Button>
                    </div>
                    <Button
                      aria-label="取り消す"
                      title={x.p.name+" "+x.q+"点を取り消す"}
                      className="cart-line-remove" variant="ghost" size="icon"
                      disabled={cartLocked}
                      onClick={() => void mutateCartDraft(current => ({
                        ...current, cart: current.cart.filter(t => t.p.id !== x.p.id), discount: current.discountMode==="percent"?current.discount:"",
                      })).catch(fail)}
                    >
                      <Trash2 size={18} />
                    </Button>
                  </div>
                ))} />
              </div>
              <div className="cart-discount-row">
                <span>値引き</span>
                {discountsAvailable?<div className="cart-discount-options" role="group" aria-label="会計全体の値引き方法">
                  {(["yen","percent"] as const).map(mode=><label key={mode}>
                    <input type="radio" name={discountGroupId} aria-label={mode==="yen"?"金額（円）":"割引率（%）"}
                      checked={(discountMode??"yen")===mode} disabled={cartEditDisabled}
                      onChange={()=>void mutateCartDraft(current=>({...current,discountMode:mode,discount:""})).catch(fail)}/>
                    <span>{mode==="yen"?"円":"%"}</span>
                  </label>)}
                </div>:<span className="cart-discount-unit">円</span>}
                <input aria-label={discountMode==="percent"?"割引（％）":"値引き（円）"} inputMode="numeric" placeholder="0" value={discount} disabled={cartEditDisabled}
                  onChange={event => {
                    const value=event.target.value.normalize("NFKC");
                    if(!/^\d{0,12}$/.test(value)||discountMode==="percent"&&Number(value)>100)return;
                    void mutateCartDraft(current=>({...current,discount:value})).catch(fail);
                  }} />
              </div>
              {calculation&&calculation.discount>0&&<div className="stack text-sm muted">
                {calculation.gross!==calculation.subtotal&&<div className="between"><span>商品値引き合計</span><b>−{yen(calculation.gross-calculation.subtotal)}</b></div>}
                {calculation.whole>0&&<div className="between"><span>会計全体の値引き</span><b>−{yen(calculation.whole)}</b></div>}
                {discountMode==="percent"&&<small>商品値引き後の合計に割引率を適用（1円未満切り捨て）</small>}
              </div>}

            </>
          )}
          <div className={"paybar stack"+(cart.length?" checkout-sticky-cart":"")}>
            <div className="between">
              <span className="checkout-total-label"><b>合計金額</b>{cart.length>0&&<small>{units}点</small>}</span>
              {cart.length ? (
                <input
                  aria-label="合計金額（円）"
                  className="total-input"
                  disabled={cartEditDisabled}
                  inputMode="numeric"
                  value={valid ? total : ""}
                  placeholder={valid ? "0" : "値引き超過"}
                  onChange={(event) => {
                    const amount = Number(event.target.value.replace(/\D/g, "").slice(0, 12));
                    void mutateCartDraft(current => ({
                      ...current,
                      discountMode:"yen",
                      discount: String(Math.max(0, lineDiscounts(discountLines(current.cart)).subtotal - amount)),
                    })).catch(fail);
                  }}
                />
              ) : (
                <strong className="total">{yen(0)}</strong>
              )}
            </div>
            {adHocBlocked&&<small>未登録商品を含む共有店舗の会計には通信接続が必要です。</small>}
            <ActionReason id="cart-payment-reason" reason={!cartLocked&&!adHocBlocked&&(!cart.length?"商品を追加してください。":!valid?"会計金額や値引きの入力を確認してください。":false)}/><Button aria-describedby={!cartLocked&&!adHocBlocked&&(!cart.length||!valid)?"cart-payment-reason":undefined} disabled={cartLocked || adHocBlocked || !cart.length || !valid} onClick={beginPayment}>
              会計へ進む
              <ChevronRight size={20} />
            </Button>
          </div>
        </section>
      </div>
      {cashOpening&&<div data-back-retained-front><CashClosing prepared={cashOpening} onBack={()=>{setCashOpening(undefined);openingRequest.current=undefined;scrollToPageTop();}} onOpened={()=>{setCashOpening(undefined);dismissOpening(true);scrollToPageTop();}}/></div>}
    </>
  );
}
