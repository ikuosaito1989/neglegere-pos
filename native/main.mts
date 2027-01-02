declare const POS_OTA: import("./ota/policy.mts").Config | null;
import {activeBackSurface,backControlEnabled,findBackControl,topOpenDialog} from "../lib/back-gesture";
import { markLocalGuidePending } from "../lib/first-guide-state";
import { App } from "@capacitor/app";
import { Browser } from "@capacitor/browser";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { installInteractionFeedback, type FeedbackKind } from "../lib/interaction-feedback";
const feedback = registerPlugin<{acknowledge(options:{kind:FeedbackKind}):Promise<void>}>("PosFeedback");
import { Keyboard } from "@capacitor/keyboard";
import { dismissActiveKeyboard } from "../lib/keyboard-dismiss";
import { createRoot } from "react-dom/client";
import { createElement as h, Fragment } from "react";
import { authorizeDevice } from "./session.mts";
import { expireExports } from "./share.mts";

import {
  productMasterLink,
  productMasterOriginalLinks,
  productMasterSources,
} from "../lib/jan-product-master";

const publicLinks = new Set([
  ...productMasterSources.map(productMasterLink),
  ...Object.values(productMasterOriginalLinks),
  "https://festive-yonath-a04e1e.netlify.app/",
]);

function externalLink(url: URL) {
  if (url.username || url.password) return false;
  if (publicLinks.has(url.href) || url.origin === "https://neglegere.com")
    return true;
  return (
    url.origin === "https://www.google.com" &&
    url.pathname === "/search" &&
    Array.from(url.searchParams).length === 1 &&
    url.searchParams.has("q") &&
    !url.hash
  );
}

// React replaces the static launch image on its first commit. Count from
// the first paint opportunity, in parallel with device and module setup.
const launchFrame = new Promise<void>((resolve) => {
  if (document.documentElement.hasAttribute("data-pos-reload")) return resolve();
  requestAnimationFrame(() => setTimeout(resolve, 450));
});

async function start() {
  if (!Capacitor.isNativePlatform()) throw Error();
  if (Capacitor.isPluginAvailable("PosFeedback")) installInteractionFeedback(kind => feedback.acknowledge({kind}));
  if (Capacitor.getPlatform() === "ios")
    document.documentElement.setAttribute("data-ios-standalone", "");
  // Only a clean app sandbox creates the initial local shop. Never change
  // the selection on upgrade, restore, invitation or shared session resume.
  try {
    if (
      !Object.keys(localStorage).some((key) => /^(pos[.:]|neglegere-pos:)/.test(key)) &&
      !sessionStorage.getItem("pos.remote") &&
      !location.hash
    ) {
      localStorage.setItem("neglegere-pos:active", "default");
      markLocalGuidePending(localStorage, "default");
    }
  } catch {
    // Optional onboarding must not block checkout.
  }
  await authorizeDevice();
  // Cold restoration is explicit; browser automatic history scroll can expose
  // a stale position after a permission or store change.
  try{if("scrollRestoration" in history)history.scrollRestoration="manual";}catch{}
  // A new WebView process never resumes AI conversations, confirmation
  // overlays, or an old router history entry. Warm resume keeps the same DOM.
  if(history.state?.posAiHelp||history.state?.posManual){
    const state={...history.state};delete state.posAiHelp;delete state.posManual;
    delete state.guideDepth;delete state.guideY;delete state.guideView;
    history.replaceState(state,"",location.href);
  }
  void expireExports().catch(() => {}); // No exports on first launch.
  await App.addListener("appStateChange", ({ isActive }) => {
    if (isActive) window.dispatchEvent(new Event("pos:native-resume"));
    else {window.dispatchEvent(new Event("pos:native-background"));window.dispatchEvent(new Event("blur"));}
  });
  if (Capacitor.getPlatform() === "android")
    await App.addListener("backButton", () => {
      if (dismissActiveKeyboard()) return;
      const dialog=topOpenDialog();
      if (dialog) {
        if (dialog.dispatchEvent(new Event("cancel", { cancelable: true }))) dialog.close();
        return;
      }
      // The live scanner is a body-level portal, not a child of main. Its
      // result-sheet Back must close that sheet before stopping the camera.
      const surface=document.querySelector<HTMLElement>("body > .scanner.active")??document.querySelector<HTMLElement>("body > main");
      if(surface&&!activeBackSurface(surface))return;
      const back=surface&&findBackControl(surface);
      if(back){if(backControlEnabled(back))back.click();}
      else void App.minimizeApp();
    });
  await Keyboard.addListener("keyboardDidShow", () => {
    window.dispatchEvent(new Event("pos:native-keyboard-show"));
    document.activeElement?.scrollIntoView({ block: "nearest" });
  });
  await Keyboard.addListener("keyboardDidHide", () => {
    window.dispatchEvent(new Event("pos:native-keyboard-hide"));
  });
  window.addEventListener("pos:hide-native-keyboard", () => {
    void Keyboard.hide().catch(() => {});
  });
  document.addEventListener("click", (event) => {
    const link =
      event.target instanceof Element && event.target.closest("a[href]");
    if (!(link instanceof HTMLAnchorElement) || event.defaultPrevented) return;
    const url = new URL(link.href);
    if (url.protocol === location.protocol && url.host === location.host) {
      if (
        !["/manual", "/help", "/local-ai", "/ruri-license.txt"].includes(
          url.pathname,
        )
      )
        return;
      event.preventDefault();
      void Browser.open({ url: "https://pos.neglegere.com" + url.pathname });
    } else {
      event.preventDefault();
      if (externalLink(url)) void Browser.open({ url: url.href });
    }
  });
  const [{ default: POS }, { LogoutGate }, { ConfirmationDialog }] =
    await Promise.all([
      import("../app/page"),
      import("../components/logout-gate"),
      import("../components/confirmation-dialog"),
      launchFrame,
    ]);
  createRoot(document.body).render(
    h(
      Fragment,
      null,
      h(LogoutGate, {
        children: [
          h(POS, { key: "pos" }),
          h(ConfirmationDialog, { key: "confirm" }),
        ],
      }),
    ),
  );
}
if (POS_OTA) void import("./ota/client.mts").then(m => m.startUpdates(POS_OTA)).catch(() => {});
void start().catch(() => {
  document.body.textContent =
    "起動できませんでした。端末のロックを解除して、もう一度お試しください。";
  const retry = document.createElement("button");
  retry.textContent = "再試行";
  retry.onclick = () => location.reload();
  document.body.append(retry);
});
