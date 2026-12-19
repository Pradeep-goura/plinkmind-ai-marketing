// Temporary passwords pick each character with crypto.randomInt, so no character is likelier than another.
import { afterAll, describe, expect, it, vi } from "vitest";
import { setSignupOpen, signUp } from "@/accounts/accounts";
import { resetUserPassword } from "@/accounts/admin";
import { closeMainDb } from "@/db/main";
import { signInOwner } from "./helpers/session";

const randomInt = vi.hoisted(() => ({ calls: [] as unknown[][] }));

vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  const wrapped = (...args: unknown[]) => {
    randomInt.calls.push(args);
    return (actual.randomInt as (...a: unknown[]) => number)(...args);
  };
  return { ...actual, default: { ...actual, randomInt: wrapped }, randomInt: wrapped };
});

afterAll(async () => {
  await closeMainDb();
});

describe("temporary passwords", () => {
  it("draws every character with crypto.randomInt over the whole alphabet", async () => {
    await signInOwner();
    await setSignupOpen(true);
    const { user } = await signUp({ name: "Rae", email: `rae-${Date.now()}@example.test`, password: "a long password" });
    randomInt.calls.length = 0;
    const { temporaryPassword } = await resetUserPassword(user.id);
    expect(temporaryPassword).toMatch(/^[A-HJ-NP-Za-km-z2-9]{16}$/);
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789".length;
    expect(randomInt.calls).toHaveLength(16);
    for (const args of randomInt.calls) expect(args.slice(0, 1)).toEqual([alphabet]);
  });
});
