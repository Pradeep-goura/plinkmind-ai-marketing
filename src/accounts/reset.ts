// A forgotten password: an emailed 8-digit code proves who it is, then a new password is set.
// A code rather than a link, so it works whatever address the site has today. Two-step login stays on.
import { createHmac, randomInt } from "node:crypto";
import { and, eq, gt, lt, sql } from "drizzle-orm";
import { getMainDb } from "@/db/main";
import { passwordResets, users } from "@/db/main-schema";
import { ApiError } from "@/lib/api-error";
import { getAuthSecret, safeEqual } from "@/lib/crypto";
import { captureError } from "@/lib/errors";
import { openMail } from "@/lib/mail";
import { rateLimit } from "@/lib/rate-limit";
import { checkNewPassword, ensureOwnerAccount, normalizeEmail } from "./accounts";
import { hashPassword } from "./passwords";

const MINUTES = 15;
const MAX_TRIES = 5;
const HOUR_MS = 60 * 60 * 1000;

// Keyed with the server's secret: 8 digits alone could be guessed from a plain hash in a stolen database.
function hashCode(userId: string, code: string): string {
  const secret = getAuthSecret();
  if (!secret) throw new ApiError(503, "Login is not set up. Run npm run setup, then restart the app.", "AUTH_NOT_CONFIGURED");
  return createHmac("sha256", secret).update(`password-reset:${userId}:${code}`).digest("hex");
}

/**
 * Emails a code when the address has an account. The caller answers the same either way, and the work that depends on
 * the account goes on after this returns (`sent`), so neither the answer nor its timing tells who has an account.
 */
export async function requestReset(address: string): Promise<{ sent: Promise<void> }> {
  const email = normalizeEmail(address);
  rateLimit(`reset-email:${email}`, 3, HOUR_MS);
  // Keeps one visitor from using up the mail account's daily allowance.
  rateLimit("reset-all", 60, HOUR_MS);
  const send = await openMail();
  const sent = (async () => {
    await ensureOwnerAccount();
    const db = await getMainDb();
    const [user] = await db.select({ id: users.id, email: users.email }).from(users).where(sql`lower(${users.email}) = ${email}`);
    if (!user) return;
    const code = String(randomInt(100_000_000)).padStart(8, "0");
    const row = { codeHash: hashCode(user.id, code), expiresAt: new Date(Date.now() + MINUTES * 60_000), tries: 0 };
    await db.insert(passwordResets).values({ userId: user.id, ...row }).onConflictDoUpdate({ target: passwordResets.userId, set: row });
    await send({
      to: user.email,
      subject: "Your code to set a new password",
      text: `Your code is ${code.slice(0, 4)} ${code.slice(4)}\n\nEnter it on the Forgot password page within ${MINUTES} minutes to set a new password.\n\nIf you did not ask for this, ignore this email. Your password stays the same. Never give this code to anyone.`,
    });
  })().catch((err) => {
    captureError(err, "password-reset");
  });
  return { sent };
}

/** Sets the new password when the code is right, uses the code up and signs the person out everywhere. */
export async function resetPassword(address: string, code: string, next: string): Promise<void> {
  checkNewPassword(next);
  const bad = () => new ApiError(400, "That code is wrong or too old. Check it, or ask for a new one.", "BAD_CODE", { code: "That code is wrong or too old." });
  const digits = code.replace(/\D/g, "");
  const db = await getMainDb();
  const [user] = await db.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${normalizeEmail(address)}`);
  if (!user) throw bad();
  // The try is counted first and in one step, so many requests at once cannot get extra tries.
  const [row] = await db
    .update(passwordResets)
    .set({ tries: sql`${passwordResets.tries} + 1` })
    .where(and(eq(passwordResets.userId, user.id), lt(passwordResets.tries, MAX_TRIES), gt(passwordResets.expiresAt, new Date())))
    .returning({ codeHash: passwordResets.codeHash });
  if (!row || !safeEqual(row.codeHash, hashCode(user.id, digits))) throw bad();
  const passwordHash = await hashPassword(next);
  await db.transaction(async (tx) => {
    // Only one request can use the code up.
    const used = await tx.delete(passwordResets).where(and(eq(passwordResets.userId, user.id), eq(passwordResets.codeHash, row.codeHash))).returning({ id: passwordResets.userId });
    if (!used.length) throw bad();
    await tx.update(users).set({ passwordHash, tokenVersion: sql`${users.tokenVersion} + 1` }).where(eq(users.id, user.id));
  });
}
