import { confirmAction } from "./confirmation-dialog";
import { useEffect, useState } from "react";
import { create } from "zustand";
import { usePOS } from "../lib/store";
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

function finish(message: string, ready = false) {
  window.clearTimeout(timeout);
  useUpdate.setState({ message, ready, checking: false, applying: false });
}

function inspect(reg: ServiceWorkerRegistration) {
  const worker = reg.installing;
  if (!worker) {
    finish(reg.waiting ? "" : "最新バージョンです", !!reg.waiting);
    return;
  }
  useUpdate.setState({ checking: true });
  function changed() {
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

async function apply() {
  if (usePOS.getState().cart.length || useUpdate.getState().applying) return;
  if (!navigator.onLine) return finish(offline, true);
  if (!registration?.waiting) return void check();
  if (
    !await confirmAction(
      "更新して画面を再読み込みします。保存していない入力内容は失われます。",
    )
  )
    return;
  useUpdate.setState({ applying: true });
  timeout = window.setTimeout(
    () =>
      finish(
        "更新できませんでした。再確認してください。",
        !!registration?.waiting,
      ),
    15000,
  );
  registration.waiting.postMessage({ type: "SKIP_WAITING" });
}

export function UpdateNotice({ settings }: { settings: boolean }) {
  const { ready, applying, message } = useUpdate();
  const busy = usePOS((s) => s.cart.length > 0);
  const [dismissed, dismiss] = useState(false);
  useEffect(() => {
    const sw = navigator.serviceWorker;
    function resume() {
      if (!document.hidden) void check();
    }
    function activated() {
      const requested = useUpdate.getState().applying;
      finish("");
      if (requested && !usePOS.getState().cart.length) window.location.reload();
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
  const busy = usePOS((s) => s.cart.length > 0);
  return (
    <div className="mt-3 grid justify-items-center gap-2">
      <Button variant="outline" disabled={checking || applying} onClick={check}>
        {checking ? "確認中…" : "アップデートを確認"}
      </Button>
      <p aria-live="polite">
        {message ||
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
