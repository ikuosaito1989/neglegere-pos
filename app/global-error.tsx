"use client";

import { useEffect } from "react";
import * as Sentry from "@sentry/nextjs";
import { posBrowserMonitoringEnabled } from "../lib/pos-error-monitoring";
import "./style.css";

const reported = new WeakSet<Error>();
export default function GlobalError({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => {
    if (!posBrowserMonitoringEnabled() || reported.has(error)) return;
    reported.add(error);
    try { Sentry.captureException(error, { tags: { pos_source: "react" } }); }
    catch { /* Ignore telemetry failure. */ }
  }, [error]);
  return (
    <html lang="ja">
      <body>
        <main style={{ maxWidth: 480, margin: "auto", padding: 24 }}>
          <h1>画面を表示できませんでした</h1>
          <p>もう一度お試しください。保存済みのデータは削除しません。</p>
          <button type="button" onClick={reset}>もう一度試す</button>
        </main>
      </body>
    </html>
  );
}
