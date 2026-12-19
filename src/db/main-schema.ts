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

/** Which workspace a WhatsApp business phone number belongs to. */
export const whatsappNumbers = pgTable("whatsapp_numbers", {
  phoneNumberId: text("phone_number_id").primaryKey(),
  workspaceId: text("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" }),
});

/** Server-wide settings the admin changes, such as whether sign-up is open. */
export const adminSettings = pgTable("admin_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value"),
});

export type User = typeof users.$inferSelect;
export type WorkspaceRow = typeof workspaces.$inferSelect;
