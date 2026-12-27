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
  });
});
