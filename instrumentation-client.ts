import * as Sentry from "@sentry/nextjs";
import type { BaseTransportOptions } from "@sentry/core";
import { errorOnlyTransport, makePosBeforeSend, posBrowserMonitoringEnabled, posErrorOptions } from "./lib/pos-error-monitoring";

if (posBrowserMonitoringEnabled()) {
  Sentry.init({
    ...posErrorOptions,
    integrations: [Sentry.globalHandlersIntegration(), Sentry.dedupeIntegration()],
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 0,
    beforeSend: makePosBeforeSend("browser"),
    transport: (options: BaseTransportOptions) => errorOnlyTransport(Sentry.makeFetchTransport(options), "browser"),
  });
}
