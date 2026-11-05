// Simple in-memory limiter, suitable for one server and one operator.
import { ApiError } from "./api";

const hits = new Map<string, number[]>();

function recent(key: string, windowMs: number) {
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
  hits.set(key, [...(hits.get(key) ?? []), Date.now()]);
}

export function rateLimit(key: string, limit: number, windowMs: number) {
  checkLimit(key, limit, windowMs);
  countHit(key);
}
