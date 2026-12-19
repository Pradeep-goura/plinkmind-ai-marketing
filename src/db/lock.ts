// Lets only one running app open the built-in database. Two at once (for example `npm start` and
// `npm run dev`) overwrite each other's journal, and after that the database no longer opens.
// The lock is a named pipe (Windows) or an abstract socket (Linux): the system drops it when the app
// ends, even after a crash, so no stale lock file can keep the owner out.
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { createServer } from "node:net";

export class DatabaseBusyError extends Error {
  constructor() {
    super("The app is already running in another window, and only one can use the database. Close the other one (Ctrl+C in its window), then try again.");
    this.name = "DatabaseBusyError";
  }
}

/** Takes the lock for this folder and returns the function that gives it back. */
export async function lockDatabase(dir: string): Promise<() => Promise<void>> {
  // Other systems have no lock that disappears by itself, so they go without one.
  if (process.platform !== "win32" && process.platform !== "linux") return async () => {};
  const real = realpathSync.native(dir);
  const id = createHash("sha256").update(process.platform === "win32" ? real.toLowerCase() : real).digest("hex").slice(0, 32);
  const address = process.platform === "win32" ? `\\\\.\\pipe\\plinkmind-db-${id}` : `\0plinkmind-db-${id}`;
  const server = createServer((socket) => socket.destroy());
  await new Promise<void>((resolve, reject) => {
    server.once("error", (err: NodeJS.ErrnoException) => reject(err.code === "EADDRINUSE" || err.code === "EACCES" ? new DatabaseBusyError() : err));
    server.listen(address, resolve);
  });
  server.unref();
  return () => new Promise<void>((resolve) => server.close(() => resolve()));
}
