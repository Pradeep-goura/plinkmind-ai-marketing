import { defineConfig } from "@playwright/test";

const DATA = "./data/e2e";

export default defineConfig({
  testDir: "./e2e",
  timeout: 60000,
  workers: 1,
  fullyParallel: false,
  reporter: [["list"]],
  use: {
    baseURL: "http://127.0.0.1:3100",
    screenshot: "only-on-failure",
    // Optional: use a browser that is already installed.
    launchOptions: process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {},
  },
  webServer: [
    { command: "node tests/helpers/stub-llm.mjs 4010", url: "http://127.0.0.1:4010/__health", reuseExistingServer: false },
    { command: "node tests/helpers/stub-buffer.mjs 4011", url: "http://127.0.0.1:4011/__health", reuseExistingServer: false },
    { command: "node tests/helpers/stub-canva.mjs 4012", url: "http://127.0.0.1:4012/__health", reuseExistingServer: false },
    {
      // The AI provider is deliberately left unset so that the missing-key experience is tested first.
      command: `node scripts/e2e-server.mjs ${DATA} 3100`,
      url: "http://127.0.0.1:3100/login",
      reuseExistingServer: false,
      timeout: 60000,
      env: { ADMIN_EMAIL: "owner@e2e.test", ADMIN_PASSWORD: "e2e-password", MAIN_PGLITE_DIR: `${DATA}/main`, WORKSPACES_DIR: `${DATA}/workspaces`, AUTH_SECRET: "e2e-secret-value-for-tests-only-123", DATABASE_URL: "", PGLITE_DIR: `${DATA}/pg`, STORAGE_DIR: `${DATA}/files`, OUTPUT_DIR: `${DATA}/output`, VOICE_DIR: process.env.E2E_VOICE_DIR || `${DATA}/voice`, BUFFER_API_KEY: "", BUFFER_API_URL: "http://127.0.0.1:4011", BUFFER_UPLOAD_URL: "http://127.0.0.1:4011", CANVA_API_URL: "http://127.0.0.1:4012", CANVA_AUTHORIZE_URL: "http://127.0.0.1:4012/authorize", SMTP_HOST: "127.0.0.1", SMTP_PORT: "4013", SMTP_USER: "sender@example.test", SMTP_PASSWORD: "stub-mail-pass", MAIL_FROM: "", LLM_PROVIDER: "", LLM_API_KEY: "", LLM_MODEL: "", LLM_BASE_URL: "", CMO_WEBSITE: "" },
    },
  ],
});
