import { currentShopId, localShopSelectionStamp, sharedDestination } from "./shops";
import { remoteId, useShared } from "./shared";

export type RefundScope =
  | { store: string; token: string; role: "owner" }
  | { store: null; stamp: string };

export function captureRefundScope(): RefundScope {
  if (remoteId) {
    const state = useShared.getState(), token = localStorage.getItem("pos.session");
    if (!token || state.active?.id !== remoteId || state.active.role !== "owner") throw Error("管理者でログインしてください");
    return {store:remoteId,token,role:"owner"};
  }
  if (sharedDestination(currentShopId)) throw Error("共有店舗で操作してください");
  return {store:null,stamp:localShopSelectionStamp()};
}
export function refundScopeCurrent(scope: RefundScope) {
  if (scope.store !== null) {
    const state = useShared.getState();
    return remoteId === scope.store &&
      (localStorage.getItem("pos.remote") ?? sessionStorage.getItem("pos.remote")) === scope.store &&
      localStorage.getItem("pos.session") === scope.token && state.active?.id === scope.store && state.active.role === scope.role &&
      navigator.onLine && !state.offline && !state.pendingCount && !state.error;
  }
  return !remoteId && !localStorage.getItem("pos.remote") && !sharedDestination(currentShopId) && scope.stamp === localShopSelectionStamp();
}
export function assertRefundScope(scope: RefundScope) {
  if (!refundScopeCurrent(scope)) throw Error("店舗またはログイン状態が変更されました。返品内容を確認し直してください");
}
export function canUseRefundSignature() {
  if (!navigator.onLine) return false;
  const state = useShared.getState();
  return !remoteId ? !sharedDestination(currentShopId) :
    state.active?.role === "owner" && state.active.id === remoteId && !!state.account?.refundSignatures && !state.offline && !state.pendingCount && !state.error;
}
