import {assertShopName,shopNameStorageLimit} from "./shop-name";
import {authorizedReload} from "./unsaved-drafts";
import {storeProfile,type StoreProfile} from "./store-profile-model";
import { z } from "zod";

const legacyPrefix = "neglegere-pos:shop:";
const selection = "neglegere-pos:active";
const initial = { id: "default", name: "店舗1" };
export const shop = z.object({
  id: z.union([z.literal("default"), z.uuid()]),
  name: z.string().trim().min(1).max(shopNameStorageLimit),
  profile:storeProfile.optional(),
});
export type Shop = z.infer<typeof shop>;

const registryKey = "neglegere-pos:registry";
const registrySchema = z.object({
  generation: z.uuid(),
  stores: shop.array().min(1),
  active: z.string(),
});
const registry =
  typeof window === "undefined"
    ? undefined
    : registrySchema.safeParse(
        JSON.parse(localStorage.getItem(registryKey) ?? "null"),
      ).data;
const prefix = registry
  ? legacyPrefix + registry.generation + ":"
  : legacyPrefix;
const activeKey = registry ? selection + ":" + registry.generation : selection;
export const shopGeneration = registry?.generation;
export function publishShops(
  generation: string,
  stores: Shop[],
  active: string,
) {
  localStorage.setItem(
    registryKey,
    JSON.stringify(registrySchema.parse({ generation, stores, active })),
  );
}

const deletedKey = (id: string) => prefix + "deleted:" + id;

export function shops() {
  const list = new Map<string, Shop>(
    (registry?.stores ?? [initial]).map((item) => [item.id, item]),
  );
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(prefix)) continue;
    const item = shop.safeParse(JSON.parse(localStorage.getItem(key)!)).data;
    if (item && key === prefix + item.id) list.set(item.id, item);
  }
  return Array.from(list.values()).filter((item) => !localStorage.getItem(deletedKey(item.id)));
}

// Pin the database to this page so another tab cannot redirect a checkout.
export const currentShopId =
  typeof window === "undefined"
    ? initial.id
    : selectedShopId();

function selectedShopId() {
  const items = shops();
  const selected = localStorage.getItem(activeKey) ?? registry?.active;
  return items.find((item) => item.id === selected)?.id ?? items[0]?.id ?? initial.id;
}

// A destructive confirmation must not survive a store switch or restore in another tab.
export function localShopSelectionStamp() {
  return JSON.stringify([
    localStorage.getItem(registryKey),
    localStorage.getItem(activeKey),
    localStorage.getItem(deletedKey(currentShopId)),
    localStorage.getItem(archiveKey(currentShopId)),
  ]);
}

// Preserve v1.5.0 source keys. A restore creates a new generation.
export const sourceKey = (id: string) =>
  "pos.source." + shopGeneration + "." + id;
export const archiveKey = (id: string) =>
  "pos.archived." + shopGeneration + "." + id;
export function sharedDestination(id: string) {
  return typeof window === "undefined"
    ? null
    : localStorage.getItem(archiveKey(id));
}
export function localShops() {
  return shops().filter((s) => !sharedDestination(s.id));
}
export function saveShop(name: string, id: string = crypto.randomUUID(),profile?:StoreProfile) {
  const prior=shops().find(s=>s.id===id);
  const item = shop.parse({ ...prior, name:assertShopName(name,prior?.name), id, ...(profile===undefined?{}:{profile}) });
  if (
    shops().some(
      (other) =>
        other.id !== id &&
        other.name.normalize("NFKC") === item.name.normalize("NFKC"),
    )
  )
    throw Error("同じ店舗名が登録済みです");
  localStorage.setItem(prefix + id, JSON.stringify(item));
  window.dispatchEvent(new Event("pos:shop-profile-changed"));
  return item;
}
export function clearSharedSelection() {
  localStorage.setItem("pos.remote", "");
  sessionStorage.removeItem("pos.remote");
}
export function switchShop(id: string) {
  if (!localShops().some((item) => item.id === id))
    throw Error("店舗が見つかりません");
  clearSharedSelection();
  localStorage.setItem(activeKey, id);
  authorizedReload(true);
}


export function removeShop(id: string) {
  // Registry entries and the original default store need a persistent deletion marker.
  localStorage.setItem(deletedKey(id), "1");
  localStorage.removeItem(prefix + id);
  localStorage.removeItem(sourceKey(id));
  localStorage.removeItem(archiveKey(id));

  const next = localShops()[0];
  if (next) return next.id;
  let number = 1;
  const names = new Set(shops().map((item) => item.name.normalize("NFKC")));
  while (names.has("店舗" + number)) number++;
  return saveShop("店舗" + number).id;
}
