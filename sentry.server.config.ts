import * as Sentry from "@sentry/nextjs";
import type { BaseTransportOptions } from "@sentry/core";
import { errorOnlyTransport, makePosBeforeSend, posErrorOptions } from "./lib/pos-error-monitoring";

Sentry.init({
  ...posErrorOptions,
  skipOpenTelemetrySetup: true,
  beforeSend: makePosBeforeSend("server"),
  transport: (options: BaseTransportOptions) => errorOnlyTransport(Sentry.makeNodeTransport(options), "server"),
});
