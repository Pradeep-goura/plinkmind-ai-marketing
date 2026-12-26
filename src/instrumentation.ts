import type { Instrumentation } from "next";

// Runs once when the server starts, on the Node.js server only: creates the owner's account from
// ADMIN_EMAIL and ADMIN_PASSWORD the first time, and starts the AI CMO's scheduler.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { captureError } = await import("./lib/errors");
    const { ensureOwnerAccount } = await import("./accounts/accounts");
    await ensureOwnerAccount().catch((err) => {
      captureError(err, "accounts");
    });
    // Open the owner's database now, so the first login does not wait for it.
    const [{ getDb }, { OWNER, runInWorkspace }] = await Promise.all([import("./db"), import("./workspace/context")]);
    void runInWorkspace(OWNER, () => getDb()).catch((err) => {
      captureError(err, "db");
    });
    const { startScheduler } = await import("./cmo/scheduler");
    startScheduler();
  }
}

/** Errors that Next.js itself catches, such as a page that could not be made. */
export const onRequestError: Instrumentation.onRequestError = async (err, request) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { captureError } = await import("./lib/errors");
  captureError(err, `page:${request.path.split("?")[0]}`);
};
