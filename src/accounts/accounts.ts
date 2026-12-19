// Sign-up, login and the owner's account, kept in the main database.
// Passwords and their hashes are never logged or returned.
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gte, lt, ne, sql } from "drizzle-orm";
import { getMainDb } from "@/db/main";
import { adminSettings, users, workspaces, type User, type WorkspaceRow } from "@/db/main-schema";
import { ApiError } from "@/lib/api";
import { safeEqual } from "@/lib/crypto";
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

/** True when these are the owner's login details from `.env.local` (ADMIN_EMAIL and ADMIN_PASSWORD). */
function isOwnerFromEnv(email: string, password: string): boolean {
  const ownerEmail = normalizeEmail(process.env.ADMIN_EMAIL ?? "");
  const ownerPassword = process.env.ADMIN_PASSWORD?.trim() ?? "";
  if (!ownerEmail || !ownerPassword || ownerPassword === "change-me") return false;
  return normalizeEmail(email) === ownerEmail && safeEqual(password, ownerPassword);
}

/**
 * Logs in like `logIn`, and also always lets the owner in with ADMIN_EMAIL and the current ADMIN_PASSWORD,
 * so changing either in `.env.local` never locks the owner out. That login stores the new password's hash
 * (and the new email) on the owner's account, so the account matches `.env.local` again.
 */
export async function logInAccount(email: string, password: string): Promise<{ user: AccountUser; workspace: WorkspaceRow }> {
  try {
    return await logIn(email, password);
  } catch (err) {
    if (!(err instanceof ApiError) || err.code !== "BAD_LOGIN" || !isOwnerFromEnv(email, password)) throw err;
  }
  await ensureOwnerAccount();
  const db = await getMainDb();
  const [owner] = await db
    .select({ userId: workspaces.ownerUserId })
    .from(workspaces)
    .where(eq(workspaces.id, OWNER.id));
  if (!owner) throw new ApiError(401, "That email or password is incorrect.", "BAD_LOGIN");
  const ownerEmail = normalizeEmail(email);
  const [other] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(sql`lower(${users.email}) = ${ownerEmail}`, ne(users.id, owner.userId)));
  // ADMIN_EMAIL now names somebody else's account: leave both alone.
  if (other) throw new ApiError(401, "That email or password is incorrect.", "BAD_LOGIN");
  await db
    .update(users)
    .set({ email: ownerEmail, passwordHash: await hashPassword(password.trim()) })
    .where(eq(users.id, owner.userId));
  return logIn(email, password.trim());
}

/** Who is logged in and where, for the menu: never the password hash. */
export async function accountSummary(userId: string, workspaceId: string): Promise<{
  name: string;
  email: string;
  isAdmin: boolean;
  workspace: { name: string; owner: boolean };
} | null> {
  if (!UUID.test(userId)) return null;
  const db = await getMainDb();
  const [row] = await db
    .select({ name: users.name, email: users.email, isAdmin: users.isAdmin, workspaceName: workspaces.name, isOwner: workspaces.isOwner })
    .from(users)
    .innerJoin(workspaces, eq(workspaces.ownerUserId, users.id))
    .where(and(eq(users.id, userId), eq(workspaces.id, workspaceId)));
  if (!row) return null;
  return { name: row.name, email: row.email, isAdmin: row.isAdmin, workspace: { name: row.workspaceName, owner: row.isOwner } };
}

/** True once the owner's account exists (made from ADMIN_EMAIL and ADMIN_PASSWORD). */
export async function ownerAccountExists(): Promise<boolean> {
  const db = await getMainDb();
  const [row] = await db.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, OWNER.id));
  return Boolean(row);
}

/** True when this user is the server's admin. */
export async function isAdminUser(userId: string): Promise<boolean> {
  if (!UUID.test(userId)) return false;
  const db = await getMainDb();
  const [row] = await db.select({ isAdmin: users.isAdmin }).from(users).where(eq(users.id, userId));
  return row?.isAdmin === true;
}

/**
 * The workspace a session may use, or null when the session no longer counts: the user or workspace is gone,
 * the workspace is turned off or belongs to someone else, or the password was reset since (token version).
 */
export async function workspaceForSession(userId: string, workspaceId: string, tokenVersion: number): Promise<Workspace | null> {
  if (!UUID.test(userId) || !(workspaceId === OWNER.id || isWorkspaceId(workspaceId)) || !Number.isInteger(tokenVersion)) return null;
  const db = await getMainDb();
  const [row] = await db
    .select({ isOwner: workspaces.isOwner, name: workspaces.name, lastActiveAt: workspaces.lastActiveAt })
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
  return row.isOwner ? OWNER : { id: workspaceId, owner: false, name: row.name };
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

/** Background work skips workspaces nobody has used for this long. */
const ACTIVE_DAYS = 30;

/**
 * The workspaces background work runs for: the owner's first, then every turned-on workspace used in the last
 * 30 days, oldest first.
 */
export async function activeWorkspaces(): Promise<Workspace[]> {
  const db = await getMainDb();
  const rows = await db
    .select({ id: workspaces.id, name: workspaces.name })
    .from(workspaces)
    .where(
      and(
        eq(workspaces.status, "active"),
        eq(workspaces.isOwner, false),
        gte(workspaces.lastActiveAt, new Date(Date.now() - ACTIVE_DAYS * 86400000)),
      ),
    )
    .orderBy(asc(workspaces.createdAt));
  return [OWNER, ...rows.filter((r) => isWorkspaceId(r.id)).map((r): Workspace => ({ id: r.id, owner: false, name: r.name }))];
}

/**
 * A turned-on workspace by id, for public links and webhooks that name one. The owner's workspace is always found,
 * even before its account exists.
 */
export async function workspaceById(id: string): Promise<Workspace | null> {
  if (id === OWNER.id) return OWNER;
  if (!isWorkspaceId(id)) return null;
  const db = await getMainDb();
  const [row] = await db
    .select({ name: workspaces.name, isOwner: workspaces.isOwner })
    .from(workspaces)
    .where(and(eq(workspaces.id, id), eq(workspaces.status, "active")));
  if (!row || row.isOwner) return null;
  return { id, owner: false, name: row.name };
}
