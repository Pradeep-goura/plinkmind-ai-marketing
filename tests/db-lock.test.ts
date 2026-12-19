// Two running apps must never open the same built-in database: that is what broke it on 17 December 2026.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, expect, it } from "vitest";
import { errorResponse } from "@/lib/api";
import { DatabaseBusyError, lockDatabase } from "@/db/lock";

const dir = mkdtempSync(path.join(tmpdir(), "pm-lock-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const locks = process.platform === "win32" || process.platform === "linux";

it.runIf(locks)("refuses a second app, and lets it in once the first has closed", async () => {
  const unlock = await lockDatabase(dir);
  await expect(lockDatabase(dir)).rejects.toBeInstanceOf(DatabaseBusyError);
  await unlock();
  await (await lockDatabase(dir))();
});

it.runIf(locks)("frees the lock when the app that held it is killed", async () => {
  const code = `import(${JSON.stringify(new URL("../src/db/lock.ts", import.meta.url).href)}).then(async (m) => { await m.lockDatabase(process.argv[1]); console.log("held"); setInterval(() => {}, 1000); })`;
  const child = spawn(process.execPath, ["-e", code, dir], { stdio: ["ignore", "pipe", "inherit"] });
  const gone = new Promise((resolve) => child.once("exit", resolve));
  await new Promise<void>((resolve, reject) => {
    child.stdout.once("data", () => resolve());
    child.once("exit", () => reject(new Error("The other app stopped early.")));
  });
  await expect(lockDatabase(dir)).rejects.toBeInstanceOf(DatabaseBusyError);
  child.kill("SIGKILL");
  await gone;
  await (await lockDatabase(dir))();
});

it("tells the owner what to do", async () => {
  const res = errorResponse(new DatabaseBusyError());
  expect(res.status).toBe(503);
  expect((await res.json()).error).toMatch(/already running in another window/);
});
