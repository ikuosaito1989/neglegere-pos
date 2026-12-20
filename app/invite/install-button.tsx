"use client";

import { useEffect, useSyncExternalStore } from "react";
import { Button } from "../../components/button";

declare global {
  interface Window {
    posInstallPrompt?: Event & { prompt(): Promise<unknown> };
  }
}

const changeEvent = "posinstallpromptchange";
function subscribe(onChange: () => void) {
  window.addEventListener(changeEvent, onChange);
  return () => window.removeEventListener(changeEvent, onChange);
}

export function InstallButton() {
  const prompt = useSyncExternalStore(
    subscribe,
    () => window.posInstallPrompt,
    () => undefined,
  );
  useEffect(() => {
    if (/Android/i.test(navigator.userAgent) && process.env.NODE_ENV === "production")
      void navigator.serviceWorker?.register("/sw.js", { updateViaCache: "none" }).catch(console.warn);
  }, []);
  if (!prompt) return null;

  return (
    <Button
      type="button"
      onClick={() => {
        void prompt.prompt().catch(console.warn);
        delete window.posInstallPrompt;
        window.dispatchEvent(new Event(changeEvent));
      }}
    >
      Androidにぽすをインストール
    </Button>
  );
}
