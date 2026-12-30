import type { ErrorEvent, Envelope, StackFrame, Transport } from "@sentry/core";
import version from "../version.json";

// A DSN is a public, write-only ingest address, not an API access token.
export const posSentryDsn = "https://f00ea226aa80f68b8844026682c05c78@o4511692211683328.ingest.us.sentry.io/4512671772901376";
export const posMonitoringEnabled = process.env.NEXT_PUBLIC_POS_MONITORING === "1";
export function posBrowserMonitoringEnabled() {
  return posMonitoringEnabled && typeof window !== "undefined" &&
    window.location.origin === "https://pos.neglegere.com";
}
const knownTypes = new Set([
  "Error", "TypeError", "ReferenceError", "RangeError", "SyntaxError",
  "URIError", "EvalError", "AggregateError", "QuotaExceededError",
  "UnknownError", "InvalidStateError", "VersionError", "DataError",
  "TransactionInactiveError", "PrematureCommitError", "NotReadableError", "OperationError",
  "ConstraintError", "ReadOnlyError", "DataCloneError", "AbortError",
  "NotAllowedError", "NotFoundError", "SecurityError",
]);
const knownSources = new Set(["browser", "react", "server", "handled"]);
function safeFrame(frame: StackFrame): StackFrame | undefined {
  const source = frame.filename ?? frame.abs_path;
  if (!source || source.length > 300) return;
  // Match only deployed code paths, never request URLs, user paths or query strings.
  let filename: string | undefined;
  const browser = source.match(/^(?:https:\/\/pos\.neglegere\.com)?(\/_next\/static\/chunks\/[a-zA-Z0-9_./-]+\.js)(?:[?#].*)?$/);
  const server = source.match(/(?:^|\/)(\.next\/server\/(?:chunks|app)\/[A-Za-z0-9_./-]+\.js)(?:[?#].*)?$/);
  if (browser) filename = "https://pos.neglegere.com" + browser[1];
  else if (server) filename = server[1];
  else if (/(?:^|\/)(?:worker\.js|handler\.mjs)$/.test(source)) filename = source.endsWith("worker.js") ? "worker.js" : "handler.mjs";
  if (!filename || filename.includes("..")) return;
  const position = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= 10_000_000 ? n : undefined;
  return { filename, lineno: position(frame.lineno), colno: position(frame.colno), in_app: true };
}

/** Rebuild from an allowlist. Free-form messages, URLs, request and user data,
 * identifiers, breadcrumbs, context, tags, local variables and attachments
 * never cross the network. Keep only the error class and deployed code position. */
export function sanitizePosError(event: ErrorEvent, fallback: "browser" | "server" = "browser"): ErrorEvent | null {
  if (event.type || !event.exception?.values?.length) return null;
  const values = event.exception.values.slice(-3).map(exception => {
    const type = knownTypes.has(exception.type ?? "") ? exception.type! : "Error";
    const frames = (exception.stacktrace?.frames ?? []).slice(-30).map(safeFrame).filter((frame): frame is StackFrame => !!frame);
    return {
      type,
      value: "POS " + type + " (details withheld)",
      ...(frames.length ? { stacktrace: { frames } } : {}),
    };
  });
  const tag = event.tags?.pos_source;
  const source = typeof tag === "string" && knownSources.has(tag) ? tag : fallback;
  return {
    ...(typeof event.event_id === "string" && /^[a-f0-9]{32}$/.test(event.event_id) ? { event_id: event.event_id } : {}),
    ...(typeof event.timestamp === "number" && Number.isFinite(event.timestamp) ? { timestamp: event.timestamp } : {}),
    type: undefined,
    platform: "javascript",
    level: "error",
    environment: "production",
    release: "neglegere-pos@" + version.version,
    tags: { pos_source: source },
    exception: { values },
  };
}

/** Limit repeated events in a single browser/runtime, and do not retry them
 * through application state. Sentry's organization quota is separate. */
export function makePosBeforeSend(source: "browser" | "server") {
  let start = 0;
  let count = 0;
  const seen = new Set<string>();
  return (event: ErrorEvent) => {
    const clean = sanitizePosError(event, source);
    if (!clean) return null;
    const now = Date.now();
    if (now - start >= 60_000) {
      start = now;
      count = 0;
      seen.clear();
    }
    const key = JSON.stringify([clean.tags?.pos_source, clean.exception]);
    if (count >= 5 || seen.has(key)) return null;
    seen.add(key);
    count++;
    return clean;
  };
}

/** Defense in depth: the transport accepts only strictly re-sanitized error
 * events, strips envelope metadata, and discards all non-error item types. */
export function errorOnlyTransport(transport: Transport, source: "browser" | "server"): Transport {
  return {
    send(envelope: Envelope) {
      const items = envelope[1].flatMap(([header, payload]) => {
        if (header.type !== "event" || typeof payload !== "object" || !payload) return [];
        const clean = sanitizePosError(payload as ErrorEvent, source);
        return clean ? [[{ type: "event" as const }, clean] as const] : [];
      });
      if (!items.length) return Promise.resolve({ statusCode: 200 });
      const eventId = items[0][1].event_id;
      if (!eventId) return Promise.resolve({ statusCode: 200 });
      const output: Envelope = [
        { event_id: eventId, sent_at: new Date().toISOString() },
        items.map(([header, payload]) => [header, payload]),
      ];
      return transport.send(output);
    },
    flush(timeout) { return transport.flush(timeout); },
  };
}

export const posErrorOptions = {
  dsn: posSentryDsn,
  environment: "production",
  release: "neglegere-pos@" + version.version,
  defaultIntegrations: false as const,
  sendDefaultPii: false,
  sendClientReports: false,
  tracesSampleRate: 0,
  tracePropagationTargets: [],
  enableLogs: false,
  enableMetrics: false,
  maxBreadcrumbs: 0,
  beforeSendTransaction: () => null,
  beforeSendLog: () => null,
  beforeSendMetric: () => null,
  dataCollection: {
    userInfo: false, cookies: false, httpHeaders: false, httpBodies: [],
    urlQueryParams: false, databaseQueryData: false, stackFrameVariables: false,
    frameContextLines: 0, genAI: { inputs: false, outputs: false },
    graphQL: { document: false, variables: false },
  },
};

// Normal validation errors, denied camera permissions and connectivity
// failures are business/UI states, not incidents worth reporting.
export const shouldReportHandledError = (error: unknown) =>
  error instanceof Error &&
  (["QuotaExceededError", "UnknownError", "TransactionInactiveError", "PrematureCommitError", "DataCloneError",
    "ReferenceError", "RangeError", "SyntaxError", "VersionError"].includes(error.name) ||
    (error.name === "TypeError" && !/fetch|network|load failed|connection|internet/i.test(error.message)));
