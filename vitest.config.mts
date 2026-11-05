import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: {
    include: ["tests/**/*.test.ts"],
    testTimeout: 30000,
    hookTimeout: 60000,
    pool: "forks",
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL || "memory://",
      AUTH_SECRET: "test-secret-for-automated-tests-only",
      STORAGE_DIR: "./data/test-files",
    },
  },
});
