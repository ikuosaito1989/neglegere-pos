import { create } from "zustand";
import { db, type Product } from "./db";
import { remoteId, SharedNetworkError, useShared } from "./shared";
import { capturedTime, sessionHash } from "./shared-offline";
import { usePOS, type Line } from "./store";
import { assertTaxRateAvailable } from "./tax-rate";
import { sharedDestination, currentShopId } from "./shops";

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
  payment?: CartPayment;
};
type CartValues = { cart: Line[]; discount: string; id: string };
type Scope = { key: string; role?: string; token?: string; store: string | null };
const empty: CartValues = { cart: [], discount: "", id: "" };
export const useCartDrafts = create(() => ({
  ready: false,
  busy: false,
  scope: "",
  revision: undefined as string | undefined,
  payment: undefined as CartPayment | undefined,
}));
const activeKey = (scope: string) => "active:" + scope;
const heldKey = (checkoutId: string) => "held:" + checkoutId;
let serial: Promise<unknown> = Promise.resolve();
let queued = 0;

function serialize<T>(operation: () => Promise<T>) {
  queued++;
  useCartDrafts.setState({ busy: true });
  const task = serial.then(operation);
  serial = task.catch(() => undefined);
  return task.finally(() => {
    if (--queued === 0) useCartDrafts.setState({ busy: false });
  });
}
function verifyScope(scope: Scope) {
  if (!scope.store) {
    if (remoteId || sharedDestination(currentShopId) || scope.key !== "local:" + db.name) throw Error("店舗を確認してください");
    return;
  }
  const state = useShared.getState();
  if (remoteId !== scope.store || (localStorage.getItem("pos.remote") ?? sessionStorage.getItem("pos.remote")) !== scope.store ||
      localStorage.getItem("pos.session") !== scope.token ||
      state.active?.id !== scope.store || state.active.role !== scope.role)
    throw Error("店舗またはログイン状態が変更されました");
}
async function resolveScope(): Promise<Scope> {
  if (!remoteId) {
    const scope = { key: "local:" + db.name, store: null };
    verifyScope(scope);
    return scope;
  }
  const state = useShared.getState();
  const token = localStorage.getItem("pos.session"), shop = state.active;
  if (!token || shop?.id !== remoteId) throw Error("店舗を同期してください");
  const hash = await sessionHash(token);
  const [snapshot, cache] = await db.transaction("r", db.sharedSync, db.sharedCache, async () =>
    Promise.all([db.sharedSync.get("snapshot"), db.sharedCache.get("catalog")]));
  const matches = (entry?: { shop: { id: string; role: string }; tokenHash: string }) =>
    entry?.shop.id === shop.id && entry.shop.role === shop.role && entry.tokenHash === hash;
  if (state.offline) {
    if (!cache || !matches(cache)) throw Error("店舗を再同期してください");
    capturedTime(cache);
  } else if (!matches(snapshot) && !matches(cache)) throw Error("店舗を再同期してください");
  // The server-issued actor is stable across a verified re-login. A legacy
  // server without a grant falls back to the current hashed session only.
  const actor = cache && matches(cache) ? "actor:" + cache.grant.actor : "session:" + hash;
  const scope = { key: actor + ":" + shop.role, store: remoteId, role: shop.role, token };
  verifyScope(scope);
  return scope;
}
function values(draft?: CartDraft): CartValues {
  return draft ? { cart: draft.cart, discount: draft.discount, id: draft.checkoutId } : empty;
}
function install(scope: Scope, draft?: CartDraft) {
  verifyScope(scope);
  usePOS.setState(values(draft));
  useCartDrafts.setState({
    ready: true, scope: scope.key, revision: draft?.revision,
    payment: draft?.status === "committing" ? draft.payment : undefined,
  });
}
function newDraft(scope: Scope, item: CartValues, previous?: CartDraft): CartDraft {
  return {
    id: activeKey(scope.key), scope: scope.key, status: "active",
    checkoutId: item.id || crypto.randomUUID(), cart: item.cart, discount: item.discount,
    revision: crypto.randomUUID(), createdAt: previous?.createdAt ?? Date.now(), updatedAt: Date.now(),
  };
}
function checkValues(item: CartValues, allowInvalidDiscount = false) {
  if (!item.cart.length) return;
  if (new Set(item.cart.map(({p}) => p.id)).size !== item.cart.length ||
      item.cart.some(({p,q}) => !Number.isSafeInteger(q) || q <= 0 || !Number.isSafeInteger(p.price) || p.price < 0))
    throw Error("商品と数量を確認してください");
  const gross = item.cart.reduce((sum, {p,q}) => sum + p.price * q, 0);
  const discount = Number(item.discount);
  if (!Number.isSafeInteger(gross) || !Number.isSafeInteger(discount) || discount < 0 ||
      (!allowInvalidDiscount && discount > gross)) throw Error("会計金額を確認してください");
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
  return serialize(async () => {
    useCartDrafts.setState({ ready: false, scope: "", revision: undefined, payment: undefined });
    const scope = await resolveScope();
    const draft = await db.transaction("rw", db.cartDrafts, db.sales, db.pendingSales, async () => {
      verifyScope(scope);
      const row = await db.cartDrafts.get(activeKey(scope.key));
      if (row && (await db.sales.get(row.checkoutId) || await db.pendingSales.get(row.checkoutId))) {
        await db.cartDrafts.delete(row.id);
        return undefined;
      }
      return row;
    });
    install(scope, draft);
  });
}
export function mutateCartDraft(update: (current: CartValues) => CartValues) {
  return serialize(async () => {
    const scope = await resolveScope();
    const next = await db.transaction("rw", db.cartDrafts, async () => {
      const current = await currentActive(scope);
      if (current?.status === "committing") throw Error("先に会計結果を確認してください");
      const item = update(values(current));
      checkValues(item, true);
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
  for (const { p, q } of draft.cart) {
    const latest = await db.products.get(p.id);
    if (!latest || latest.deleted) throw Error(p.name + " は現在利用できません");
    if (latest.stock !== null && latest.stock < q) throw Error(latest.name + " の在庫が不足しています");
    assertTaxRateAvailable(latest.taxRate ?? 0);
    if (p.price !== latest.price || (p.taxRate ?? 0) !== (latest.taxRate ?? 0) || p.name !== latest.name)
      changes.push(p.name + "：" + p.price + "円→" + latest.price + "円（税率" + (p.taxRate ?? 0) + "%→" + (latest.taxRate ?? 0) + "%）");
    cart.push({ p: latest, q });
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
      const item = { id: target.checkoutId, cart: latest.cart, discount: latest.changes.length ? "" : target.discount };
      checkValues(item);
      if (current?.cart.length && mode === "hold") {
        checkValues(values(current));
        await db.cartDrafts.add({ ...current, id: heldKey(current.checkoutId), status: "held",
          revision: crypto.randomUUID(), updatedAt: Date.now() });
      }
      const resumed = newDraft(scope, item, target);
      await db.cartDrafts.put(resumed);
      await db.cartDrafts.delete(target.id);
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
export async function checkoutCartDraft(payment: CartPayment, execute: (draft: CartDraft, payment: CartPayment) => Promise<void>) {
  return serialize(async () => {
    const scope = await resolveScope();
    const draft = await db.transaction("rw", db.cartDrafts, db.products, async () => {
      const active = await currentActive(scope);
      if (!active?.cart.length) throw Error("カートを確認してください");
      if (active.status === "committing" && active.payment) return active;
      checkValues(values(active));
      const latest = await latestLines(active);
      if (latest.changes.length) throw Error("商品価格・税率が変更されました。カートを確認してください");
      const total = active.cart.reduce((sum, {p,q}) => sum + p.price * q, 0) - Number(active.discount);
      if (!Number.isSafeInteger(payment.paid) || payment.paid < total) throw Error("お預かり金額を確認してください");
      const next: CartDraft = { ...active, status: "committing", payment, revision: crypto.randomUUID(), updatedAt: Date.now() };
      await db.cartDrafts.put(next);
      return next;
    });
    install(scope, draft);
    try {
      await execute(draft, draft.payment!);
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
        await db.transaction("rw", db.cartDrafts, async () => {
          const current = await db.cartDrafts.get(draft.id);
          if (current?.checkoutId === draft.checkoutId) await db.cartDrafts.delete(draft.id);
        });
        install(scope);
        return;
      }
      if (!(error instanceof SharedNetworkError)) {
        const restored: CartDraft = { ...draft, status: "active", payment: undefined, revision: crypto.randomUUID() };
        await db.transaction("rw", db.cartDrafts, async () => {
          const current = await db.cartDrafts.get(draft.id);
          if (current?.revision === draft.revision) await db.cartDrafts.put(restored);
          else throw Error("別の画面でカートが更新されました。読み込み直してください");
        });
        install(scope, restored);
      }
      throw error;
    }
  });
}
