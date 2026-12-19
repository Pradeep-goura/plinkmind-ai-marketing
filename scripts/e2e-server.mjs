// Starts a clean production server for browser tests. Works on Windows, macOS and Linux.
import { spawn } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";

const [dataDir, port] = process.argv.slice(2);
rmSync(dataDir, { recursive: true, force: true });

// Sign-up is closed on a new server. The browser tests sign up a new user, so they open it the way the admin
// setting does: in the main database, before the server starts.
if (process.env.MAIN_PGLITE_DIR) {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  mkdirSync(process.env.MAIN_PGLITE_DIR, { recursive: true });
  const client = new PGlite(process.env.MAIN_PGLITE_DIR);
  await migrate(drizzle(client), { migrationsFolder: path.join(process.cwd(), "drizzle-main") });
  await client.query(`insert into admin_settings (key, value) values ('signupOpen', 'true'::jsonb) on conflict (key) do update set value = excluded.value`);
  await client.close();
}
const next = path.join("node_modules", "next", "dist", "bin", "next");
const child = spawn(process.execPath, [next, "start", "-p", port], { stdio: "inherit" });
child.on("exit", (code) => process.exit(code ?? 0));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill());
