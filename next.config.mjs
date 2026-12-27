const config = {
  output: "standalone",
  devIndicators: false,
  env: { NEXT_PUBLIC_POS_MONITORING: process.env.POS_MONITORING === "1" ? "1" : "0" },
  turbopack: { resolveAlias: {
    "@sentry/server-utils/orchestrion/webpack": "./lib/sentry-orchestrion-webpack-noop.ts",
  } },
};
export default config;
