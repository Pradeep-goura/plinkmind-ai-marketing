// Runs once when the server starts. It starts the AI CMO's scheduler on the Node.js server only.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startScheduler } = await import("./cmo/scheduler");
    startScheduler();
  }
}
