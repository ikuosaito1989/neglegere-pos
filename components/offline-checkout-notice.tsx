"use client";
import { useEffect, useState } from "react";
import { remoteId, offlineCheckoutBlocked, refresh, useShared } from "../lib/shared";
import { capturedTime, type OfflineCheckoutClock } from "../lib/shared-offline";
import { Button } from "./button";

const formatDeadline = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

/** A suspended PWA's timer may wake late. Sampling the same signed clock on
 * focus/visibility and each new payment tap prevents a stale enabled button.
 * Only changed booleans rerender the register; no periodic IndexedDB reads. */
export function useOfflineCheckoutValidity() {
  const offline = useShared(s => Boolean(remoteId && s.active?.id === remoteId && s.offline));
  const clock = useShared(s => s.offlineCheckoutClock);
  const [sampled, setSampled] = useState<{clock:OfflineCheckoutClock|undefined;blocked:boolean}>();
  useEffect(() => {
    if (!offline) return;
    const sample = () => {
      const blocked=offlineCheckoutBlocked();
      setSampled(previous=>previous?.clock===clock&&previous?.blocked===blocked?previous:{clock,blocked});
    };
    const timer = setInterval(sample, 500);
    window.addEventListener("focus", sample);
    window.addEventListener("pageshow", sample);
    document.addEventListener("visibilitychange", sample);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", sample);
      window.removeEventListener("pageshow", sample);
      document.removeEventListener("visibilitychange", sample);
    };
  }, [offline, clock]);
  let blocked = offline && (!clock || (sampled?.clock===clock&&sampled?.blocked===true));
  if (offline && clock) {
    try { capturedTime(clock); } catch { blocked = true; }
  }
  return { offline, blocked, deadline: clock?.grant.expiresAt };
}

export const expiryGuidance = "新しい代金を受け取る前に通信を戻してください。すでに受け取った代金は重ねて受け取らず、再接続後に元のカートと会計結果を確認してください。";

export function OfflineCheckoutNotice({validity}: {validity:ReturnType<typeof useOfflineCheckoutValidity>}) {
  if(!validity.offline)return null;
  const {blocked,deadline}=validity;
  if(blocked)return <section className="stack" role="alert">
    <strong>オフライン会計の有効期限が切れました</strong>
    <p>{expiryGuidance}</p>
    <Button variant="outline" onClick={()=>void refresh().catch(()=>undefined)}>再接続を確認する</Button>
  </section>;
  return <p className="muted" role="status">通信がないため会計を端末に保存します。オフライン会計の利用期限：{deadline!==undefined?formatDeadline.format(deadline):"確認中"}（日本時間）。期限を過ぎたら代金を受け取る前に再接続してください。</p>;
}
