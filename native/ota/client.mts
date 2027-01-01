import { Capacitor } from "@capacitor/core";
import { LiveUpdate } from "@capawesome/capacitor-live-update";
import { useLoading } from "../../lib/loading";
import { logoutBlocked } from "../../lib/logout-state";
import { useShared } from "../../lib/shared";
import {
  hasProtectedRows,
  isRemoteDatabaseName,
} from "../../lib/shared-logout";
import { usePOS } from "../../lib/store";
import { hasUnsavedDrafts } from "../../lib/unsaved-drafts";
import { stage, type Config } from "./policy.mts";

function idle() {
  const s = useShared.getState();
  return (
    navigator.onLine &&
    document.visibilityState === "visible" &&
    !document.querySelector(
      'dialog[open],[role="dialog"],:focus:is(input,textarea,select,[contenteditable])',
    ) &&
    !logoutBlocked() &&
    !hasUnsavedDrafts() &&
    !usePOS.getState().cart.length &&
    !useLoading.getState().operations.length &&
    !s.refreshing &&
    !s.syncingInitial &&
    !s.syncProgress &&
    !s.pendingCount &&
    !s.syncError &&
    !s.offline
  );
}

async function safe() {
  if (!idle() || !indexedDB.databases) return false;
  for (const { name } of await indexedDB.databases()) {
    if (name && isRemoteDatabaseName(name) && (await hasProtectedRows(name)))
      return false;
  }
  return idle();
}

export async function startUpdates(config: Config) {
  const rendered = () =>
    document.querySelector("main[aria-label]:not([data-shop-initial])");
  if (!rendered())
    await new Promise<void>((resolve) => {
      const observer = new MutationObserver(() => {
        if (rendered()) {
          observer.disconnect();
          resolve();
        }
      });
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
      });
    });
  const state = await LiveUpdate.ready();
  if (
    state.rollback ||
    (await LiveUpdate.getNextBundle()).bundleId !== state.currentBundleId
  )
    return;
  await stage(
    config,
    Capacitor.getPlatform(),
    state.currentBundleId,
    LiveUpdate,
    safe,
    localStorage,
  );
}
