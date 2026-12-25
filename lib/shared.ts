import {
  shops,
  currentShopId,
  sourceKey,
  archiveKey,
  sharedDestination,
  clearSharedSelection,
} from "./shops";
import { create } from "zustand";
import { usePOS, notify } from "./store";
import type { db as shopDatabase, Photo } from "./db";
import {
  capturedTime,
  rejectCheckout,
  sessionHash,
  stageCheckout,
  type CheckoutPayload,
  type OfflineGrant,
} from "./shared-offline";
export type Role = "owner" | "staff" | "cashier";
export const labels = {
  owner: "管理者",
  staff: "スタッフ",
  cashier: "レジのみ",
};
export type SharedShop = {
  id: string;
  name: string;
  source?: string;
  role: Role;
};
export type Account = {
  canManageStores?: boolean;
  cashClosing?: boolean;
  productScanCodes?: boolean;
  offlineCheckout?: boolean;
  owner: boolean;
  name: string;
  stores: SharedShop[];
  members: { staff: string; role: Role; name: string; store: string }[];
  invitations: {
    id: string;
    targets: string;
    expires: number;
    consumed: number;
    revoked: number;
  }[];
};
function readSharedSelection() {
  if (typeof window === "undefined") return null;
  const saved = localStorage.getItem("pos.remote");
  if (saved !== null) return saved || null;
  const previous = sessionStorage.getItem("pos.remote");
  if (previous) localStorage.setItem("pos.remote", previous);
  return previous;
}
export const remoteId = readSharedSelection();
export const useShared = create(() => ({
  account: null as Account | null,
  archived: null as string | null,
  active: null as SharedShop | null,
  error: "",
  offline: false,
  pendingCount: 0,
  syncError: "",
}));
export async function canSwitchShared(recovery = false) {
  if (!remoteId) return true;
  const { db } = await import("./db");
  if (!navigator.onLine || useShared.getState().offline) {
    notify("再接続してから店舗を切り替えてください");
    return false;
  }
  if (await db.pendingSales.count() && !(recovery && !useShared.getState().active)) {
    notify("未同期の会計を同期してから店舗を切り替えてください");
    return false;
  }
  return true;
}
export async function selectShared(id?: string, recovery = false) {
  if (usePOS.getState().cart.length)
    return notify("会計を完了するか、カートを空にしてください");
  if (!await canSwitchShared(recovery)) return;
  if (id) {
    localStorage.removeItem("pos.pick");
    localStorage.setItem("pos.remote", id);
  } else {
    localStorage.setItem("pos.pick", "1");
    clearSharedSelection();
  }
  location.reload();
}
export class SharedNetworkError extends Error {}
async function assertOnlineMutation() {
  if (!remoteId) return;
  const { db } = await import("./db");
  if (!navigator.onLine || useShared.getState().offline)
    throw Error("通信復旧まで会計以外の操作はできません");
  if (await db.pendingSales.count())
    throw Error("未同期の会計を同期してから操作してください");
}

export async function api<T = void>(
  action: string,
  payload?: unknown,
  store = remoteId,
  timeout = 20000,
): Promise<T> {
  if (["logout", "leave", "deleteStore", "renameStore", "access", "invite", "revoke", "share", "product", "payment", "cashClosing", "cancel", "returnProducts", "cancelRefund"].includes(action))
    await assertOnlineMutation();
  if (!navigator.onLine) throw new SharedNetworkError("共有店舗に接続できませんでした");
  const token = localStorage.getItem("pos.session");
  const res = await fetch("https://neglegere.com/api/pos", {
    method: "POST",
    credentials: "omit",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: JSON.stringify({ action, payload, store: store ?? undefined }),
    signal: AbortSignal.timeout(timeout),
  }).catch(() => {
    throw new SharedNetworkError("共有店舗に接続できませんでした。通信状況をご確認ください。");
  });
  if (res.status >= 500 || res.status === 408 || res.status === 429) throw new SharedNetworkError("共有店舗に接続できませんでした。");
  const result = await res.json().catch(() => {
    throw new SharedNetworkError("共有店舗からの応答を読み取れませんでした。");
  });
  if (!result || typeof result !== "object" || localStorage.getItem("pos.session") !== token)
    throw new SharedNetworkError("共有店舗からの応答またはログイン状態を確認できませんでした");

  if (
    !res.ok &&
    action === "account" &&
    result.error === "ログインまたは再招待が必要です"
  ) {
    localStorage.removeItem("pos.session");
    useShared.setState({ account: null, active: null, offline: false });
  }
  if (!res.ok) throw Error(result.error || "共有に失敗しました");
  if (result.token) localStorage.setItem("pos.session", result.token);
  return result;
}
type ProductImageRef = Omit<Photo, "src">;

async function syncProductImages(
  db: typeof shopDatabase,
  references: ProductImageRef[],
) {
  const expected = new Map(
    references.map((reference) => [reference.id, reference]),
  );
  const stale = (photo: Photo, reference = expected.get(photo.id)) =>
    !reference ||
    photo.updatedAt !== reference.updatedAt ||
    photo.createdAt !== reference.createdAt;
  const cached = await db.productImages.toArray();
  const cachedById = new Map(cached.map((photo) => [photo.id, photo]));
  const needsDownload = references.filter((reference) => {
    const photo = cachedById.get(reference.id);
    return !photo || stale(photo, reference);
  });
  await db.productImages.bulkDelete(
    cached.filter((photo) => stale(photo)).map((photo) => photo.id),
  );
  // A photo fetch failure must not prevent use of the register. Retry on refresh.
  for (let start = 0; start < needsDownload.length; start += 4) {
    const downloads = await Promise.allSettled(
      needsDownload
        .slice(start, start + 4)
        .map((reference) =>
          api<Photo>("productImage", {
            id: reference.id,
            updatedAt: reference.updatedAt,
          }),
        ),
    );
    await db.productImages.bulkPut(
      downloads.flatMap((result) =>
        result.status === "fulfilled" ? [result.value] : [],
      ),
    );
  }
}

let serial: Promise<unknown> = Promise.resolve();
let version = 0;

export function withSharedOperation<T>(operation: () => Promise<T>) {
  const task = serial.then(async () => {
    if (remoteId && typeof navigator !== "undefined" && navigator.locks)
      return await navigator.locks.request("pos-shared-" + remoteId, operation);
    return await operation();
  });
  serial = task.catch(() => undefined);
  return task;
}

async function offlineCache(error: unknown) {
  const { db } = await import("./db");
  const token = localStorage.getItem("pos.session");
  const cache = await db.sharedCache.get("catalog");
  const pendingCount = await db.pendingSales.count();
  const message = error instanceof Error ? error.message : "共有店舗に接続できませんでした";
  if (cache && token && cache.shop.id === remoteId &&
      cache.tokenHash === await sessionHash(token)) {
    try {
      capturedTime(cache);
      useShared.setState({
        active: cache.shop,
        account: null,
        offline: true,
        pendingCount,
        error: "",
        syncError: "",
      });
      return;
    } catch {
      // A stale authorization can never enable cached checkout.
    }
  }
  useShared.setState({ active: null, account: null, offline: true, pendingCount, error: message });
}

export function sharedDisconnected() {
  if (remoteId)
    void offlineCache(new SharedNetworkError("再接続してください"))
      .catch(() => useShared.setState({ active: null, account: null, offline: true, error: "再接続してください" }));
}

type SharedRead = {
  role: Role;
  version: number;
  data: Record<string, object[]>;
  productImageRefs?: ProductImageRef[];
  offlineGrant?: OfflineGrant;
};

export function refresh() {
  return withSharedOperation(async () => {
    try {
      useShared.setState({ archived: sharedDestination(currentShopId) });
      const token = localStorage.getItem("pos.session");
      if (!token) {
        if (remoteId) throw Error("再ログインしてください");
        return;
      }
      const account = await api<Account>("account", undefined, remoteId, 10000);
      // Match pre-upgrade stores by the owner-only migration UUID, never by name.
      if (account.owner) {
        for (const local of shops()) {
          const source = localStorage.getItem(sourceKey(local.id));
          const match =
            source &&
            account.stores.find((s) => s.source === source && s.role === "owner");
          if (match && sharedDestination(local.id) !== match.id)
            localStorage.setItem(archiveKey(local.id), match.id);
        }
      }
      const archived = sharedDestination(currentShopId);
      useShared.setState({ account, archived });
      if (!remoteId && !localStorage.getItem("pos.pick") && archived &&
          account.stores.some((s) => s.id === archived)) {
        await selectShared(archived);
        return;
      }
      if (!remoteId) return;
      const active = account.stores.find((s) => s.id === remoteId);
      if (!active) throw Error("店舗の権限がありません");
      const { db } = await import("./db");
      const read = () => api<SharedRead>("read", {
        imageReferences: true,
        offlineCheckout: Boolean(account.offlineCheckout),
      }, remoteId, 10000);
      let result = await read();
      const tokenHash = await sessionHash(token);
      if (token !== localStorage.getItem("pos.session"))
        throw Error("ログイン状態が変更されました");
      const queued = await db.pendingSales.orderBy("startedAt").toArray();
      let syncError = "";
      if (queued.length) {
        if (!result.offlineGrant || queued.some((entry) =>
          entry.actor !== result.offlineGrant?.actor || entry.store !== remoteId)) {
          throw Error("未同期の会計があります。元のアカウントで再ログインしてください");
        }
        // The server checks the original store, actor, signature and UUID.
        // Old strict requests whose response was lost are idempotent here too.
        for (const entry of queued) {
          // On browsers without Web Locks, allow a concurrently running first
          // request to complete. A reload/crash is recovered after this delay.
          if (!entry.deferred && !navigator.locks &&
              Date.now() - entry.startedAt < 30000) break;
          try {
            await api("checkout", { ...entry.payload, offline: entry.offline }, remoteId);
            await db.pendingSales.delete(entry.id);
          } catch (error) {
            if (error instanceof SharedNetworkError) throw error;
            syncError = error instanceof Error ? error.message : "会計を同期できません";
            // Preserve every unacknowledged sale and retry after reconnection.
            break;
          }
        }
        if (!await db.pendingSales.count()) result = await read();
      }
      const pendingCount = await db.pendingSales.count();
      const shop = { ...active, role: result.role };
      // Never overwrite the optimistic master while durable sales are waiting.
      // The queue and its grant are independent of the refreshed store tables.
      if (!pendingCount) {
        await db.transaction("rw", db.tables, async () => {
          if (await db.pendingSales.count()) return;
          if (version !== result.version || result.role !== useShared.getState().active?.role) {
            for (const table of db.tables) {
              if (["settings", "sharedCache", "pendingSales"].includes(table.name) ||
                  (table.name === "productImages" && result.productImageRefs))
                continue;
              await table.clear();
              await table.bulkPut(result.data[table.name] ?? []);
            }
            version = result.version;
          }
          if (result.offlineGrant) {
            await db.sharedCache.put({
              id: "catalog",
              shop,
              tokenHash,
              receivedAt: Date.now(),
              grant: result.offlineGrant,
            });
          } else {
            await db.sharedCache.delete("catalog");
          }
        });
      }
      if (token !== localStorage.getItem("pos.session"))
        throw Error("ログイン状態が変更されました");
      useShared.setState({
        active: shop,
        account,
        offline: false,
        pendingCount: await db.pendingSales.count(),
        syncError,
        error: "",
      });
      if (!pendingCount && result.productImageRefs)
        await syncProductImages(db, result.productImageRefs);
    } catch (error) {
      if (remoteId) {
        if (error instanceof SharedNetworkError) {
          await offlineCache(error);
        } else {
          const { db } = await import("./db");
          await db.sharedCache.delete("catalog");
          useShared.setState({
            active: null,
            account: null,
            offline: false,
            pendingCount: await db.pendingSales.count(),
            error: error instanceof Error ? error.message : "共有店舗に接続できませんでした",
          });
        }
      }
      throw error;
    }
  });
}

export async function checkoutShared(payload: CheckoutPayload, names: Record<string, string>) {
  const { db } = await import("./db");
  const state = useShared.getState();
  if (!remoteId || !state.active) throw Error("共有店舗に接続してください");
  // A legacy server is still usable online. Never send deferred sales until
  // the new server has issued a signed catalog for this exact store/session.
  const cached = await db.sharedCache.get("catalog");
  if (!cached && !state.offline && !state.account?.offlineCheckout) {
    await mutate("checkout", payload);
    return;
  }
  // Refresh an expired grant while connected instead of blocking a new sale.
  if (navigator.onLine && !state.offline) {
    try {
      if (!cached) throw Error("カタログ更新");
      capturedTime(cached);
    } catch {
      await refresh();
    }
  }
  await withSharedOperation(async () => {
    const token = localStorage.getItem("pos.session");
    const cache = await db.sharedCache.get("catalog");
    const active = useShared.getState().active;
    if (!token || !cache || !active || cache.shop.id !== remoteId ||
        cache.shop.id !== active.id || cache.tokenHash !== await sessionHash(token))
      throw Error("再接続して商品マスタを取得してください");
    const deferred = !navigator.onLine || useShared.getState().offline;
    const { entry, created } = await stageCheckout(db, cache, payload, deferred, names);
    useShared.setState({ pendingCount: await db.pendingSales.count() });
    if (!created || deferred) return;
    try {
      // First request is strict, preserving the original online behavior.
      // The exact same UUID/payload is retained across a missing response.
      await api("checkout", payload, remoteId, 5000);
      await db.pendingSales.delete(entry.id);
    } catch (error) {
      if (error instanceof SharedNetworkError) {
        await db.pendingSales.update(entry.id, { deferred: true });
        await offlineCache(error);
      } else {
        await rejectCheckout(db, entry);
        throw error;
      }
    } finally {
      useShared.setState({ pendingCount: await db.pendingSales.count() });
    }
  }).finally(() => {
    if (navigator.onLine) void refresh().catch(() => undefined);
  });
}

export async function mutate(action: string, payload: unknown) {
  try {
    await withSharedOperation(async () => {
      if (action !== "checkout") await assertOnlineMutation();
      await api(action, payload);
    });
  } finally {
    await refresh().catch(() => notify("再接続してください"));
  }
}
