import { defineConfig } from "@playwright/test";
const baseURL=process.env.POS_URL||"http://localhost:3000";
export default defineConfig({
  testMatch: "**/*.spec.ts",
  timeout: 45000,
  use: {
    baseURL,
    // Normal synthetic UI/CI scenarios must not fetch ~60MB of public AI
    // assets for every fresh test context. Product-semantic.spec explicitly
    // opts into background preparation with mock or pinned local fixtures.
    storageState:{cookies:[],origins:[{origin:new URL(baseURL).origin,localStorage:[{name:"pos.manualRuri.autoDisabled",value:"1"}]}]},
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  },
  webServer: process.env.POS_URL
    ? undefined
    : { command: "npm start", port: 3000, reuseExistingServer: true },
});
