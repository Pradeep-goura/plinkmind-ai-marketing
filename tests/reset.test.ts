// Forgot password: a code by email, a few tries, one use, and never a hint about who has an account.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { logIn, signUp, workspaceForSession } from "@/accounts/accounts";
import { requestReset, resetPassword } from "@/accounts/reset";
import { POST as forgot } from "@/app/api/auth/forgot-password/route";
import { closeMainDb, getMainDb } from "@/db/main";
import { passwordResets, users } from "@/db/main-schema";
import { requestWithSession } from "./helpers/session";
import { startStubSmtp } from "./helpers/stub-smtp.mjs";

const noParams = { params: Promise.resolve({}) } as never;
const KEYS = ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASSWORD", "MAIL_FROM"] as const;
const saved = KEYS.map((k) => [k, process.env[k]] as const);
let smtp: Awaited<ReturnType<typeof startStubSmtp>>;

beforeAll(async () => {
  smtp = await startStubSmtp();
});
beforeEach(() => {
  smtp.mails.length = 0;
  Object.assign(process.env, { SMTP_HOST: "127.0.0.1", SMTP_PORT: String(smtp.port), SMTP_USER: "sender@example.test", SMTP_PASSWORD: "stub-mail-pass", MAIL_FROM: "" });
});
afterAll(async () => {
  for (const [k, v] of saved) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  await smtp.close();
  await closeMainDb();
});

let n = 0;
async function person() {
  const email = `lost-${Date.now()}-${++n}@example.test`;
  const { user, workspace } = await signUp({ name: "Gia", email, password: "the old password" });
  return { email, user, workspace };
}
async function codeFor(email: string) {
  await (await requestReset(email)).sent;
  const [, a, b] = /code is (\d{4}) (\d{4})/.exec(smtp.mails.at(-1)!)!;
  return `${a} ${b}`;
}
const fails = (p: Promise<unknown>) => p.then(() => null, (e) => e.code as string);

describe("forgot password", () => {
  it("emails a code that sets a new password once and logs every device out", async () => {
    const p = await person();
    const code = await codeFor(p.email.toUpperCase());
    expect(smtp.mails).toHaveLength(1);
    expect(smtp.mails[0]).toContain(`To: ${p.email}`);
    const [row] = await (await getMainDb()).select().from(passwordResets).where(eq(passwordResets.userId, p.user.id));
    expect(JSON.stringify(row)).not.toContain(code.replace(" ", ""));

    // A weak password does not use the code up.
    expect(await fails(resetPassword(p.email, code, "short"))).toBe("PASSWORD_TOO_SHORT");
    await resetPassword(p.email, code, "a brand new password");
    expect((await logIn(p.email, "a brand new password")).user.id).toBe(p.user.id);
    expect(await fails(logIn(p.email, "the old password"))).toBe("BAD_LOGIN");
    expect(await workspaceForSession(p.user.id, p.workspace.id, p.user.tokenVersion)).toBeNull();
    expect(await fails(resetPassword(p.email, code, "another new password"))).toBe("BAD_CODE");
  });

  it("stops after five tries, even with many at once, and refuses an old code", async () => {
    const p = await person();
    const code = await codeFor(p.email);
    const wrong = code === "0000 0000" ? "11111111" : "00000000";
    await Promise.all(Array.from({ length: 8 }, () => fails(resetPassword(p.email, wrong, "a brand new password"))));
    expect(await fails(resetPassword(p.email, code, "a brand new password"))).toBe("BAD_CODE");

    const second = await codeFor(p.email);
    await (await getMainDb()).update(passwordResets).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(passwordResets.userId, p.user.id));
    expect(await fails(resetPassword(p.email, second, "a brand new password"))).toBe("BAD_CODE");
    expect((await logIn(p.email, "the old password")).user.id).toBe(p.user.id);
  });

  it("does not let one person's code work for another", async () => {
    const [a, b] = [await person(), await person()];
    const code = await codeFor(a.email);
    await codeFor(b.email);
    expect(await fails(resetPassword(b.email, code, "a brand new password"))).toBe("BAD_CODE");
  });

  it("keeps two-step login on", async () => {
    const p = await person();
    await (await getMainDb()).update(users).set({ totpEnabledAt: new Date() }).where(eq(users.id, p.user.id));
    await resetPassword(p.email, await codeFor(p.email), "a brand new password");
    expect(await fails(logIn(p.email, "a brand new password"))).toBe("TWO_FACTOR_REQUIRED");
  });

  it("answers the same for an unknown address, sends nothing, and limits how often one address is mailed", async () => {
    const p = await person();
    const ask = async (email: string) => {
      const res = await forgot(requestWithSession("http://localhost/api/auth/forgot-password", null, { method: "POST", body: JSON.stringify({ email }) }), noParams);
      return [res.status, await res.json()];
    };
    expect(await ask("nobody@example.test")).toEqual(await ask(p.email));
    await expect.poll(() => smtp.mails.length).toBe(1);
    await (await requestReset("nobody-else@example.test")).sent;
    expect(smtp.mails).toHaveLength(1);
    await codeFor(p.email);
    await codeFor(p.email);
    expect(await fails(requestReset(p.email))).toBe("RATE_LIMITED");
  });

  it("says so when email is not set up or the mail login is wrong", async () => {
    process.env.SMTP_PASSWORD = "wrong";
    expect(await fails(requestReset("x1@example.test"))).toBe("MAIL_FAILED");
    process.env.SMTP_PASSWORD = "";
    expect(await fails(requestReset("x2@example.test"))).toBe("MAIL_NOT_SET_UP");
  });
});
