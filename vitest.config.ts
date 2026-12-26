import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: {
    include: ["tests/**/*.test.ts"],
    testTimeout: 30000,
    hookTimeout: 60000,
    pool: "forks",
    setupFiles: ["./tests/helpers/own-folder.ts", "./tests/helpers/stub-openverse.ts"],
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL || "memory://",
      AUTH_SECRET: "test-secret-for-automated-tests-only",
      STORAGE_DIR: "./data/test-files",
      OUTPUT_DIR: "./data/test-output",
      WORKSPACES_DIR: "./data/test-workspaces",
      // Code outside a workspace uses the owner's in tests only. The app never sets this.
      PM_DEFAULT_WORKSPACE: "owner",
      // Tests never reach the real internet for pictures. A test that needs one runs its own stand-in.
      OPENVERSE_URL: "http://127.0.0.1:9",
      AI_HORDE_URL: "http://127.0.0.1:9",
      PICTURE_RETRY_MS: "5",
    },
  },
});
