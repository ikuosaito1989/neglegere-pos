"use client";

import { useEffect } from "react";

// Only the explicitly versioned caches and directories created by the retired
// model download feature. Never clear origin storage, POS databases, history,
// or the service worker cache. A failed cleanup can be retried next launch.
const retiredModels = [
  "pos-local-ai-qwen35-08b-9a4c21d8f724176b0a7edaaed36303044451886e",
  "pos-local-ai-lfm25-350m-657e078c94084481950a2d555a941481f715536b",
  "pos-local-ai-qwen35-08b-gguf-c780444ba27c6b3f71a6353e1f504639e0c7ea5d",
  "pos-local-ai-qwen3-06b-gguf-806a22a434e7998d9a23f2b219608f537fac4ea4",
];

export function RetiredAiCleanup() {
  useEffect(() => {
    try {
      localStorage.removeItem("pos.localAi.mode");
      localStorage.removeItem("pos.localAi.ready");
    } catch { /* Storage permissions do not block the app. */ }
    if (globalThis.caches) {
      void caches.keys().then((names) =>
        Promise.allSettled(names.filter((name) => retiredModels.includes(name))
          .map((name) => caches.delete(name)))
      ).catch(() => undefined);
    }
    if (navigator.storage?.getDirectory) {
      void navigator.storage.getDirectory().then((root) =>
        Promise.allSettled(retiredModels.map((name) =>
          root.removeEntry(name, { recursive: true })
        ))
      ).catch(() => undefined);
    }
  }, []);
  return null;
}
