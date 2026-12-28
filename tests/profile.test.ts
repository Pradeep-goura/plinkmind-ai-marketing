// The Profile page: a person changes their own name and password, and the owner's new password is not undone by .env.local.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { accountSummary, ensureOwnerAccount, logInAccount, setSignupOpen, signUp, workspaceForSession } from "@/accounts/accounts";
import { changePassword } from "@/accounts/profile";
import { POST as postPassword } from "@/app/api/account/password/route";
import { PUT as putProfile } from "@/app/api/account/profile/route";
import { closeMainDb, getMainDb } from "@/db/main";
import { adminSettings, users, workspaces } from "@/db/main-schema";
import { createSessionToken } from "@/lib/crypto";
import { requestWithSession } from "./helpers/session";

const noParams = { params: Promise.resolve({}) } as never;
const saved = { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD };
const EMAIL = "owner@example.test";

beforeEach(async () => {
  const db = await getMainDb();
  await db.delete(workspaces);
  await db.delete(users);
  await db.delete(adminSettings);
  process.env.ADMIN_EMAIL = EMAIL;
  process.env.ADMIN_PASSWORD = "from the env file";
});

afterAll(async () => {
  for (const [key, value] of [["ADMIN_EMAIL", saved.email], ["ADMIN_PASSWORD", saved.password]] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await closeMainDb();
});

async function newUser() {
  await setSignupOpen(true);
  const { user, workspace } = await signUp({ name: "Gia", company: "Gia Bakes", email: `gia-${Math.random()}@example.test`, password: "a long password" });
  return { user, workspace, token: createSessionToken({ userId: user.id, workspaceId: workspace.id, tokenVersion: user.tokenVersion }) };
}
const send = (token: string, method: string, body: object) => requestWithSession("http://localhost/api", token, { method, body: JSON.stringify(body) });
const works = (password: string) => logInAccount(EMAIL, password).then(() => true, () => false);

describe("the owner's password", () => {
  it("stays as chosen in the app, until ADMIN_PASSWORD itself is changed", async () => {
    const { user } = await logInAccount(EMAIL, "from the env file");
    await changePassword(user.id, "from the env file", "chosen in the app");
    await ensureOwnerAccount();
    expect(await works("chosen in the app")).toBe(true);
    expect(await works("from the env file")).toBe(false);
    // A forgotten password is replaced by writing a new one in the server's settings.
    process.env.ADMIN_PASSWORD = "a newer env password";
    expect(await works("a newer env password")).toBe(true);
    expect(await works("chosen in the app")).toBe(false);
  });

  it("stays too when the account is from before this was remembered", async () => {
    const { user } = await logInAccount(EMAIL, "from the env file");
    await (await getMainDb()).delete(adminSettings);
    await changePassword(user.id, "from the env file", "chosen in the app");
    expect(await works("chosen in the app")).toBe(true);
  });
});

describe("changing a password", () => {
  it("keeps this browser logged in and signs the others out", async () => {
    const { user, workspace, token } = await newUser();
    const res = await postPassword(send(token, "POST", { password: "a long password", newPassword: "another long password" }), noParams);
    expect(res.status).toBe(200);
    const fresh = /pm_[a-z]+=([^;]+)|=([^;]+)/.exec(res.headers.get("set-cookie") ?? "");
    const cookie = decodeURIComponent(fresh?.[1] ?? fresh?.[2] ?? "");
    expect(await workspaceForSession(user.id, workspace.id, user.tokenVersion)).toBeNull();
    expect((await putProfile(send(token, "PUT", { name: "Old browser" }), noParams)).status).toBe(401);
    expect((await putProfile(send(cookie, "PUT", { name: "Gia K", workspaceName: "Gia's Bakery" }), noParams)).status).toBe(200);
    expect(await accountSummary(user.id, workspace.id)).toMatchObject({ name: "Gia K", workspace: { name: "Gia's Bakery" } });
  });

  it("refuses a wrong current password, a short one and the same one, next to the field", async () => {
    const { token } = await newUser();
    const refused = async (password: string, newPassword: string) => {
      const res = await postPassword(send(token, "POST", { password, newPassword }), noParams);
      return { status: res.status, fields: Object.keys((await res.json()).fields ?? {}) };
    };
    expect(await refused("not my password", "another long password")).toEqual({ status: 400, fields: ["password"] });
    expect(await refused("a long password", "short")).toEqual({ status: 400, fields: ["newPassword"] });
    expect(await refused("a long password", "a long password")).toEqual({ status: 400, fields: ["newPassword"] });
  });
});
