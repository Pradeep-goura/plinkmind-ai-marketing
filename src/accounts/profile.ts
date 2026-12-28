// What a person changes about their own account: their name, their workspace's name and their password.
import { and, eq, sql } from "drizzle-orm";
import { getMainDb } from "@/db/main";
import { users, workspaces } from "@/db/main-schema";
import { ApiError } from "@/lib/api-error";
import { OWNER } from "@/workspace/context";
import { checkNewPassword, ensureOwnerAccount } from "./accounts";
import { hashPassword } from "./passwords";
import { confirmPassword } from "./two-factor";

export async function updateProfile(userId: string, workspaceId: string, input: { name: string; workspaceName?: string }): Promise<void> {
  const db = await getMainDb();
  await db.transaction(async (tx) => {
    await tx.update(users).set({ name: input.name }).where(eq(users.id, userId));
    // The owner's workspace is always Plinkmind.
    if (input.workspaceName && workspaceId !== OWNER.id) {
      await tx.update(workspaces).set({ name: input.workspaceName }).where(and(eq(workspaces.id, workspaceId), eq(workspaces.ownerUserId, userId)));
    }
  });
}

/** Stores a new password and ends every session. Returns the token version a fresh login cookie needs. */
export async function changePassword(userId: string, current: string, next: string): Promise<number> {
  // Notes which ADMIN_PASSWORD is in use, so the owner's next login does not bring the old password back.
  await ensureOwnerAccount();
  const db = await getMainDb();
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  if (!user) throw new ApiError(404, "User not found.", "NOT_FOUND");
  await confirmPassword(user, current);
  checkNewPassword(next, "newPassword");
  if (next === current) throw new ApiError(400, "Choose a password that is different from the current one.", "SAME_PASSWORD", { newPassword: "Choose a password that is different from the current one." });
  const [row] = await db
    .update(users)
    .set({ passwordHash: await hashPassword(next), tokenVersion: sql`${users.tokenVersion} + 1` })
    // Only while the password is still the one that was checked: two changes at once cannot both count.
    .where(and(eq(users.id, userId), eq(users.passwordHash, user.passwordHash)))
    .returning({ tokenVersion: users.tokenVersion });
  if (!row) throw new ApiError(409, "Your password was changed a moment ago. Log in again.", "CONFLICT");
  return row.tokenVersion;
}
