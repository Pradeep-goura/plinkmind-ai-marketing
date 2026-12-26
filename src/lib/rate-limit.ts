// Simple in-memory limiter, suitable for one server. Inside a workspace each workspace has its own counts,
// so one busy workspace never blocks another; outside one (login, sign-up) the key alone counts.
import { tryCurrentWorkspace } from "@/workspace/context";
import { ApiError } from "./api-error";

const hits = new Map<string, number[]>();

function scoped(key: string) {
  const ws = tryCurrentWorkspace();
  return ws ? `${ws.id}:${key}` : key;
}

function recent(key: string, windowMs: number) {
  key = scoped(key);
  const now = Date.now();
  const kept = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  hits.set(key, kept);
  return kept;
}

/** Throws if the limit was already reached. Does not count this request. */
export function checkLimit(key: string, limit: number, windowMs: number) {
  if (recent(key, windowMs).length >= limit) {
    throw new ApiError(429, `Too many requests. Wait ${Math.ceil(windowMs / 60000)} minute(s) and try again.`, "RATE_LIMITED");
  }
}

export function countHit(key: string) {
  key = scoped(key);
  hits.set(key, [...(hits.get(key) ?? []), Date.now()]);
}

export function rateLimit(key: string, limit: number, windowMs: number) {
  checkLimit(key, limit, windowMs);
  countHit(key);
}
