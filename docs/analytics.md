# Google Analytics 4 (#341)

Property: ぽす stream `G-H2R27FMRFM`, production origin only, enhanced
measurement OFF. Keep Google signals, ad data sharing/personalization and
advertising integrations off. No measurement on preview/local/test runtime.
Basic consent: no Google script/network prior to consent or after rejection;
withdraw from Settings or LP at any time. Consent is browser-local (not
account/store-specific), defaults to no measurement, and withdrawal removes
the consented random analytics client identifier. No retroactive collection.

## Isolation and scope
- `lib/analytics.ts` permits only compile-time fixed event names, enforced
  again at runtime. It does not accept event parameters. Never add user,
  store, customer, sale, product, staff, amounts, input/query/QR/JAN,
  invite/authorization, arbitrary strings, raw URLs/referrers/title/UTM or
  errors. No user ID, ads, demographic personalization or business data.
- `public/analytics-frame.html` is an opaque-origin sandbox iframe
  (`allow-scripts` **without** `allow-same-origin`), hidden, referrer disabled,
  no access to the parent DOM, storage, IndexedDB, business API or authentication.
  Fixed analytics-only CSP, with a hash-pinned inline bridge; sends only explicit allowed messages with static
  surface URL/title and empty referrer. Google script never runs in the
  business origin. A random browser-local GA4 client ID is created only with
  consent; standard GA4 technical data (browser/device, IP used for location
  estimation, automatic session events where supported) may be processed.
  The consent notice explains those categories; no raw URL attribution.
- Routes outside /, /lp, /manual, /help and /local-ai stop the frame; offline drops queued
  events and removes frame. No retry or replay of offline business activity.
  The only short-lived session hint is a consented LP start click passed to
  the full-navigation app landing (10s maximum), never a URL or other data.
  Already transmitted requests cannot be recalled on withdrawal; no later
  activity is collected. Cross-tab withdrawal destroys all active frames.
- SW precache intentionally excludes `/analytics-frame.html`, Google scripts
  and collection endpoints; no analytics network requests from the SW.
- Event list comprises LP/app views, start/manual/video, committed tabs,
  product registration form open and save, beginning search (not keystrokes),
  matched/unregistered scans, completed checkout, receipt creation, label and
  report generation, AI opening and accepted question submission (never text).
  A saved checkout may be locally durable pending later sync. Standard
  `page_view` uses fixed paths and is emitted manually.
- The LP and app setting displays the consent/privacy explanation and links
  Google's privacy notice. No overlay or business action blocked.

## Testing and production release gate
`tests/analytics.spec.ts` intercepts *all* network requests, mocks the gtag
script, checks consent order, opaque origin, prohibited parent DOM/storage,
CSP, allowlist, static URLs/referrers, duplicate tabs, offline, withdrawal,
preview, direct frame and cross-tab behavior. It never contacts Google.
After deployment, only with explicit consent, use a synthetic LP visit/
manual interaction, verify GA4 Realtime/DebugView and inspect payloads for
strict privacy. Google tag behavior in opaque frames must be verified with
actual script/network; if incompatible, disable analytics rather than relaxing
the isolation. Consider a separately authorized Worker + Measurement Protocol
relay and secret (not part of this change) as alternative.

Official sources:
- https://developers.google.com/tag-platform/security/concepts/consent-mode
- https://developers.google.com/tag-platform/security/guides/consent?consentmode=basic
- https://developers.google.com/tag-platform/security/guides/csp
- https://developers.google.com/analytics/devguides/collection/ga4/reference/config
- https://developers.google.com/analytics/devguides/collection/ga4/views
- https://support.google.com/analytics/answer/6366371
- https://support.google.com/analytics/answer/6004245
