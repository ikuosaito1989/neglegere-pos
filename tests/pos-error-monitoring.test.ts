import { describe, expect, it, vi } from "vitest";
import type { ErrorEvent, Envelope, Transport } from "@sentry/core";
import { sanitizePosError, makePosBeforeSend, errorOnlyTransport, posErrorOptions, shouldReportHandledError } from "../lib/pos-error-monitoring";
const secret = "CUSTOMER-SECRET-987654321";
const dirty: ErrorEvent = {
  type: undefined,
  event_id: "a".repeat(32),
  message: secret,
  request: { url: "https://pos.neglegere.com/?token=" + secret, data: secret, headers: { authorization: secret } },
  user: { id: secret, email: secret, ip_address: secret },
  breadcrumbs: [{ message: secret, data: { name: secret } }],
  extra: { cart: secret },
  contexts: { private: { contents: secret } },
  tags: { shop: secret, pos_source: "react" },
  exception: { values: [{
    type: secret, value: secret,
    stacktrace: { frames: [
      { filename: "https://pos.neglegere.com/_next/static/chunks/deadbeef.js?token=" + secret, lineno: 1, colno: 42, function: secret, vars: { customer: secret }, context_line: secret },
      { filename: "https://attacker.example/" + secret, lineno: 3 },
      { filename: "https://pos.neglegere.com/shop/" + secret, lineno: 4 },
    ] },
  }] },
};
describe("POS monitoring privacy", () => {
  it("rebuilds exception events from an allowlist", () => {
    const clean = sanitizePosError(dirty);
    expect(clean?.exception?.values?.[0]).toEqual({
      type: "Error", value: "POS Error (details withheld)",
      stacktrace: { frames: [{ filename: "https://pos.neglegere.com/_next/static/chunks/deadbeef.js", lineno: 1, colno: 42, in_app: true }] },
    });
    expect(JSON.stringify(clean)).not.toContain(secret);
    expect(clean?.tags).toEqual({ pos_source: "react" });
    expect(clean?.request).toBeUndefined();
    expect(sanitizePosError({type: undefined, message: secret})).toBeNull();
  });
  it("deduplicates and caps error reports", () => {
    const beforeSend = makePosBeforeSend("browser");
    expect(beforeSend(dirty)).not.toBeNull();
    expect(beforeSend(dirty)).toBeNull();
    for (const type of ["TypeError", "ReferenceError", "SyntaxError", "RangeError"]) {
      expect(beforeSend({...dirty, exception:{values:[{type, value:secret}]}})).not.toBeNull();
    }
    expect(beforeSend({...dirty, exception:{values:[{type:"QuotaExceededError"}]}})).toBeNull();
  });
  it("strips the envelope and discards non-error items and attachments", async () => {
    const send = vi.fn(async () => ({ statusCode: 200 }));
    const transport: Transport = { send, flush: async () => true };
    const wrapped = errorOnlyTransport(transport, "browser");
    await wrapped.send([{ event_id: "a".repeat(32), trace: { transaction: secret } }, [
      [{type:"event"},dirty], [{type:"attachment",length:1,filename:secret},new Uint8Array([1])],
    ]] as unknown as Envelope);
    expect(send).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(send.mock.calls)).not.toContain(secret);
    expect((send.mock.calls as unknown[][])[0][0]).toMatchObject([{}, [[{type:"event"}, {tags:{pos_source:"react"}}]]]);
    await wrapped.send([{}, [[{type:"session"}, {id:secret}]]] as unknown as Envelope);
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("disables other telemetry and skips anticipated handled errors", () => {
    expect(posErrorOptions).toMatchObject({ sendDefaultPii:false, tracesSampleRate:0, enableLogs:false, enableMetrics:false, maxBreadcrumbs:0 });
    expect(shouldReportHandledError(new Error("在庫不足"))).toBe(false);
    expect(shouldReportHandledError(new TypeError("Failed to fetch"))).toBe(false);
    expect(shouldReportHandledError(new DOMException("private", "QuotaExceededError"))).toBe(true);
    expect(shouldReportHandledError(new TypeError("unexpected"))).toBe(true);
    const premature=Object.assign(new Error(secret),{name:"PrematureCommitError"});
    expect(shouldReportHandledError(premature)).toBe(true);
    const clean=sanitizePosError({...dirty,exception:{values:[{type:premature.name,value:secret}]}});
    expect(clean?.exception?.values?.[0]).toEqual({type:"PrematureCommitError",value:"POS PrematureCommitError (details withheld)"});
    expect(JSON.stringify(clean)).not.toContain(secret);
  });
});

it("pagehide/BFCache generation distinguishes navigation interruptions from connectivity failure", async () => {
  const {capturePageLifecycle,pageLifecycleEnded,isNavigationInterruption,isInterruptedNetworkRead}=await import("../lib/page-lifecycle");
  const previousWindow=Object.getOwnPropertyDescriptor(globalThis,"window");
  const previousDocument=Object.getOwnPropertyDescriptor(globalThis,"document");
  const previousNavigator=Object.getOwnPropertyDescriptor(globalThis,"navigator");
  const target=new EventTarget(),document={hidden:false};
  try{
    Object.defineProperty(globalThis,"window",{value:target,configurable:true});
    Object.defineProperty(globalThis,"document",{value:document,configurable:true});
    Object.defineProperty(globalThis,"navigator",{value:{onLine:true},configurable:true});
    const first=capturePageLifecycle();
    target.dispatchEvent(new Event("pageshow")); // initial load, not a departure
    expect(pageLifecycleEnded(first)).toBe(false);
    expect(isInterruptedNetworkRead(new TypeError("Failed to fetch"),first)).toBe(false);
    expect(isNavigationInterruption(new DOMException("aborted","AbortError"),first)).toBe(false);
    expect(isNavigationInterruption(new DOMException("Promise was rejected because the browsing context is going away","AbortError"),first)).toBe(true);
    target.dispatchEvent(new Event("pagehide"));
    target.dispatchEvent(new Event("pageshow")); // BFCache may resume before a rejection arrives
    expect(pageLifecycleEnded(first)).toBe(true);
    expect(isInterruptedNetworkRead(new TypeError("Load failed"),first)).toBe(true);
    const resumed=capturePageLifecycle();
    expect(pageLifecycleEnded(resumed)).toBe(false);
    expect(isInterruptedNetworkRead(new TypeError("Failed to fetch"),resumed)).toBe(false);
    document.hidden=true;
    expect(isInterruptedNetworkRead(new TypeError("Load failed"),resumed)).toBe(true);
    document.hidden=false;
    expect(isInterruptedNetworkRead(new TypeError("Load failed"),resumed)).toBe(false);
  }finally{
    for(const [key,descriptor] of [["window",previousWindow],["document",previousDocument],["navigator",previousNavigator]] as const){
      if(descriptor)Object.defineProperty(globalThis,key,descriptor);else Reflect.deleteProperty(globalThis,key);
    }
  }
});

import { isTransientIdbError,retryIdbRead } from "../lib/shared-recovery";
it("IndexedDBトランザクション中断だけ有限回の新規読み込みを行う",async()=>{
  const fault=new DOMException("Attempt to get count from database without an in-progress transaction","UnknownError");
  expect(isTransientIdbError(fault)).toBe(true);
  expect(isTransientIdbError({name:"DexieError",inner:fault})).toBe(true);
  expect(isTransientIdbError(new DOMException("aborted","AbortError"))).toBe(true);
  expect(isTransientIdbError(new DOMException("quota","QuotaExceededError"))).toBe(false);
  expect(isTransientIdbError(new DOMException("invalid data","DataError"))).toBe(false);
  expect(isTransientIdbError(new Error("店舗の権限がありません"))).toBe(false);
  let attempts=0;
  expect(await retryIdbRead(async()=>{if(++attempts===1)throw fault;return 42})).toBe(42);
  expect(attempts).toBe(2);
  attempts=0;
  await expect(retryIdbRead(async()=>{attempts++;throw fault;})).rejects.toBe(fault);
  expect(attempts).toBe(3);
});

it("user-facing errors preserve known business messages but never reflect raw exceptions", async () => {
  const {publicErrorMessage,maskedErrorType}=await import("../lib/public-error");
  const known=["接続・同期とログイン、店舗権限を確認してください。","接続・同期とログイン、店舗権限を確認してください。元の質問をもう一度送ってください。","回答が未保存です。再度質問できます。","同じ名前の商品が登録済みです","ログインまたは再招待が必要です","更新が競合しました。再読み込みして確認してください","CSV取込の結果が未確定です。同じCSVを選び直すと安全に確定結果を確認できます","返品受領サインの確定結果を確認できません。同じ内容で再試行してください","本日の310問に達しました。日本時間の翌日にお試しください","現在利用できません（H06）。操作マニュアルをご覧ください"];
  const localized:Record<string,string>={"接続・同期とログイン、店舗権限を確認してください。":"通信・店舗データの保存状況・ログイン状態と使える機能を確認してください。","接続・同期とログイン、店舗権限を確認してください。元の質問をもう一度送ってください。":"通信・店舗データの保存状況・ログイン状態と使える機能を確認してください。元の質問をもう一度送ってください。","更新が競合しました。再読み込みして確認してください":"別の端末で内容が変更されたため、最新の内容を確認してください。","CSV取込の結果が未確定です。同じCSVを選び直すと安全に確定結果を確認できます":"商品が登録されたか確認できません。同じファイルを選び直して結果を確認してください。"};
  for(const message of known){const display=localized[message]??message;expect(publicErrorMessage(new Error(message))).toBe(display);expect(publicErrorMessage(display)).toBe(display);}
  for(const message of Object.values(localized))expect(publicErrorMessage(message+" "+secret)).not.toContain(secret);
  const details=[
    new DOMException("Attempt to get count from database without an in-progress transaction UnknownError: "+secret,"UnknownError"),
    Error("SQL SELECT password FROM customer WHERE token="+secret),
    {"name":"Error","message":"店舗データの取得失敗 "+secret+" https://example.test/secret"},
    Error("同じ名前の商品が登録済みです "+secret),
    "現在利用できません（H90）。操作マニュアルをご覧ください",
    "本日の310問に達しました。"+secret,
    {name:secret,message:secret},
    "Error: Failed to execute transaction",
    "利用者氏名 テスト太郎",
    null,
  ];
  for(const detail of details){
    const safe=publicErrorMessage(detail,"店舗データを読み込めませんでした。もう一度読み込んでください。");
    expect(safe).toBe("店舗データを読み込めませんでした。もう一度読み込んでください。");
    expect(safe).not.toContain(secret);
  }
  expect(publicErrorMessage(Error(secret+" の在庫が不足しています"))).toBe("在庫が不足しています");
  expect(publicErrorMessage(Error(secret+" の在庫が不足しているため返品を取り消せません"))).toBe("在庫が不足しているため返品を取り消せません");
  expect(publicErrorMessage(new TypeError("Failed to fetch"))).toBe("通信状況を確認してから、もう一度お試しください。");
  expect(publicErrorMessage(new DOMException(secret,"AbortError"))).toContain("保存されたデータを読み込めませんでした");
  expect(publicErrorMessage({inner:new DOMException(secret,"QuotaExceededError")})).toContain("保存容量が不足");
  expect(maskedErrorType({name:secret})).toBe("Error");
  expect(maskedErrorType(new DOMException(secret,"UnknownError"))).toBe("UnknownError");
  expect(publicErrorMessage(Error(secret),"raw fallback "+secret)).not.toContain(secret);
});
