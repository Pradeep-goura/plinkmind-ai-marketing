// Sign-up, login and the owner's account, kept in the main database.
// Passwords and their hashes are never logged or returned.
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, lt, sql } from "drizzle-orm";
import { getMainDb } from "@/db/main";
import { adminSettings, users, workspaces, type User, type WorkspaceRow } from "@/db/main-schema";
import { ApiError } from "@/lib/api";
import { OWNER, isWorkspaceId, type Workspace } from "@/workspace/context";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, checkPassword, hashPassword } from "./passwords";

/** A user as the rest of the app sees it: everything but the password hash. */
export type AccountUser = Omit<User, "passwordHash">;

const SIGNUP_OPEN_KEY = "signupOpen";
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** How stale `lastActiveAt` may get before a session check writes it again. */
const ACTIVE_WRITE_MS = 5 * 60 * 1000;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function publicUser(user: User): AccountUser {
  const { passwordHash: _hidden, ...rest } = user;
  return rest;
}

function isUniqueViolation(err: unknown): boolean {
  for (let e = err as { code?: string; cause?: unknown } | undefined; e; e = e.cause as typeof e) {
    if (e.code === "23505") return true;
  }
  return false;
}

function checkNewPassword(password: string) {
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new ApiError(400, `Use a password of at least ${MIN_PASSWORD_LENGTH} characters.`, "PASSWORD_TOO_SHORT");
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    throw new ApiError(400, `Use a password of at most ${MAX_PASSWORD_LENGTH} characters.`, "PASSWORD_TOO_LONG");
  }
}

export async function getSignupOpen(): Promise<boolean> {
  const db = await getMainDb();
  const [row] = await db.select().from(adminSettings).where(eq(adminSettings.key, SIGNUP_OPEN_KEY));
  return row?.value === true;
}

export async function setSignupOpen(open: boolean): Promise<void> {
  const db = await getMainDb();
  await db
    .insert(adminSettings)
    .values({ key: SIGNUP_OPEN_KEY, value: open })
    .onConflictDoUpdate({ target: adminSettings.key, set: { value: open } });
}

export async function signUp(input: { name: string; email: string; password: string; company?: string | null }): Promise<{
  user: AccountUser;
  workspace: WorkspaceRow;
}> {
  if (!(await getSignupOpen())) throw new ApiError(403, "Sign-up is closed right now.", "SIGNUP_CLOSED");
  const name = input.name.trim();
  const email = normalizeEmail(input.email);
  if (!name || name.length > 100) throw new ApiError(400, "Enter your name (up to 100 characters).", "BAD_NAME");
  if (email.length > 254 || !EMAIL.test(email)) throw new ApiError(400, "Enter a valid email address.", "BAD_EMAIL");
  checkNewPassword(input.password);
  const workspaceName = (input.company?.trim() || name).slice(0, 200);

  const db = await getMainDb();
  const [taken] = await db.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${email}`);
  if (taken) throw new ApiError(409, "An account with this email already exists.", "EMAIL_TAKEN");

  const passwordHash = await hashPassword(input.password);
  try {
    return await db.transaction(async (tx) => {
      const [user] = await tx.insert(users).values({ email, name, passwordHash }).returning();
      const [workspace] = await tx
        .insert(workspaces)
        .values({ id: randomUUID(), name: workspaceName, ownerUserId: user.id })
        .returning();
      return { user: publicUser(user), workspace };
    });
  } catch (err) {
    // Two sign-ups with the same email at the same moment: the database lets only one through.
    if (isUniqueViolation(err)) throw new ApiError(409, "An account with this email already exists.", "EMAIL_TAKEN");
    throw err;
  }
}

// Unknown emails still spend the time of one password check, so timing does not reveal who has an account.
let decoyHash: Promise<string> | undefined;

export async function logIn(email: string, password: string): Promise<{ user: AccountUser; workspace: WorkspaceRow }> {
  const bad = () => new ApiError(401, "That email or password is incorrect.", "BAD_LOGIN");
  const db = await getMainDb();
  const [user] = await db
    .select()
    .from(users)
    .where(sql`lower(${users.email}) = ${normalizeEmail(email)}`);
  if (!user || password.length > MAX_PASSWORD_LENGTH) {
    await checkPassword(password.slice(0, MAX_PASSWORD_LENGTH), await (decoyHash ??= hashPassword(randomUUID())));
    throw bad();
  }
  if (!(await checkPassword(password, user.passwordHash))) throw bad();

  const [workspace] = await db
    .select()
    .from(workspaces)
    .where(eq(workspaces.ownerUserId, user.id))
    .orderBy(desc(workspaces.isOwner), asc(workspaces.createdAt))
    .limit(1);
  if (!workspace) throw new ApiError(403, "This account has no workspace. Ask the admin for help.", "NO_WORKSPACE");
  if (workspace.status !== "active") {
    throw new ApiError(403, "This workspace has been turned off. Ask the admin for help.", "WORKSPACE_DISABLED");
  }
  const [touched] = await db.update(workspaces).set({ lastActiveAt: new Date() }).where(eq(workspaces.id, workspace.id)).returning();
  return { user: publicUser(user), workspace: touched ?? workspace };
}

/**
 * The workspace a session may use, or null when the session no longer counts: the user or workspace is gone,
 * the workspace is turned off or belongs to someone else, or the password was reset since (token version).
 */
export async function workspaceForSession(userId: string, workspaceId: string, tokenVersion: number): Promise<Workspace | null> {
  if (!UUID.test(userId) || !(workspaceId === OWNER.id || isWorkspaceId(workspaceId)) || !Number.isInteger(tokenVersion)) return null;
  const db = await getMainDb();
  const [row] = await db
    .select({ isOwner: workspaces.isOwner, lastActiveAt: workspaces.lastActiveAt })
    .from(workspaces)
    .innerJoin(users, eq(users.id, workspaces.ownerUserId))
    .where(
      and(
        eq(workspaces.id, workspaceId),
        eq(users.id, userId),
        eq(users.tokenVersion, tokenVersion),
        eq(workspaces.status, "active"),
      ),
    );
  if (!row) return null;
  // The owner's workspace is the one with id "owner"; nothing else gets the owner's data.
  if (row.isOwner !== (workspaceId === OWNER.id)) return null;
  const now = Date.now();
  if (now - row.lastActiveAt.getTime() > ACTIVE_WRITE_MS) {
    await db
      .update(workspaces)
      .set({ lastActiveAt: new Date(now) })
      .where(and(eq(workspaces.id, workspaceId), lt(workspaces.lastActiveAt, new Date(now - ACTIVE_WRITE_MS))));
  }
  return row.isOwner ? OWNER : { id: workspaceId, owner: false };
}

let ensuring: Promise<void> | undefined;

/**
 * Creates the owner's account from ADMIN_EMAIL and ADMIN_PASSWORD the first time, marked admin and linked to the
 * existing database as workspace "owner". Does nothing once an admin exists, or when either setting is missing.
 */
export function ensureOwnerAccount(): Promise<void> {
  ensuring ??= createOwner().finally(() => {
    ensuring = undefined;
  });
  return ensuring;
}

async function createOwner(): Promise<void> {
  const email = normalizeEmail(process.env.ADMIN_EMAIL ?? "");
  const password = process.env.ADMIN_PASSWORD?.trim() ?? "";
  const db = await getMainDb();
  const [admin] = await db.select({ id: users.id }).from(users).where(eq(users.isAdmin, true)).limit(1);
  if (admin) return;
  if (!email || !EMAIL.test(email) || !password || password === "change-me") {
    console.warn("No owner account yet: set ADMIN_EMAIL and ADMIN_PASSWORD in .env.local, then restart the app.");
    return;
  }
  // The owner keeps today's password even if it is shorter than new accounts need.
  const passwordHash = await hashPassword(password);
  try {
    await db.transaction(async (tx) => {
      const [user] = await tx.insert(users).values({ email, name: "Owner", passwordHash, isAdmin: true }).returning();
      await tx.insert(workspaces).values({ id: OWNER.id, name: "Plinkmind", ownerUserId: user.id, isOwner: true });
    });
  } catch (err) {
    // Another app process created the owner a moment ago.
    if (isUniqueViolation(err)) return;
    throw err;
  }
}
