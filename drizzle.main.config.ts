import { defineConfig } from "drizzle-kit";

// The main database (users, workspaces, WhatsApp numbers, admin settings) has its own migrations.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/main-schema.ts",
  out: "./drizzle-main",
});
