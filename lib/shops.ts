import { z } from "zod";

const prefix = "neglegere-pos:shop:";
const selection = "neglegere-pos:active";
const initial = { id: "default", name: "店舗1" };
const shop = z.object({
  id: z.union([z.literal("default"), z.uuid()]),
  name: z.string().trim().min(1).max(40),
});
export type Shop = z.infer<typeof shop>;

export function shops() {
  const list = new Map([[initial.id, initial]]);
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(prefix)) continue;
    const item = shop.parse(JSON.parse(localStorage.getItem(key)!));
    if (key === prefix + item.id) list.set(item.id, item);
  }
  return Array.from(list.values());
}

// Pin the database to this page so another tab cannot redirect a checkout.
export const currentShopId =
  typeof window === "undefined"
    ? initial.id
    : (shops().find((item) => item.id === localStorage.getItem(selection))
        ?.id ?? initial.id);

export function saveShop(name: string, id: string = crypto.randomUUID()) {
  const item = shop.parse({ name, id });
  if (
    shops().some(
      (other) =>
        other.id !== id &&
        other.name.normalize("NFKC") === item.name.normalize("NFKC"),
    )
  )
    throw Error("同じ店舗名が登録済みです");
  localStorage.setItem(prefix + id, JSON.stringify(item));
  return item;
}
export function switchShop(id: string) {
  if (!shops().some((item) => item.id === id))
    throw Error("店舗が見つかりません");
  localStorage.setItem(selection, id);
  window.location.reload();
}
