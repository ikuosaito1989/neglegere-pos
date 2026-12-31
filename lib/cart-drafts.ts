import { assertSharedAvailable } from "./logout-state";
import { create } from "zustand";
import { isStorageQuotaError, noteStorageFailure } from "./device-storage";
import { db, type Product, type PaymentQr } from "./db";
import { samePaymentMethod, PaymentMethodUnavailableError } from "./payment-methods";
import {completedPaymentDescriptor,rememberLastPayment,type LastPaymentMethod} from "./last-payment-method";
import { remoteId, SharedNetworkError, useShared, type CheckoutAuthorization } from "./shared";
import { capturedTime, sessionHash } from "./shared-offline";
import { usePOS, type Line } from "./store";
import { cartTotals, discountLines, lineDiscounts, type DiscountMode } from "./checkout-discounts";
import { assertTaxRateAvailable } from "./tax-rate";
import { adHocId, validateAdHocLine } from "./ad-hoc-item";
import { normalizeCheckoutNotes, type CheckoutNotes } from "./checkout-notes";
import { sharedDestination, currentShopId, localShopSelectionStamp } from "./shops";

export type CartPayment = { paid: number; method: string; cashPayment: boolean };
export type CartDraft = {
  id: string;
  checkoutId: string;
  scope: string;
  status: "active" | "held" | "committing";
  revision: string;
  createdAt: number;
  updatedAt: number;
  cart: Line[];
  discount: string;
  discountMode?: DiscountMode;
  notes?: CheckoutNotes;
  payment?: CartPayment;
  paymentPreference?: LastPaymentMethod;
  resumed?: boolean;
  leaseUntil?: number;
};
export type CartValues = { cart: Line[]; discount: string; discountMode?:DiscountMode; notes?:CheckoutNotes; id: string };
type Scope = { key: string; role?: string; token?: string; actor?: string; store: string | null; selectionStamp?: string };
const empty = { cart: [] as Line[], discount: "", discountMode:"yen" as DiscountMode, notes:undefined as CheckoutNotes|undefined, id: "" };
const localSelection = () => typeof window === "undefined" ? "" : localShopSelectionStamp();
export const useCartDrafts = create(() => ({
  ready: false,
  busy: false,
  epoch: 0,
  scope: "",
  revision: undefined as string | undefined,
  payment: undefined as CartPayment | undefined,
  resumed: false,
}));
export function invalidateCartDrafts() {
  usePOS.setState(empty);
  useCartDrafts.setState(state => ({ ready: false, scope: "", revision: undefined, payment: undefined, resumed: false, epoch: state.epoch + 1 }));
}
if (typeof window !== "undefined") {
  useShared.subscribe((state, previous) => {
    if (state.active?.id !== previous.active?.id || state.active?.role !== previous.active?.role ||
        (!useCartDrafts.getState().ready && state.active && state.catalogVersion !== previous.catalogVersion))
      invalidateCartDrafts();
  });
  window.addEventListener("storage", event => {
    if (event.key === "pos.session" || event.key === "pos.remote") invalidateCartDrafts();
  });
}
const activeKey = (scope: string) => "active:" + scope;
const heldKey = (checkoutId: string) => "held:" + checkoutId;
let serial: Promise<unknown> = Promise.resolve();
let queued = 0;

export async function withCartWriteLock<T>(databaseName: string, operation: () => Promise<T>): Promise<T> {
  const shared=databaseName.startsWith("neglegere-pos-remote-");
  if(shared)assertSharedAvailable();
  if (typeof navigator !== "undefined" && navigator.locks) {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const message = "別の画面で会計を操作中です。完了してから操作してください";
    const acquisitionTimeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(Error(message)); }, 3000);
    });
    try {
      const locked = navigator.locks.request("pos-cart-write:" + databaseName, { signal: controller.signal }, async lock => {
        clearTimeout(timer);
        if (!lock || controller.signal.aborted) throw Error(message);
        if(shared)assertSharedAvailable();
        return await operation();
      });
      return await Promise.race([locked, acquisitionTimeout]);
    } finally { clearTimeout(timer); }
  }
  return await operation();
}
export async function assertNoCartDrafts(database = db) {
  if (await database.cartDrafts.count())
    throw Error("会計中・保留中のカートを完了するか削除してください");
  if(await database.inventoryDrafts.count()||await database.pendingInventoryAdjustments.count())throw Error("在庫管理の下書き・未確定の変更を完了するか取り消してください");
}
export async function assertNoActiveCart() {
  const key = remoteId ? (await resolveScope()).key : "local:" + db.name;
  if (await db.cartDrafts.get(activeKey(key))) throw Error("会計を完了するか、カートを空にしてください");
}
function serialize<T>(operation: () => Promise<T>, lockWrites = true) {
  queued++;
  useCartDrafts.setState({ busy: true });
  const task = serial.then(() => lockWrites ? withCartWriteLock(db.name, operation) : operation());
  serial = task.catch(() => undefined);
  return task.finally(() => {
    if (--queued === 0) useCartDrafts.setState({ busy: false });
  });
}
function verifyScope(scope: Scope) {
  if (!scope.store) {
    if (remoteId || sharedDestination(currentShopId) || scope.key !== "local:" + db.name || scope.selectionStamp !== localSelection()) throw Error("店舗を確認してください");
    return;
  }
  assertSharedAvailable();
  const state = useShared.getState();
  if (remoteId !== scope.store || (localStorage.getItem("pos.remote") ?? sessionStorage.getItem("pos.remote")) !== scope.store ||
      localStorage.getItem("pos.session") !== scope.token ||
      state.active?.id !== scope.store || state.active.role !== scope.role)
    throw Error("店舗またはログイン状態が変更されました");
}
class CatalogPending extends Error {}
async function resolveScope(): Promise<Scope> {
  if (!remoteId) {
    const scope = { key: "local:" + db.name, store: null, selectionStamp: localSelection() };
    verifyScope(scope);
    return scope;
  }
  assertSharedAvailable();
  const state = useShared.getState();
  const token = localStorage.getItem("pos.session"), shop = state.active;
  if (!token) throw Error("再ログインしてください");
  if (shop?.id !== remoteId) throw Error(state.error || "店舗を同期中です。しばらくお待ちください");
  const hash = await sessionHash(token);
  const [snapshot, cache] = await db.transaction("r", db.sharedSync, db.sharedCache, async () =>
    Promise.all([db.sharedSync.get("snapshot"), db.sharedCache.get("catalog")]));
  const matches = (entry?: { shop: { id: string; role: string }; tokenHash: string }) =>
    entry?.shop.id === shop.id && entry.shop.role === shop.role && entry.tokenHash === hash;
  if (state.offline || !matches(snapshot)) {
    if (!cache || !matches(cache)) {
      if (useShared.getState().refreshing) throw new CatalogPending("店舗を同期中です。しばらくお待ちください");
      throw Error("店舗データを確認できません。再読み込みしてください");
    }
    capturedTime(cache);
  }
  // The server-issued actor is stable across a verified re-login. A legacy
  // server without a grant falls back to the current hashed session only.
  const actor = cache && matches(cache) ? "actor:" + cache.grant.actor : "session:" + hash;
  const scope = { key: actor + ":" + shop.role, store: remoteId, role: shop.role, token, actor: cache && matches(cache) ? cache.grant.actor : undefined };
  verifyScope(scope);
  return scope;
}
export type CartPreferenceScope = {
  key: string; store: string | null; role?: string; epoch: number; verify: () => void;
};

// Preferences on the register may use the same verified, current-store scope
// as a cart. No token or cross-store record is exposed to the caller.
export async function verifiedCartPreferenceScope(): Promise<CartPreferenceScope> {
  const scope = await resolveScope();
  const { epoch, ready, scope: key } = useCartDrafts.getState();
  if (!ready || key !== scope.key) throw Error("カートを読み込んでから操作してください");
  return { key, store: scope.store, role: scope.role, epoch, verify: () => {
    verifyScope(scope);
    const current = useCartDrafts.getState();
    if (!current.ready || current.epoch !== epoch || current.scope !== key)
      throw Error("店舗またはログイン状態が変更されました");
  }};
}
function values(draft?: CartDraft): CartValues {
  return draft ? { cart: draft.cart, discount: draft.discount, discountMode:draft.discountMode??"yen" as DiscountMode, notes:draft.notes, id: draft.checkoutId } : empty;
}
function assertPaymentPreferenceAuthorized(store:string|null,role?:string){
  if(!store)return;
  const confirmed=localStorage.getItem("pos.sharedConfirmedRole:"+store);
  if(useShared.getState().error||localStorage.getItem("pos.sharedScopeBlocked:"+store)||(confirmed&&confirmed!==role))
    throw Error("店舗またはログイン状態が変更されました");
}
export async function verifiedPaymentPreferenceScope():Promise<CartPreferenceScope>{
  const scope=await verifiedCartPreferenceScope();
  const verify=()=>{scope.verify();assertPaymentPreferenceAuthorized(scope.store,scope.role);};
  verify();
  return {...scope,verify};
}
function paymentPreferenceScope(scope:Scope){
  return {database:db.name,key:scope.key,shared:!!scope.store,verify:()=>{verifyScope(scope);assertPaymentPreferenceAuthorized(scope.store,scope.role);}};
}
function install(scope: Scope, draft?: CartDraft) {
  verifyScope(scope);
  usePOS.setState({...values(draft),discountMode:draft?.discountMode??"yen"});
  useCartDrafts.setState({
    ready: true, scope: scope.key, revision: draft?.revision,
    payment: draft?.status === "committing" ? draft.payment : undefined,
    resumed: Boolean(draft?.resumed),
  });
}
function newDraft(scope: Scope, item: CartValues, previous?: CartDraft): CartDraft {
  return {
    id: activeKey(scope.key), scope: scope.key, status: "active",
    ...(previous?.resumed?{resumed:true}:{}),
    checkoutId: item.id || crypto.randomUUID(),
    // Checkout reads the current authoritative product cost at the moment
    // of sale. Internal details are never needed in a durable cashier cart.
    cart: item.cart.map((line) => {
      const product = {...line.p};
      delete product.cost;
      delete product.memo;
      return {...line,p: product};
    }),
    discount: item.discount,
    discountMode:item.discountMode??"yen",
    notes: normalizeCheckoutNotes(item.notes),
    revision: crypto.randomUUID(), createdAt: previous?.createdAt ?? Date.now(), updatedAt: Date.now(),
  };
}
function checkValues(item: CartValues, allowInvalidDiscount = false) {
  if (!item.cart.length) return;
  normalizeCheckoutNotes(item.notes);
  if (new Set(item.cart.map(({p}) => p.id)).size !== item.cart.length ||
      item.cart.some(({p,q}) => !Number.isSafeInteger(q) || q <= 0 || !Number.isSafeInteger(p.price) || p.price < 0))
    throw Error("商品と数量を確認してください");
  for (const line of item.cart) {
    if (line.adHoc) validateAdHocLine(line);
    else if(adHocId.test(line.p.id)) throw Error("未登録商品の入力内容を確認してください");
  }
  const {subtotal}=lineDiscounts(discountLines(item.cart));
  const discount = Number(item.discount),mode=item.discountMode??"yen";
  if (!Number.isSafeInteger(discount) || discount < 0 || !["yen","percent"].includes(mode) ||
      (mode==="percent" && discount>100) ||
      (!allowInvalidDiscount && mode==="yen" && discount > subtotal)) throw Error("会計金額を確認してください");
}
async function currentActive(scope: Scope) {
  verifyScope(scope);
  if (!useCartDrafts.getState().ready || useCartDrafts.getState().scope !== scope.key)
    throw Error("カートを読み込んでから操作してください");
  const record = await db.cartDrafts.get(activeKey(scope.key));
  if (record?.revision !== useCartDrafts.getState().revision) {
    useCartDrafts.setState({ ready: false });
    throw Error("別の画面でカートが更新されました。読み込み直してください");
  }
  return record;
}
export function initializeCartDrafts() {
  const { epoch } = useCartDrafts.getState();
  const stale = () => epoch !== useCartDrafts.getState().epoch;
  return serialize(async () => {
    if (stale()) return;
    useCartDrafts.setState({ ready: false, scope: "", revision: undefined, payment: undefined, resumed: false });
    const scope = await resolveScope();
    if (stale()) return;
    const result = await db.transaction("rw", db.cartDrafts, db.sales, db.pendingSales, async () => {
      verifyScope(scope);
      const row = await db.cartDrafts.get(activeKey(scope.key));
      if (row && (await db.sales.get(row.checkoutId) || (await db.pendingSales.get(row.checkoutId))?.deferred)) {
        await db.cartDrafts.delete(row.id);
        return { completed: row.status==="committing"?row.paymentPreference:undefined };
      }
      return { draft: row };
    });
    if (!stale()) {
      rememberLastPayment(paymentPreferenceScope(scope),result.completed);
      install(scope,result.draft);
    }
  }, false).catch(error => {
    if (!stale() && !(error instanceof CatalogPending)) throw error;
  });
}
function updateCartDraft(update: (current: CartValues, product?: Product) => CartValues,
  registered?: { id: string; preference: CartPreferenceScope }) {
  return serialize(async () => {
    const scope = await resolveScope();
    registered?.preference.verify();
    if (registered && registered.preference.key !== scope.key) throw Error("店舗を確認してください");
    const next = await db.transaction("rw", registered ? [db.cartDrafts, db.products] : [db.cartDrafts], async () => {
      const current = await currentActive(scope);
      if (current?.status === "committing") throw Error("先に会計結果を確認してください");
      registered?.preference.verify();
      // A quick tile is a snapshot of the ordering, never the authoritative
      // price or stock. Read the item and update the draft atomically.
      const fresh = registered ? await db.products.get(registered.id) : undefined;
      if (registered && (!fresh || fresh.deleted)) throw Error("商品が変更されました。商品一覧を確認してください");
      const item = update(values(current), fresh);
      checkValues(item, true);
      registered?.preference.verify();
      verifyScope(scope);
      if (!item.cart.length) {
        await db.cartDrafts.delete(activeKey(scope.key));
        return undefined;
      }
      const draft = newDraft(scope, item, current);
      await db.cartDrafts.put(draft);
      return draft;
    });
    install(scope, next);
  });
}
export function mutateCartDraft(update: (current: CartValues) => CartValues) {
  return updateCartDraft(update);
}
export function mutateCartDraftForProduct(id: string, preference: CartPreferenceScope,
  update: (current: CartValues, product: Product) => CartValues) {
  return updateCartDraft((current, fresh) => {
    if (!fresh) throw Error("商品が見つかりません");
    return update(current, fresh);
  }, {id, preference});
}
export const discardActiveCart = () => mutateCartDraft(() => empty);

export function holdActiveCart() {
  return serialize(async () => {
    const scope = await resolveScope();
    await db.transaction("rw", db.cartDrafts, async () => {
      const current = await currentActive(scope);
      if (!current?.cart.length || current.status !== "active") throw Error("保留できるカートがありません");
      checkValues(values(current));
      await db.cartDrafts.add({
        ...current, id: heldKey(current.checkoutId), status: "held",
        updatedAt: Date.now(), revision: crypto.randomUUID(),
      });
      await db.cartDrafts.delete(current.id);
      verifyScope(scope);
    });
    install(scope);
  });
}
async function getHeld(scope: Scope, id: string) {
  const row = await db.cartDrafts.get(id);
  if (!row || row.scope !== scope.key || row.status !== "held") throw Error("保留中の会計が見つかりません");
  return row;
}
async function latestLines(draft: CartDraft) {
  const changes: string[] = [];
  const cart: Line[] = [];
  for (const line of draft.cart) {
    const { p, q } = line;
    if (line.adHoc) {
      validateAdHocLine(line);
      assertTaxRateAvailable(p.taxRate ?? 0);
      cart.push(line);
      continue;
    }
    const latest = await db.products.get(p.id);
    if (!latest || latest.deleted) throw Error(p.name + " は現在利用できません");
    if (latest.stock !== null && latest.stock < q) throw Error(latest.name + " の在庫が不足しています");
    assertTaxRateAvailable(latest.taxRate ?? 0);
    if (p.price !== latest.price || (p.taxRate ?? 0) !== (latest.taxRate ?? 0) || p.name !== latest.name)
      changes.push(p.name + "：" + p.price + "円→" + latest.price + "円（税率" + (p.taxRate ?? 0) + "%→" + (latest.taxRate ?? 0) + "%）");
    cart.push({ ...line, p: latest, ...(p.price!==latest.price?{discount:undefined}:{}) });
  }
  return { cart, changes };
}
export type ResumePlan = { id: string; revision: string; fingerprint: string; changes: string[] };
export async function previewHeldCart(id: string): Promise<ResumePlan> {
  const scope = await resolveScope();
  const result = await db.transaction("r", db.cartDrafts, db.products, async () => {
    const target = await getHeld(scope, id);
    const latest = await latestLines(target);
    return { id, revision: target.revision, fingerprint: JSON.stringify(latest.cart), changes: latest.changes };
  });
  verifyScope(scope);
  return result;
}
export function resumeHeldCart(plan: ResumePlan, mode: "empty" | "hold" | "discard") {
  return serialize(async () => {
    const scope = await resolveScope();
    const next = await db.transaction("rw", db.cartDrafts, db.products, db.sales, db.pendingSales, async () => {
      const current = await currentActive(scope);
      const target = await getHeld(scope, plan.id);
      if (target.revision !== plan.revision || await db.sales.get(target.checkoutId) || await db.pendingSales.get(target.checkoutId))
        throw Error("保留中の会計が変更されました。読み込み直してください");
      if (current?.status === "committing") throw Error("先に会計結果を確認してください");
      if (current?.cart.length && mode === "empty") throw Error("現在のカートを確認してください");
      const latest = await latestLines(target);
      if (JSON.stringify(latest.cart) !== plan.fingerprint)
        throw Error("商品が更新されました。再開内容を確認し直してください");
      const item = { id: target.checkoutId, cart: latest.cart, discount: latest.changes.length ? "" : target.discount, discountMode:latest.changes.length?"yen" as const:target.discountMode, notes:target.notes };
      checkValues(item);
      if (current?.cart.length && mode === "hold") {
        checkValues(values(current));
        await db.cartDrafts.add({ ...current, id: heldKey(current.checkoutId), status: "held",
          revision: crypto.randomUUID(), updatedAt: Date.now() });
      }
      const resumed = {...newDraft(scope, item, target),resumed:true};
      await db.cartDrafts.put(resumed);
      await db.cartDrafts.delete(target.id);
      verifyScope(scope);
      return resumed;
    });
    install(scope, next);
  });
}
export function deleteHeldCart(id: string) {
  return serialize(async () => {
    const scope = await resolveScope();
    await db.transaction("rw", db.cartDrafts, async () => {
      await getHeld(scope, id);
      verifyScope(scope);
      await db.cartDrafts.delete(id);
    });
  });
}
export async function checkoutCartDraft(payment: CartPayment, execute: (draft: CartDraft, payment: CartPayment, authorization?: CheckoutAuthorization) => Promise<void>, expectedQr?: PaymentQr) {
  return serialize(async () => {
    const scope = await resolveScope();
    const authorization = scope.store && scope.token && scope.role ? {store:scope.store, token:scope.token, role:scope.role, actor:scope.actor} : undefined;
    const hasLocks = typeof navigator !== "undefined" && Boolean(navigator.locks);
    const paymentPreference=await completedPaymentDescriptor(payment,expectedQr).catch(()=>undefined);
    verifyScope(scope);
    const attempt = async () => {
    let retrying = false;
    const draft = await db.transaction("rw", [db.cartDrafts, db.products, ...(expectedQr?[db.paymentQrs]:[])], async () => {
      const active = await currentActive(scope);
      if (!active?.cart.length) throw Error("カートを確認してください");
      if (active.status === "committing" && active.payment) {
        retrying = true;
        if (!hasLocks && (active.leaseUntil ?? 0) > Date.now())
          throw Error("別の画面で会計を確認中です。しばらく待って読み込み直してください");
        const retried = { ...active, revision: crypto.randomUUID(), leaseUntil: Date.now() + 180000 };
        await db.cartDrafts.put(retried);
        return retried;
      }
      // For a new QR checkout, validate the exact selected image/name in
      // the same transaction as staging the payment. A committing draft is
      // handled above and always replays its original payment unchanged.
      if (expectedQr && (!samePaymentMethod(await db.paymentQrs.get(expectedQr.id),expectedQr)||payment.cashPayment||payment.method!==expectedQr.name))
        throw new PaymentMethodUnavailableError();
      checkValues(values(active));
      const latest = await latestLines(active);
      if (latest.changes.length) throw Error("商品価格・税率が変更されました。カートを確認してください");
      const total = cartTotals(active.cart,active.discount,active.discountMode).total;
      if (!Number.isSafeInteger(payment.paid) || payment.paid < total) throw Error("お預かり金額を確認してください");
      const next: CartDraft = { ...active, status: "committing", payment, paymentPreference, leaseUntil: Date.now() + 180000, revision: crypto.randomUUID(), updatedAt: Date.now() };
      await db.cartDrafts.put(next);
      verifyScope(scope);
      return next;
    });
    install(scope, draft);
    let executionSucceeded=false;
    try {
      verifyScope(scope);
      await execute(draft, draft.payment!, authorization);
      executionSucceeded=true;
      // A staged, non-deferred outbox is still uncertain, even if an
      // idempotent attempt returned without throwing. Do not remember it.
      try {
        const pending=await db.pendingSales.get(draft.checkoutId);
        if(!pending||pending.deferred)rememberLastPayment(paymentPreferenceScope(scope),draft.paymentPreference);
      }catch{/* Missing confirmation of the optional preference. */}
      await db.transaction("rw", db.cartDrafts, async () => {
        const current = await db.cartDrafts.get(draft.id);
        if (current?.checkoutId === draft.checkoutId) await db.cartDrafts.delete(draft.id);
      });
      install(scope);
    } catch (error) {
      // For a legacy online server an indeterminate network result must retain
      // the exact UUID and payment; do not turn it into an editable new sale.
      const pending = await db.pendingSales.get(draft.checkoutId);
      const sale = await db.sales.get(draft.checkoutId);
      if (pending || sale) {
        if(sale||pending?.deferred)rememberLastPayment(paymentPreferenceScope(scope),draft.paymentPreference);
        await db.transaction("rw", db.cartDrafts, async () => {
          const current = await db.cartDrafts.get(draft.id);
          if (current?.checkoutId === draft.checkoutId) await db.cartDrafts.delete(draft.id);
        });
        install(scope);
        return;
      }
      if (!retrying && !(error instanceof SharedNetworkError) &&
          !(scope.store && (executionSucceeded || isStorageQuotaError(error)))) {
        const restored: CartDraft = { ...draft, status: "active", payment: undefined, paymentPreference:undefined, leaseUntil: undefined, revision: crypto.randomUUID() };
        await db.transaction("rw", db.cartDrafts, async () => {
          const current = await db.cartDrafts.get(draft.id);
          if (current?.revision === draft.revision) await db.cartDrafts.put(restored);
          else throw Error("別の画面でカートが更新されました。読み込み直してください");
        });
        install(scope, restored);
      } else {
        // Allow a same-ID retry after a known ambiguous result. A dead tab's
        // stale lease is only used in browsers lacking cross-tab Web Locks.
        try {
          await db.transaction("rw", db.cartDrafts, async () => {
            const current = await db.cartDrafts.get(draft.id);
            if (current?.revision === draft.revision) await db.cartDrafts.update(draft.id, { leaseUntil: 0 });
          });
        } catch (releaseError) {
          if(!noteStorageFailure(releaseError))throw releaseError;
        }
      }
      throw error;
    }
    };
    // serialize holds the same store-wide Web Lock for the entire attempt.
    // Without Web Locks the durable committing lease/revision is the fallback.
    return attempt();
  });
}
