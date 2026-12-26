import { db } from "./db";
import { localShopSelectionStamp } from "./shops";
import { remoteId, useShared } from "./shared";
import { isRegistrationBarcode, type ScannedCode } from "./product-code";

export type ProductRegistrationHandoff = { value: ScannedCode; scope: string };

export function productRegistrationScope() {
  if (typeof window === "undefined") return "";
  const selected = localStorage.getItem("pos.remote") ?? sessionStorage.getItem("pos.remote");
  return JSON.stringify([db.name, remoteId, selected, remoteId
    ? localStorage.getItem("pos.session") : localShopSelectionStamp()]);
}

export function canRegisterScannedProduct(state = useShared.getState()) {
  if (typeof window === "undefined") return false;
  const selected = localStorage.getItem("pos.remote") ?? sessionStorage.getItem("pos.remote");
  if ((selected || null) !== (remoteId || null)) return false;
  if (!remoteId) return !state.archived;
  const shop = state.active;
  return Boolean(navigator.onLine && localStorage.getItem("pos.session") && shop?.id === remoteId &&
    (shop.role === "owner" || shop.role === "staff") &&
    state.account?.productScanCodes === true &&
    state.account.stores.some(item => item.id === shop.id && item.role === shop.role) &&
    !state.offline && !state.pendingCount && !state.error && !state.syncError && !state.syncingInitial);
}

export function registrationHandoff(value: ScannedCode, scope = productRegistrationScope()): ProductRegistrationHandoff | undefined {
  if (!isRegistrationBarcode(value) || !scope || !canRegisterScannedProduct() || scope !== productRegistrationScope()) return;
  return { value, scope };
}

export function currentRegistrationHandoff(handoff: ProductRegistrationHandoff) {
  return Boolean(registrationHandoff(handoff.value, handoff.scope));
}

export async function registeredScanCode(code: string) {
  return Boolean(await db.products.where("scanCode").equals(code).filter(item => !item.deleted).first());
}
