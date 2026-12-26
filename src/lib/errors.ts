// Central error tracking. Every unexpected error goes through captureError: secrets and personal details are
// removed, then it is printed, kept in <LOG_DIR>/errors.jsonl on this server, and sent to Sentry when SENTRY_DSN is
// set. Reporting never throws and never holds up the work that failed.
import { randomUUID } from "node:crypto";
import { appendFile, mkdir, readFile, rename, stat } from "node:fs/promises";
import path from "node:path";
import { appEnv, release } from "./app-env";

export type ErrorEntry = { id: string; at: string; where: string; name: string; message: string; stack: string; env: string; release: string; workspace?: string };

const MAX_FILE = 2 * 1024 * 1024;

/** Removes keys, tokens, emails, phone numbers and the values of secret settings from a text. */
export function scrub(text: string): string {
  let out = text;
  for (const [key, value] of Object.entries(process.env)) {
    if (value && value.length >= 6 && /(KEY|TOKEN|SECRET|PASSWORD|DSN|DATABASE_URL)/.test(key)) out = out.split(value).join("[secret]");
  }
  return out
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/gi, "$1[secret]@")
    .replace(/([?&#][\w.-]*(?:key|token|secret|password|signature|sig|code|state)[\w.-]*=)[^&\s"']+/gi, "$1[secret]")
    .replace(/\b(bearer|basic)\s+[\w.~+/=-]{8,}/gi, "$1 [secret]")
    .replace(/(["']?(?:api[_-]?key|access[_-]?token|token|secret|password|authorization|cookie)["']?\s*[:=]\s*["']?)[^\s"',}&]{4,}/gi, "$1[secret]")
    .replace(/\b(?:sk|gsk|pk|rk|xox[abp]|gh[pousr]|AIza|EAA|hf|r8|tvly|fc)[-_]?[A-Za-z0-9_-]{16,}/g, "[secret]")
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[email]")
    .replace(/\+?\b\d(?:[\s-]?\d){9,14}\b/g, "[number]");
}

const logDir = () => path.resolve(/*turbopackIgnore: true*/ process.env.LOG_DIR || path.join("data", "logs"));
const logFile = () => path.join(logDir(), "errors.jsonl");

// Writes wait for each other, so two errors at once never mix in the file.
let writing: Promise<void> = Promise.resolve();

async function write(entry: ErrorEntry) {
  await mkdir(logDir(), { recursive: true });
  const size = await stat(logFile()).then((s) => s.size, () => 0);
  // One older file is kept, so the log never grows without end.
  if (size > MAX_FILE) await rename(logFile(), path.join(logDir(), "errors.old.jsonl"));
  await appendFile(logFile(), `${JSON.stringify(entry)}\n`, "utf8");
}

/** The address and login line for a Sentry DSN, or null when it is not one. */
export function sentryTarget(dsn: string | undefined): { url: string; auth: string } | null {
  try {
    const u = new URL(dsn ?? "");
    const parts = u.pathname.split("/").filter(Boolean);
    const project = parts.pop();
    if (!u.username || !project || !/^https?:$/.test(u.protocol)) return null;
    const prefix = parts.length ? `/${parts.join("/")}` : "";
    return { url: `${u.protocol}//${u.host}${prefix}/api/${project}/envelope/`, auth: `Sentry sentry_version=7, sentry_client=plinkmind/1.0, sentry_key=${u.username}` };
  } catch {
    return null;
  }
}

async function sendToSentry(entry: ErrorEntry) {
  const target = sentryTarget(process.env.SENTRY_DSN?.trim());
  if (!target) return;
  const event = {
    event_id: entry.id.replace(/-/g, ""),
    timestamp: entry.at,
    platform: "node",
    level: "error",
    environment: entry.env,
    release: entry.release,
    tags: { where: entry.where, ...(entry.workspace ? { workspace: entry.workspace } : {}) },
    exception: { values: [{ type: entry.name, value: entry.message }] },
    extra: { stack: entry.stack },
  };
  const body = [JSON.stringify({ event_id: event.event_id, sent_at: new Date().toISOString() }), JSON.stringify({ type: "event" }), JSON.stringify(event)].join("\n");
  await fetch(target.url, { method: "POST", headers: { "content-type": "application/x-sentry-envelope", "x-sentry-auth": target.auth }, body, signal: AbortSignal.timeout(5000) });
}

/** Reports an unexpected error. `where` names the part of the app, for example "api" or "cmo". */
export function captureError(err: unknown, where: string, workspace?: string): ErrorEntry {
  const e = err instanceof Error ? err : new Error(typeof err === "string" ? err : "Unknown error");
  const cause = e.cause instanceof Error ? ` (${e.cause.message})` : "";
  const entry: ErrorEntry = {
    id: randomUUID(),
    at: new Date().toISOString(),
    where,
    name: e.name,
    message: scrub(`${e.message}${cause}`).slice(0, 1000),
    stack: scrub(e.stack ?? "").slice(0, 4000),
    env: appEnv(),
    release: release(),
    ...(workspace ? { workspace } : {}),
  };
  console.error(`[${where}]`, entry.message);
  // Automated tests cause errors on purpose, so those are not kept unless a test asks for it.
  if (!process.env.VITEST || process.env.LOG_DIR) writing = writing.then(() => write(entry)).catch(() => {});
  void sendToSentry(entry).catch(() => {});
  return entry;
}

/** The newest errors kept on this server, newest first. */
export async function recentErrors(limit = 30): Promise<ErrorEntry[]> {
  await writing;
  const text = await readFile(logFile(), "utf8").catch(() => "");
  const out: ErrorEntry[] = [];
  for (const line of text.split("\n").reverse()) {
    if (!line || out.length >= limit) continue;
    try {
      out.push(JSON.parse(line) as ErrorEntry);
    } catch { /* A line cut off by a power cut. */ }
  }
  return out;
}
