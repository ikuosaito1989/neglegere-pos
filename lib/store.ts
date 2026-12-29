import {isNavigationInterruption} from "./page-lifecycle";
import { create } from "zustand";
import { noteStorageFailure, type StorageDialog } from "./device-storage";
import type { Product } from "./db";
import type { CheckoutNotes } from "./checkout-notes";
import { posBrowserMonitoringEnabled, shouldReportHandledError } from "./pos-error-monitoring";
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
  if (posBrowserMonitoringEnabled() && shouldReportHandledError(e)) {
    void import("@sentry/nextjs").then(Sentry => {
      Sentry.captureException(e, { tags: { pos_source: "handled" } });
    }).catch(() => undefined);
  }
  if(noteStorageFailure(e,quotaDialog))return;
  notify(
    e instanceof Error && e.message.length < 70
      ? e.message
      : "データまたは端末の空き容量を確認してください",
  );
}
export const yen = (v: number) => "¥" + v.toLocaleString("ja-JP");
export const productPrice = (amount: number, rate?: number) =>
  yen(amount) + (rate ? " 税込" : "");
export function download(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
