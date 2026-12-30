import {hasUnsavedDrafts,confirmDiscardApproval,authorizedReload} from "../lib/unsaved-drafts";
import { confirmAction } from "./confirmation-dialog";
import { useEffect, useState } from "react";
import { create } from "zustand";
import { usePOS, fail } from "../lib/store";
import { assertNoActiveCart, useCartDrafts, withCartWriteLock } from "../lib/cart-drafts";
import { db } from "../lib/db";
import { Button } from "./button";

const useUpdate = create(() => ({
  ready: false,
  checking: false,
  applying: false,
  message: "",
}));
const offline = "オフラインです。接続後にもう一度確認してください。";
const failure = "更新を確認できませんでした。もう一度お試しください。";
let registration: ServiceWorkerRegistration | undefined;
let timeout: number | undefined;
let approvedReload:(()=>boolean)|undefined;
let activationInProgress = false;
const applyFailure = "更新できませんでした。再確認してください。";

function finish(message: string, ready = false) {
  window.clearTimeout(timeout);
  approvedReload = undefined;
  useUpdate.setState({ message, ready, checking: false, applying: false });
}

function inspect(reg: ServiceWorkerRegistration) {
  if (useUpdate.getState().applying) return;
  const worker = reg.installing;
  if (!worker) {
    finish(reg.waiting ? "" : "最新バージョンです", !!reg.waiting);
    return;
  }
  useUpdate.setState({ checking: true });
  function changed() {
    if (useUpdate.getState().applying) { worker?.removeEventListener("statechange", changed); return; }
    if (worker?.state === "installed") {
      finish(reg.active ? "" : "最新バージョンです", !!reg.active);
    } else if (worker?.state === "redundant") {
      finish(failure);
    } else return;
    worker.removeEventListener("statechange", changed);
  }
  worker.addEventListener("statechange", changed);
  changed();
}

async function check() {
  const state = useUpdate.getState();
  if (state.checking || state.applying) return;
  if (!navigator.onLine) return finish(offline, state.ready);
  if (!navigator.serviceWorker || process.env.NODE_ENV !== "production")
    return finish("この環境では更新を確認できません");
  useUpdate.setState({ checking: true, message: "" });
  try {
    if (!registration) {
      registration = await navigator.serviceWorker.register("/sw.js", {
        updateViaCache: "none",
      });
      registration.onupdatefound = () => inspect(registration!);
    }
    if (!registration.installing && !registration.waiting)
      await registration.update();
    inspect(registration);
  } catch {
    finish(navigator.onLine ? failure : offline, !!registration?.waiting);
  }
}

function cartBlocksUpdate() {
  const { ready, busy, payment } = useCartDrafts.getState();
  return !ready || busy || Boolean(payment) || usePOS.getState().cart.length > 0;
}
async function apply() {
  if (cartBlocksUpdate() || useUpdate.getState().applying) return;
  if (!navigator.onLine) return finish(offline, true);
  if (!registration?.waiting) return void check();
  if (!hasUnsavedDrafts() && !await confirmAction("更新して画面を再読み込みします。保存していない入力内容は失われます。")) return;
  const approval=await confirmDiscardApproval();
  if(!approval)return;
  try { await withCartWriteLock(db.name, async () => {
  if (cartBlocksUpdate() || !registration?.waiting) return;
  await assertNoActiveCart();
  if (cartBlocksUpdate() || !approval()) return;
  approvedReload=approval;
  useUpdate.setState({ applying: true });
  timeout = window.setTimeout(
    () =>
      finish(
        applyFailure,
        !!registration?.waiting,
      ),
    15000,
  );
  registration.waiting.postMessage({ type: "SKIP_WAITING" });
  }); } catch (error) {
    finish(applyFailure, !!registration?.waiting);
    fail(error);
  }
}

export function UpdateNotice({ settings }: { settings: boolean }) {
  const { ready, applying, message } = useUpdate();
  const cartBusy = usePOS((s) => s.cart.length > 0);
  const draftBusy = useCartDrafts(s => !s.ready || s.busy || Boolean(s.payment));
  const busy = cartBusy || draftBusy;
  const [dismissed, dismiss] = useState(false);
  useEffect(() => {
    const sw = navigator.serviceWorker;
    function resume() {
      if (!document.hidden) void check();
    }
    function activated() {
      if (!useUpdate.getState().applying) { finish(""); return; }
      if (activationInProgress) return;
      const approval = approvedReload;
      const current = () => useUpdate.getState().applying && !!approval && approvedReload === approval;
      if (!current() || cartBlocksUpdate()) { finish(applyFailure, !!registration?.waiting); return; }
      activationInProgress = true;
      // Activation alone is not the end of an explicit update. Keep the
      // applying UI until the final cart/draft check and authorized reload.
      void withCartWriteLock(db.name, async () => {
        if (!current()) return;
        if (cartBlocksUpdate()) { finish(applyFailure, !!registration?.waiting); return; }
        await assertNoActiveCart();
        if (!current()) return;
        if (cartBlocksUpdate() || !approval?.()) { finish(applyFailure, !!registration?.waiting); return; }
        authorizedReload();
      }).catch(error => {
        if (current()) { finish(applyFailure, !!registration?.waiting); fail(error); }
      }).finally(() => { activationInProgress = false; });
    }
    void check();
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("pageshow", resume);
    window.addEventListener("online", resume);
    sw?.addEventListener("controllerchange", activated);
    return () => {
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pageshow", resume);
      window.removeEventListener("online", resume);
      sw?.removeEventListener("controllerchange", activated);
    };
  }, []);
  if (settings || !ready || busy || dismissed) return null;
  return (
    <aside className="update-notice" aria-live="polite">
      <b>{message || "新しいバージョンがあります"}</b>
      <div className="row">
        <Button
          variant="ghost"
          disabled={applying}
          onClick={() => dismiss(true)}
        >
          あとで
        </Button>
        <Button disabled={applying} onClick={apply}>
          {applying ? "更新中…" : "今すぐ更新"}
        </Button>
      </div>
    </aside>
  );
}

export function UpdateSettings() {
  const { ready, checking, applying, message } = useUpdate();
  const cartBusy = usePOS((s) => s.cart.length > 0);
  const draftBusy = useCartDrafts(s => !s.ready || s.busy || Boolean(s.payment));
  const busy = cartBusy || draftBusy;
  return (
    <div className="mt-3 grid justify-items-center gap-2">
      <Button variant="outline" disabled={checking || applying} onClick={check}>
        {checking ? "確認中…" : "アップデートを確認"}
      </Button>
      <p aria-live="polite">
        {applying ? "更新中…" : message ||
          (ready
            ? busy
              ? "会計終了後に更新できます"
              : "新しいバージョンがあります"
            : "")}
      </p>
      {ready && !busy && (
        <Button disabled={applying} onClick={apply}>
          {applying ? "更新中…" : "今すぐ更新"}
        </Button>
      )}
    </div>
  );
}
