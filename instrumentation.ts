import { posMonitoringEnabled } from "./lib/pos-error-monitoring";

export async function register() {
  if (posMonitoringEnabled && process.env.NEXT_RUNTIME === "nodejs") {
    await import("./sentry.server.config");
  }
}

// Deliberately do not pass Next's request, headers, route or context to Sentry.
export async function onRequestError(error: unknown) {
  if (!posMonitoringEnabled || process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    const Sentry = await import("@sentry/nextjs");
    Sentry.captureException(error, { tags: { pos_source: "server" } });
  } catch { /* Monitoring must never disrupt a POS operation. */ }
}
