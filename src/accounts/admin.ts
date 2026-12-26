// What the admin page shows and changes: sign-up, the list of workspaces, password resets and turning
// workspaces off. Callers check `requireAdmin()` first. Nothing here returns a password, hash, token or key.
import { randomInt } from "node:crypto";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { asc, desc, eq, sql } from "drizzle-orm";
import { getMainDb } from "@/db/main";
import { users, workspaces } from "@/db/main-schema";
import { ApiError } from "@/lib/api-error";
import { OWNER, isWorkspaceId, workspaceDir } from "@/workspace/context";
import { hashPassword } from "./passwords";
import { removeTwoFactor } from "./two-factor";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type AdminWorkspace = {
  id: string;
  name: string;
  userId: string;
  ownerName: string;
  ownerEmail: string;
  isOwner: boolean;
  createdAt: string;
  lastActiveAt: string;
  status: "active" | "disabled";
  twoFactor: boolean;
  storageBytes: number;
};

/** Bytes of all files under a folder; 0 when it does not exist. Links are not followed. */
async function folderBytes(dir: string): Promise<number> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  let total = 0;
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += await folderBytes(full);
    else if (entry.isFile()) total += await stat(full).then((s) => s.size).catch(() => 0);
  }
  return total;
}

/**
 * Disk used by a workspace's files. The owner's `data/` also holds the main database and every other workspace,
 * so only the owner's own folders count: its database, files and voice-overs.
 */
async function storageBytes(id: string): Promise<number> {
  if (id === OWNER.id) {
    const dirs = new Set([
      path.resolve(/*turbopackIgnore: true*/ process.env.STORAGE_DIR || "./data/files"),
      path.resolve(/*turbopackIgnore: true*/ "data", "voice"),
    ]);
    const dbUrl = process.env.DATABASE_URL?.trim() || "";
    if (!dbUrl) dirs.add(path.resolve(/*turbopackIgnore: true*/ process.env.PGLITE_DIR || path.join("data", "pg")));
    let total = 0;
    for (const dir of dirs) total += await folderBytes(dir);
    return total;
  }
  if (!isWorkspaceId(id)) return 0;
  return folderBytes(workspaceDir({ id, owner: false }));
}

/** Every workspace with its owner's name and email, the owner's first, then newest first. */
export async function listWorkspacesForAdmin(): Promise<AdminWorkspace[]> {
  const db = await getMainDb();
  const rows = await db
    .select({
      id: workspaces.id,
      name: workspaces.name,
      userId: users.id,
      ownerName: users.name,
      ownerEmail: users.email,
      isOwner: workspaces.isOwner,
      createdAt: workspaces.createdAt,
      lastActiveAt: workspaces.lastActiveAt,
      status: workspaces.status,
      twoFactor: sql<boolean>`${users.totpEnabledAt} is not null`,
    })
    .from(workspaces)
    .innerJoin(users, eq(users.id, workspaces.ownerUserId))
    .orderBy(desc(workspaces.isOwner), desc(workspaces.createdAt), asc(workspaces.id));
  return Promise.all(
    rows.map(async (r) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
      lastActiveAt: r.lastActiveAt.toISOString(),
      storageBytes: await storageBytes(r.id),
    })),
  );
}

/** The user an admin action names. The owner's account (the admin) is never changed here. */
async function targetUser(userId: string) {
  const notFound = new ApiError(404, "User not found.", "NOT_FOUND");
  if (!UUID.test(userId)) throw notFound;
  const db = await getMainDb();
  const [user] = await db.select({ id: users.id, isAdmin: users.isAdmin }).from(users).where(eq(users.id, userId));
  if (!user) throw notFound;
  const [ownsOwner] = await db
    .select({ id: workspaces.id })
    .from(workspaces)
    .where(sql`${workspaces.ownerUserId} = ${userId} and (${workspaces.isOwner} = true or ${workspaces.id} = ${OWNER.id})`);
  if (user.isAdmin || ownsOwner) {
    throw new ApiError(
      400,
      "The owner's account and workspace cannot be changed here. Change the owner's password with ADMIN_PASSWORD in .env.local.",
      "OWNER_PROTECTED",
    );
  }
  return user;
}

/** A random password the admin passes on, 16 letters and digits. */
function temporaryPasswordValue(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  // randomInt draws evenly over the alphabet (no modulo bias).
  return Array.from({ length: 16 }, () => chars[randomInt(chars.length)]).join("");
}

/** Sets a new temporary password and signs the user out everywhere. Returns the password once. */
export async function resetUserPassword(userId: string): Promise<{ temporaryPassword: string }> {
  await targetUser(userId);
  const temporaryPassword = temporaryPasswordValue();
  const passwordHash = await hashPassword(temporaryPassword);
  const db = await getMainDb();
  await db
    .update(users)
    .set({ passwordHash, tokenVersion: sql`${users.tokenVersion} + 1` })
    .where(eq(users.id, userId));
  return { temporaryPassword };
}

/** Turns two-step login off for a user who lost their phone and recovery codes, and signs them out everywhere. */
export async function resetUserTwoFactor(userId: string): Promise<void> {
  await targetUser(userId);
  await removeTwoFactor(userId);
}

/**
 * Turns a user's workspaces off or on. Turning off also signs them out everywhere, and the scheduler skips the
 * workspace from its next pass (it runs only turned-on workspaces).
 */
export async function setUserWorkspacesStatus(userId: string, status: "active" | "disabled"): Promise<void> {
  await targetUser(userId);
  const db = await getMainDb();
  await db.transaction(async (tx) => {
    await tx
      .update(workspaces)
      .set({ status })
      .where(sql`${workspaces.ownerUserId} = ${userId} and ${workspaces.isOwner} = false and ${workspaces.id} <> ${OWNER.id}`);
    if (status === "disabled") {
      await tx.update(users).set({ tokenVersion: sql`${users.tokenVersion} + 1` }).where(eq(users.id, userId));
    }
  });
}
