import { defineConfig } from "@playwright/test";

const preview = process.env.TEST_BUILD === "1";
const port = preview ? 4173 : 5173;
const baseURL = "http://127.0.0.1:" + port;

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  workers: 2,
  use: {
    baseURL,
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    actionTimeout: 7000,
  },
  projects: [{name: "webkit", use: { browserName: "webkit" }}, {name: "chromium", use: { browserName: "chromium" }}],
  webServer: {
    command: `npm run ${preview ? "preview" : "dev"} -- --host 127.0.0.1 --port ${port} --strictPort`,
    url: baseURL,
    reuseExistingServer: !preview,
  },
});
