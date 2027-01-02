import { defineConfig } from "@playwright/test";

const external = process.env["GAME_URL"];
const baseURL = external || "http://127.0.0.1:8790";
const executablePath = process.env["CHROMIUM"];

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 60_000,
  expect: { timeout: 8_000 },
  use: {
    baseURL,
    browserName: "chromium",
    viewport: { width: 390, height: 844 },
    launchOptions: executablePath ? { executablePath } : {},
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  ...(!external && {
    webServer: {
      command:
        "pnpm run prestart && pnpm --filter @prompt-guesser/backend-local exec tsx tests/support/browserServer.ts",
      env: { PORT: "8790", OPENAI_API_KEY: "", OPENROUTER_API_KEY: "" },
      url: baseURL + "/api/health",
    },
  }),
});
