// Builds or runs a separate test copy of the app, beside the real one: its own port, database, files and build.
//   npm run staging:build   npm run staging
// Settings come only from .env.staging (copy .env.staging.example). Next.js also reads .env and .env.local, so every
// name found there is emptied first: a real key, database or phone number never reaches the test copy.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";

const FILE = ".env.staging";
const read = (file) => (existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {});

export function stagingEnv(own, others, base = {}) {
  const env = { ...base };
  for (const name of others.flatMap((o) => Object.keys(o))) env[name] = "";
  Object.assign(env, own);
  const dir = (name) => `./data-staging/${name}`;
  return {
    ...env,
    APP_ENV: "staging",
    NEXT_DIST_DIR: ".next-staging",
    PGLITE_DIR: dir("pg"),
    MAIN_PGLITE_DIR: dir("main"),
    WORKSPACES_DIR: dir("workspaces"),
    STORAGE_DIR: dir("files"),
    OUTPUT_DIR: dir("output"),
    LOG_DIR: dir("logs"),
  };
}

/** Why this must not start, or null. The staging copy may never use the real database. */
export function stagingProblem(own, others) {
  if (!own.ADMIN_EMAIL || !own.ADMIN_PASSWORD || own.ADMIN_PASSWORD === "change-me") return `Set ADMIN_EMAIL and ADMIN_PASSWORD in ${FILE}.`;
  if (!own.AUTH_SECRET || own.AUTH_SECRET.length < 16 || own.AUTH_SECRET.startsWith("replace-")) return `Set AUTH_SECRET in ${FILE} to a long random text.`;
  if (others.some((o) => o.AUTH_SECRET && o.AUTH_SECRET === own.AUTH_SECRET)) return `AUTH_SECRET in ${FILE} is the same as the real app's. Use another one.`;
  if (own.DATABASE_URL && others.some((o) => o.DATABASE_URL === own.DATABASE_URL)) return `DATABASE_URL in ${FILE} is the real app's database. Use another one, or leave it empty.`;
  return null;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const command = process.argv[2] === "build" ? "build" : "start";
  if (!existsSync(FILE)) {
    console.error(`${FILE} is missing. Copy .env.staging.example to ${FILE} and fill in the first three lines.`);
    process.exit(1);
  }
  const own = read(FILE);
  const others = [read(".env"), read(".env.local"), read(".env.production"), read(".env.production.local")];
  const problem = stagingProblem(own, others);
  if (problem) {
    console.error(problem);
    process.exit(1);
  }
  const next = path.join("node_modules", "next", "dist", "bin", "next");
  const args = command === "build" ? ["build"] : ["start", "-p", own.PORT || "3001"];
  const child = spawn(process.execPath, [next, ...args], { stdio: "inherit", env: stagingEnv(own, others, process.env) });
  child.on("exit", (code) => process.exit(code ?? 0));
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
}
