// What the app needs to do its work. Used by /api/health/ready, which is open, so only yes or no leaves here.
import { access, constants, mkdir } from "node:fs/promises";
import path from "node:path";
import { sql } from "drizzle-orm";
import { getDb } from "@/db";
import { getMainDb } from "@/db/main";
import { getAuthSecret } from "@/lib/crypto";
import { OWNER, runInWorkspace } from "@/workspace/context";
import { captureError } from "./errors";

export type Ready = { ready: boolean; checks: Record<"accounts" | "database" | "files" | "login", boolean> };

const TIMEOUT_MS = 4000;
const FRESH_MS = 5000;
let last: { at: number; result: Promise<Ready> } | undefined;

async function works(name: string, fn: () => Promise<unknown>): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([fn(), new Promise((_, no) => { timer = setTimeout(() => no(new Error(`The ${name} check took too long.`)), TIMEOUT_MS); })]);
    return true;
  } catch (err) {
    captureError(err, `health:${name}`);
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function run(): Promise<Ready> {
  const dir = path.resolve(/*turbopackIgnore: true*/ process.env.STORAGE_DIR || "./data/files");
  const [accounts, database, files] = await Promise.all([
    works("accounts", async () => (await getMainDb()).execute(sql`select 1`)),
    works("database", () => runInWorkspace(OWNER, async () => (await getDb()).execute(sql`select 1`), { scheduler: true })),
    works("files", async () => {
      await mkdir(dir, { recursive: true });
      await access(dir, constants.W_OK);
    }),
  ]);
  const checks = { accounts, database, files, login: getAuthSecret() !== null };
  return { ready: Object.values(checks).every(Boolean), checks };
}

/** The address is open to everyone, so many calls at once share one check. */
export function checkReady(): Promise<Ready> {
  if (!last || Date.now() - last.at > FRESH_MS) last = { at: Date.now(), result: run() };
  return last.result;
}

export const forgetReady = () => {
  last = undefined;
};
