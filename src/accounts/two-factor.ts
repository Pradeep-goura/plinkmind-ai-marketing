// Two-step login with an authenticator app (TOTP, RFC 6238, by the otplib library) and one-time recovery codes.
// Off until a person turns it on for their own account. Secrets are encrypted, recovery codes are only kept as
// hashes, and no code works twice.
import { createHash, randomInt } from "node:crypto";
import { and, eq, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { generateSecret, generateURI, verify } from "otplib";
import { getMainDb } from "@/db/main";
import { users, type User } from "@/db/main-schema";
import { ApiError } from "@/lib/api-error";
import { decrypt, encrypt } from "@/lib/crypto";
import { checkLimit, countHit } from "@/lib/rate-limit";
import { checkPassword } from "./passwords";

const ISSUER = "Plinkmind AI Marketing";
const RECOVERY_CODES = 10;
/** A phone's clock may be this many seconds off. */
const TOLERANCE = 30;
const TRIES = 6;
const WINDOW_MS = 15 * 60 * 1000;

const badCode = () => new ApiError(401, "That code is not right. Use the newest code in your app.", "BAD_CODE", { code: "That code is not right." });

const hashCode = (code: string) => createHash("sha256").update(`recovery:${code.toUpperCase().replace(/[^A-Z0-9]/g, "")}`).digest("hex");

function newRecoveryCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const part = () => Array.from({ length: 6 }, () => chars[randomInt(chars.length)]).join("");
  return `${part()}-${part()}`;
}

async function userOf(userId: string): Promise<User> {
  const db = await getMainDb();
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  if (!user) throw new ApiError(404, "User not found.", "NOT_FOUND");
  return user;
}

/** Checks the person's own password again before a change to their account, with a limit on wrong tries. */
export async function confirmPassword(user: User, password: string) {
  const key = `2fa-password:${user.id}`;
  checkLimit(key, TRIES, WINDOW_MS);
  if (await checkPassword(password, user.passwordHash)) return;
  countHit(key);
  throw new ApiError(400, "That password is incorrect.", "BAD_PASSWORD", { password: "That password is incorrect." });
}

/** Checks a 6-digit code and uses it up. Two requests with the same code: the database lets only one through. */
async function useAppCode(user: User, code: string): Promise<boolean> {
  if (!user.totpSecret || !/^\d{6}$/.test(code)) return false;
  let secret: string;
  try {
    secret = decrypt(user.totpSecret);
  } catch {
    // AUTH_SECRET was changed, so the saved secret cannot be read. A recovery code still works.
    return false;
  }
  const result = await verify({ secret, token: code, epochTolerance: TOLERANCE, ...(user.totpLastStep !== null ? { afterTimeStep: user.totpLastStep } : {}) });
  if (!result.valid || !("timeStep" in result)) return false;
  const step = result.timeStep;
  const db = await getMainDb();
  const used = await db.update(users).set({ totpLastStep: step }).where(and(eq(users.id, user.id), or(isNull(users.totpLastStep), lt(users.totpLastStep, step)))).returning({ id: users.id });
  return used.length === 1;
}

async function useRecoveryCode(user: User, code: string): Promise<boolean> {
  const hash = hashCode(code);
  if (!user.recoveryHashes.includes(hash)) return false;
  const db = await getMainDb();
  // `-` takes the text out of the JSON list, and only while it is still there, so each code works once.
  const used = await db.update(users).set({ recoveryHashes: sql`${users.recoveryHashes} - ${hash}::text` }).where(and(eq(users.id, user.id), sql`${users.recoveryHashes} @> ${JSON.stringify([hash])}::jsonb`)).returning({ id: users.id });
  return used.length === 1;
}

/** The second step of a login, after the password was right. Does nothing for an account without it. */
export async function checkSecondStep(user: User, code: string | undefined): Promise<void> {
  if (!user.totpEnabledAt) return;
  const given = code?.trim() ?? "";
  if (!given) throw new ApiError(401, "Enter the 6-digit code from your authenticator app.", "TWO_FACTOR_REQUIRED");
  const key = `2fa:${user.id}`;
  checkLimit(key, TRIES, WINDOW_MS);
  const digits = given.replace(/\s/g, "");
  if ((await useAppCode(user, digits)) || (await useRecoveryCode(user, given))) return;
  countHit(key);
  throw badCode();
}

export async function twoFactorState(userId: string) {
  const user = await userOf(userId);
  return { on: user.totpEnabledAt !== null, recoveryCodesLeft: user.totpEnabledAt ? user.recoveryHashes.length : 0 };
}

/** Makes a new secret to scan. It does not count until a code from the app proves that the scan worked. */
export async function startTwoFactor(userId: string, password: string): Promise<{ secret: string; uri: string }> {
  const user = await userOf(userId);
  if (user.totpEnabledAt) throw new ApiError(400, "Two-step login is already on.", "ALREADY_ON");
  await confirmPassword(user, password);
  const secret = generateSecret();
  const db = await getMainDb();
  await db.update(users).set({ totpSecret: encrypt(secret), totpLastStep: null }).where(and(eq(users.id, userId), isNull(users.totpEnabledAt)));
  return { secret, uri: generateURI({ issuer: ISSUER, label: user.email, secret }) };
}

/** Turns it on, signs every other device out, and returns the recovery codes. They are shown only this once. */
export async function confirmTwoFactor(userId: string, code: string): Promise<{ recoveryCodes: string[]; tokenVersion: number }> {
  const user = await userOf(userId);
  if (user.totpEnabledAt) throw new ApiError(400, "Two-step login is already on.", "ALREADY_ON");
  if (!user.totpSecret) throw new ApiError(400, "Start again and scan the picture first.", "NOT_STARTED");
  const key = `2fa:${user.id}`;
  checkLimit(key, TRIES, WINDOW_MS);
  if (!(await useAppCode(user, code.replace(/\s/g, "")))) {
    countHit(key);
    throw badCode();
  }
  const recoveryCodes = Array.from({ length: RECOVERY_CODES }, newRecoveryCode);
  const db = await getMainDb();
  const [row] = await db
    .update(users)
    .set({ totpEnabledAt: new Date(), recoveryHashes: recoveryCodes.map(hashCode), tokenVersion: sql`${users.tokenVersion} + 1` })
    .where(and(eq(users.id, userId), isNull(users.totpEnabledAt)))
    .returning({ tokenVersion: users.tokenVersion });
  if (!row) throw new ApiError(400, "Two-step login is already on.", "ALREADY_ON");
  return { recoveryCodes, tokenVersion: row.tokenVersion };
}

const OFF = { totpSecret: null, totpEnabledAt: null, totpLastStep: null, recoveryHashes: [] as string[] };

/** Turns it off. Needs the password and a code, so a borrowed open browser is not enough. */
export async function stopTwoFactor(userId: string, password: string, code: string): Promise<void> {
  const user = await userOf(userId);
  if (!user.totpEnabledAt) return;
  await confirmPassword(user, password);
  await checkSecondStep(user, code || "-");
  const db = await getMainDb();
  await db.update(users).set(OFF).where(eq(users.id, userId));
}

/** For someone who lost their phone and their recovery codes. Signs them out everywhere. */
export async function removeTwoFactor(userId: string): Promise<boolean> {
  const db = await getMainDb();
  const rows = await db.update(users).set({ ...OFF, tokenVersion: sql`${users.tokenVersion} + 1` }).where(and(eq(users.id, userId), isNotNull(users.totpEnabledAt))).returning({ id: users.id });
  return rows.length === 1;
}
