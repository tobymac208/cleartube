import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";

const PORT = 4173;
const BASE_URL = `http://localhost:${PORT}`;
const DB = join(tmpdir(), `cleartube-e2e-${process.pid}.db`);

/**
 * End-to-end tests against the production build: the API serves the built web
 * app, as in the Docker image. Run `pnpm build` first. Uses demo content (no
 * YouTube key) and a fresh database every run.
 */
export default defineConfig({
  testDir: "tests",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: BASE_URL,
    timezoneId: "UTC",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `rm -f "${DB}" "${DB}-wal" "${DB}-shm" && node ../server/dist/index.js`,
    url: `${BASE_URL}/api/health`,
    reuseExistingServer: false,
    timeout: 30_000,
    env: {
      PORT: String(PORT),
      DATABASE_PATH: DB,
      APP_ORIGIN: BASE_URL,
      WEB_DIST_PATH: "../web/dist",
      YOUTUBE_API_KEY: "",
      SMTP_URL: "",
      REFRESH_INTERVAL_MINUTES: "0",
      LOG_LEVEL: "warn",
      // Keep CI independent of an external service; unit tests cover the check.
      BREACHED_PASSWORD_CHECK: "false",
    },
  },
});
