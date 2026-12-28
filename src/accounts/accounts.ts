// Sign-up, login and the owner's account, kept in the main database.
// Passwords and their hashes are never logged or returned.
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gte, lt, ne, sql } from "drizzle-orm";
import { getMainDb } from "@/db/main";
import { adminSettings, users, workspaces, type User, type WorkspaceRow } from "@/db/main-schema";
import { ApiError } from "@/lib/api-error";
import { OWNER, isWorkspaceId, type Workspace } from "@/workspace/context";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, checkPassword, hashPassword } from "./passwords";
import { checkSecondStep, removeTwoFactor } from "./two-factor";

/** A user as the rest of the app sees it: everything but the password hash and the two-step login secrets. */
export type AccountUser = Omit<User, "passwordHash" | "totpSecret" | "totpLastStep" | "recoveryHashes">;

const SIGNUP_OPEN_KEY = "signupOpen";
/** A hash of the ADMIN_PASSWORD last put on the owner's account, to notice when it is changed in `.env.local`. */
const ENV_PASSWORD_KEY = "ownerEnvPassword";
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** How stale `lastActiveAt` may get before a session check writes it again. */
const ACTIVE_WRITE_MS = 5 * 60 * 1000;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function publicUser(user: User): AccountUser {
  const { passwordHash: _hash, totpSecret: _secret, totpLastStep: _step, recoveryHashes: _codes, ...rest } = user;
  return rest;
}

function isUniqueViolation(err: unknown): boolean {
  for (let e = err as { code?: string; cause?: unknown } | undefined; e; e = e.cause as typeof e) {
    if (e.code === "23505") return true;
  }
  return false;
}

/** The rules for a new password. `field` is the form field that shows the problem. */
export function checkNewPassword(password: string, field = "password") {
  const refuse = (message: string, code: string) => new ApiError(400, message, code, { [field]: message });
  if (password.length < MIN_PASSWORD_LENGTH) throw refuse(`Use a password of at least ${MIN_PASSWORD_LENGTH} characters.`, "PASSWORD_TOO_SHORT");
  if (password.length > MAX_PASSWORD_LENGTH) throw refuse(`Use a password of at most ${MAX_PASSWORD_LENGTH} characters.`, "PASSWORD_TOO_LONG");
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
  if (!name || name.length > 100) throw new ApiError(400, "Enter your name (up to 100 characters).", "BAD_NAME", { name: "Enter your name (up to 100 characters)." });
  if (email.length > 254 || !EMAIL.test(email)) throw new ApiError(400, "Enter a valid email address.", "BAD_EMAIL", { email: "Enter a valid email address." });
  checkNewPassword(input.password);
  const workspaceName = (input.company?.trim() || name).slice(0, 200);

  const db = await getMainDb();
  const [taken] = await db.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${email}`);
  if (taken) throw new ApiError(409, "An account with this email already exists.", "EMAIL_TAKEN", { email: "An account with this email already exists." });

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
    if (isUniqueViolation(err)) throw new ApiError(409, "An account with this email already exists.", "EMAIL_TAKEN", { email: "An account with this email already exists." });
    throw err;
  }
}

/**
 * Sign-up does not ask for a company, so a new workspace carries the person's name. When its first company is known,
 * the workspace takes that name. A name someone chose is left alone.
 */
export async function nameWorkspaceAfterCompany(workspaceId: string, company: string): Promise<void> {
  if (workspaceId === OWNER.id || !company.trim()) return;
  const db = await getMainDb();
  await db
    .update(workspaces)
    .set({ name: company.trim().slice(0, 200) })
    .where(and(eq(workspaces.id, workspaceId), sql`${workspaces.name} = (select ${users.name} from ${users} where ${users.id} = ${workspaces.ownerUserId})`));
}

// Unknown emails still spend the time of one password check, so timing does not reveal who has an account.
let decoyHash: Promise<string> | undefined;

export async function logIn(email: string, password: string, code?: string): Promise<{ user: AccountUser; workspace: WorkspaceRow }> {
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
  await checkSecondStep(user, code);
  const [touched] = await db.update(workspaces).set({ lastActiveAt: new Date() }).where(eq(workspaces.id, workspace.id)).returning();
  return { user: publicUser(user), workspace: touched ?? workspace };
}

/**
 * Logs in like `logIn`, after bringing the owner's account in line with ADMIN_EMAIL and ADMIN_PASSWORD in
 * `.env.local`: changing either there never locks the owner out, and the old password stops working at once.
 */
export async function logInAccount(email: string, password: string, code?: string): Promise<{ user: AccountUser; workspace: WorkspaceRow }> {
  await ensureOwnerAccount();
  return logIn(email, password, code);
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
 * Keeps the owner's account in line with ADMIN_EMAIL and ADMIN_PASSWORD. Runs when the server starts and before
 * every login. The first time it creates the account, marked admin and linked to the existing database as workspace
 * "owner". Afterwards, when ADMIN_PASSWORD or ADMIN_EMAIL was changed there (and no other account has that email), it
 * stores the new ones and signs the owner out everywhere, so the old password and old sessions stop working. A password
 * the owner chose on the Profile page stays until ADMIN_PASSWORD itself is changed. With either setting missing it
 * changes nothing.
 */
export function ensureOwnerAccount(): Promise<void> {
  ensuring ??= syncOwner().finally(() => {
    ensuring = undefined;
  });
  return ensuring;
}

async function syncOwner(): Promise<void> {
  const email = normalizeEmail(process.env.ADMIN_EMAIL ?? "");
  const password = process.env.ADMIN_PASSWORD?.trim() ?? "";
  const complete = Boolean(email && EMAIL.test(email) && password && password !== "change-me");
  const db = await getMainDb();
  const [admin] = await db.select({ id: users.id }).from(users).where(eq(users.isAdmin, true)).limit(1);
  if (admin) {
    if (complete) await updateOwner(email, password);
    // The owner lost the phone and the recovery codes: whoever can edit this server's settings can turn it off.
    if (process.env.ADMIN_RESET_2FA?.trim() === "yes" && (await removeTwoFactor(admin.id))) {
      console.warn("Two-step login was turned off for the owner because ADMIN_RESET_2FA=yes. Remove that line now.");
    }
    return;
  }
  if (!complete) {
    console.warn("No owner account yet: set ADMIN_EMAIL and ADMIN_PASSWORD in .env.local, then restart the app.");
    return;
  }
  // The owner keeps today's password even if it is shorter than new accounts need.
  const passwordHash = await hashPassword(password);
  try {
    await db.transaction(async (tx) => {
      const [user] = await tx.insert(users).values({ email, name: "Owner", passwordHash, isAdmin: true }).returning();
      await tx.insert(workspaces).values({ id: OWNER.id, name: "Plinkmind", ownerUserId: user.id, isOwner: true });
      await rememberEnvPassword(tx, passwordHash);
    });
  } catch (err) {
    // Another app process created the owner a moment ago.
    if (isUniqueViolation(err)) return;
    throw err;
  }
}

async function rememberEnvPassword(db: Pick<Awaited<ReturnType<typeof getMainDb>>, "insert">, hash: string) {
  await db.insert(adminSettings).values({ key: ENV_PASSWORD_KEY, value: hash }).onConflictDoUpdate({ target: adminSettings.key, set: { value: hash } });
}

/** Stores a changed ADMIN_EMAIL or ADMIN_PASSWORD on the owner's account and ends the owner's older sessions. */
async function updateOwner(email: string, password: string): Promise<void> {
  const db = await getMainDb();
  const [owner] = await db
    .select({ id: users.id, email: users.email, passwordHash: users.passwordHash })
    .from(workspaces)
    .innerJoin(users, eq(users.id, workspaces.ownerUserId))
    .where(eq(workspaces.id, OWNER.id));
  if (!owner) return;
  const change: { email?: string; passwordHash?: string } = {};
  if (normalizeEmail(owner.email) !== email) {
    const [other] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(sql`lower(${users.email}) = ${email}`, ne(users.id, owner.id)));
    // ADMIN_EMAIL now names somebody else's account: the owner keeps the old email.
    if (other) console.warn("ADMIN_EMAIL belongs to another account, so the owner's email was not changed.");
    else change.email = email;
  }
  // Compared with the ADMIN_PASSWORD used last, not with the account's password, which the owner may have changed in the
  // app. Before the first note of it, the account's password is the one ADMIN_PASSWORD set.
  const [note] = await db.select().from(adminSettings).where(eq(adminSettings.key, ENV_PASSWORD_KEY));
  const last = typeof note?.value === "string" ? note.value : null;
  if (!(await checkPassword(password, last ?? owner.passwordHash))) change.passwordHash = await hashPassword(password);
  const store = (set: typeof change) =>
    db.transaction(async (tx) => {
      if (set.email || set.passwordHash) await tx.update(users).set({ ...set, tokenVersion: sql`${users.tokenVersion} + 1` }).where(eq(users.id, owner.id));
      if (set.passwordHash || !last) await rememberEnvPassword(tx, set.passwordHash ?? owner.passwordHash);
    });
  if (!change.email && !change.passwordHash && last) return;
  try {
    await store(change);
  } catch (err) {
    // Another account took the email a moment ago: keep the old one, but still store the new password.
    if (!isUniqueViolation(err) || !change.passwordHash) throw err;
    await store({ passwordHash: change.passwordHash });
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
