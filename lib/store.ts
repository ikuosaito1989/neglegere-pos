import { interactionFeedback } from "./interaction-feedback";
import { native } from "./platform";
import {isNavigationInterruption} from "./page-lifecycle";
import { create } from "zustand";
import { noteStorageFailure, type StorageDialog } from "./device-storage";
import type { Product } from "./db";
import type { CheckoutNotes } from "./checkout-notes";
import { publicErrorMessage, reportPublicError } from "./public-error";
import {recoverOperation,requiresOperationRecovery} from "./operation-recovery";
import type { DiscountMode, DiscountSpec } from "./checkout-discounts";
export type Line = { p: Product; q: number; discount?: DiscountSpec; adHoc?: true };
export const usePOS = create(() => ({
  message: "",
  cart: [] as Line[],
  discount: "",
  discountMode: "yen" as DiscountMode,
  notes: undefined as CheckoutNotes | undefined,
  id: "",
}));
export function insufficientStock(product: Product) {
  const line = usePOS.getState().cart.find((item) => item.p.id === product.id);
  return product.stock !== null && (line?.q ?? 0) >= product.stock;
}
let timer: ReturnType<typeof setTimeout>;
export function notify(message: string) {
  clearTimeout(timer);
  usePOS.setState({ message });
  timer = setTimeout(() => usePOS.setState({ message: "" }), 2600);
}
export function fail(e: unknown, quotaDialog:StorageDialog="save") {
  if(isNavigationInterruption(e))return;
  interactionFeedback("error");
  reportPublicError(e);
  if(noteStorageFailure(e,quotaDialog))return;
  if(requiresOperationRecovery(e))recoverOperation(e);
  else notify(publicErrorMessage(e));
}
export const yen = (v: number) => "¥" + v.toLocaleString("ja-JP");
export const productPrice = (amount: number, rate?: number) =>
  yen(amount) + (rate ? " 税込" : "");
export function download(blob: Blob, name: string) {
  if (native) { void native.shareFile(blob,name).catch(fail); return; }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
