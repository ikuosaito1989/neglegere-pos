"use client";

import { useEffect } from "react";
import * as Sentry from "@sentry/nextjs";
import { posBrowserMonitoringEnabled } from "../lib/pos-error-monitoring";
import { Button } from "./button";

const reported = new WeakSet<Error>();

/** Error boundaries never render exception.message, digest, URL or stack.
 * The reset action retries rendering only: no database, cart or auth changes. */
export function ErrorRecovery({error,reset}:{error:Error;reset:()=>void}) {
  useEffect(()=>{
    if(!posBrowserMonitoringEnabled()||reported.has(error))return;
    reported.add(error);
    // Existing beforeSend and error-only transport allow only masked class
    // and deployed code positions, never user/session details.
    try{Sentry.captureException(error,{tags:{pos_source:"react"}});}
    catch{/* Reporting must not prevent recovery. */}
  },[error]);
  return <main>
    <section className="stack" role="alert">
      <h1>画面を表示できませんでした</h1>
      <p>もう一度お試しください。保存済みのデータは削除しません。</p>
      <Button type="button" onClick={reset}>もう一度試す</Button>
      <Button type="button" variant="outline" onClick={()=>{if(history.length>1)history.back();else reset();}}>戻る</Button>
    </section>
  </main>;
}
