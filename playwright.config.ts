import { defineConfig } from "@playwright/test";
export default defineConfig({
  testMatch: "**/*.spec.ts",
  timeout: 45000,
  use: {
    baseURL: process.env.POS_URL || "http://localhost:3000",
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  },
  webServer: process.env.POS_URL
    ? undefined
    : { command: "npm start", port: 3000, reuseExistingServer: true },
});
