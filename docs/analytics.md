# GA4 page-view-only (#341)
Property stream G-H2R27FMRFM. The standard Google tag sends page views and
GA4's ordinary automatic technical/session data. No custom interaction events,
advertising, Google Signals, enhanced measurement, or account/store IDs.
No analytics consent popup or Settings card; terms and privacy policy explain
the scope and link to /analytics-opt-out. Previous opt-outs remain in force;
DNT/GPC, offline, preview, unsupported paths and URLs with query or fragment
do not load the tag. Japan only: /api/analytics-region returns only an
uncached boolean using Cloudflare's request country, failing closed. This
endpoint does not receive or forward an analytics event.

The standard Google script executes on the POS origin; unlike the earlier
opaque iframe it is not technically isolated from other browser storage.
Do not claim stronger isolation than this. Keep all application-generated
analytics payloads restricted to canonical public page paths/titles and
empty referrer (only approved document titles and safe initial referrers), no user, store, product, financial, input or auth values.
Google's script may collect ordinary browser/device/network data and Cookie
identifiers. Never enable automatic data collection, custom dimensions,
cross-domain linker, ad features, or user-identifying values. On withdrawal,
disable tag immediately in current document and other open POS tabs, clear
GA cookies for the hostname and preserve local refusal. No offline replay.
Do not submit actual customer or business information during tests.

References:
- https://developers.google.com/analytics/devguides/collection/ga4/views
- https://developers.google.com/tag-platform/security/guides/privacy
- https://developer.apple.com/jp/support/user-privacy-and-data-use/
