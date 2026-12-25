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
}));
export function selectShared(id?: string) {
  if (usePOS.getState().cart.length)
    return notify("会計を完了するか、カートを空にしてください");
  if (id) {
    localStorage.removeItem("pos.pick");
    localStorage.setItem("pos.remote", id);
  } else {
    localStorage.setItem("pos.pick", "1");
    clearSharedSelection();
  }
  location.reload();
}
export async function api<T = void>(
  action: string,
  payload?: unknown,
  store = remoteId,
): Promise<T> {
  if (!navigator.onLine) throw Error("共有店舗はオンラインで利用してください");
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
    signal: AbortSignal.timeout(20000),
  }).catch(() => {
    throw Error("共有店舗に接続できませんでした。通信状況をご確認ください。");
  });
  const result = await res.json().catch(() => {
    throw Error("共有店舗からの応答を読み取れませんでした。");
  });
  if (
    !res.ok &&
    action === "account" &&
    result.error === "ログインまたは再招待が必要です"
  ) {
    localStorage.removeItem("pos.session");
    useShared.setState({ account: null, active: null });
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

let serial = Promise.resolve();
let version = 0;
export function refresh() {
  const task = serial.then(async () => {
    useShared.setState({ archived: sharedDestination(currentShopId) });
    if (!localStorage.getItem("pos.session")) {
      if (remoteId) throw Error("再ログインしてください");
      return;
    }
    const account = await api<Account>("account");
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
    if (
      !remoteId &&
      !localStorage.getItem("pos.pick") &&
      archived &&
      account.stores.some((s) => s.id === archived)
    ) {
      selectShared(archived);
      return;
    }
    if (!remoteId) return;
    const active = account.stores.find((s) => s.id === remoteId);
    if (!active) throw Error("店舗の権限がありません");
    const { db } = await import("./db");
    const result = await api<{
      role: Role;
      version: number;
      data: Record<string, object[]>;
      productImageRefs?: ProductImageRef[];
    }>("read", { imageReferences: true });
    if (
      version !== result.version ||
      result.role !== useShared.getState().active?.role
    ) {
      await db.transaction("rw", db.tables, async () => {
        for (const table of db.tables) {
          if (
            table.name === "settings" ||
            (table.name === "productImages" && result.productImageRefs)
          )
            continue;
          await table.clear();
          await table.bulkPut(result.data[table.name] ?? []);
        }
      });
      version = result.version;
    }
    useShared.setState({ active: { ...active, role: result.role }, error: "" });
    if (result.productImageRefs)
      await syncProductImages(db, result.productImageRefs);
  });
  serial = task.catch((e) => {
    if (remoteId) useShared.setState({ active: null, error: e.message });
  });
  return task;
}
export async function mutate(action: string, payload: unknown) {
  try {
    await api(action, payload);
  } finally {
    await refresh().catch(() => notify("再接続してください"));
  }
}
