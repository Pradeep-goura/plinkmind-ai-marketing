// The main database: who can log in, and which workspace each person owns.
// Each workspace's own data stays in its own database (src/db/schema.ts).
import { sql } from "drizzle-orm";
import { boolean, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Stored trimmed and lower-cased, so the same address in other letter cases is the same person.
    email: text("email").notNull(),
    name: text("name").notNull(),
    passwordHash: text("password_hash").notNull(),
    isAdmin: boolean("is_admin").notNull().default(false),
    // Raised when the password is reset, so older sessions stop working.
    tokenVersion: integer("token_version").notNull().default(0),
    // Two-step login. The secret is encrypted; it counts only once `totpEnabledAt` is set.
    totpSecret: text("totp_secret"),
    totpEnabledAt: timestamp("totp_enabled_at", { withTimezone: true }),
    // The time step of the last code used, so the same code never works twice.
    totpLastStep: integer("totp_last_step"),
    // Hashes of the one-time recovery codes that are left.
    recoveryHashes: jsonb("recovery_hashes").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("users_email_lower_idx").on(sql`lower(${t.email})`)],
);

export const workspaces = pgTable(
  "workspaces",
  {
    // A uuid, or "owner" for the owner's workspace (today's data).
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    ownerUserId: uuid("owner_user_id")
      .notNull()
      .references(() => users.id),
    isOwner: boolean("is_owner").notNull().default(false),
    status: text("status", { enum: ["active", "disabled"] }).notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastActiveAt: timestamp("last_active_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("workspaces_owner_user_idx").on(t.ownerUserId)],
);

/** The newest code for a forgotten password, one per person. Only a keyed hash of the code is kept. */
export const passwordResets = pgTable("password_resets", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  codeHash: text("code_hash").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  // Wrong and right tries both count, before the code is compared.
  tries: integer("tries").notNull().default(0),
});

/** Which workspace a WhatsApp business phone number belongs to. */
export const whatsappNumbers = pgTable("whatsapp_numbers", {
  phoneNumberId: text("phone_number_id").primaryKey(),
  workspaceId: text("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" }),
}, (t) => [index("whatsapp_numbers_workspace_idx").on(t.workspaceId)]);

/** Server-wide notes, such as which ADMIN_PASSWORD was used last. */
export const adminSettings = pgTable("admin_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value"),
});

export type User = typeof users.$inferSelect;
export type WorkspaceRow = typeof workspaces.$inferSelect;
