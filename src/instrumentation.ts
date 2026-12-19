// Runs once when the server starts, on the Node.js server only: creates the owner's account from
// ADMIN_EMAIL and ADMIN_PASSWORD the first time, and starts the AI CMO's scheduler.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { ensureOwnerAccount } = await import("./accounts/accounts");
    await ensureOwnerAccount().catch((err) => {
      console.error("[accounts] Could not prepare the owner's account:", err instanceof Error ? err.message : err);
    });
    // Open the owner's database now, so the first login does not wait for it.
    const [{ getDb }, { OWNER, runInWorkspace }] = await Promise.all([import("./db"), import("./workspace/context")]);
    void runInWorkspace(OWNER, () => getDb()).catch((err) => {
      console.error("[db] Could not open the owner's database:", err instanceof Error ? err.message : err);
    });
    const { startScheduler } = await import("./cmo/scheduler");
    startScheduler();
  }
}
