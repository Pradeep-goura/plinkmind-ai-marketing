"use client";
// Browser helpers for talking to the API.
import { useCallback, useEffect, useRef, useState } from "react";

export class ClientError extends Error {
  constructor(message: string, public code?: string, public status?: number, public fields?: Record<string, string>) {
    super(message);
  }
}

/** Tells the server that a page broke, so it is seen with the other errors. Never fails itself. */
export function reportError(error: Error) {
  const body = JSON.stringify({ message: String(error.message).slice(0, 1000), stack: error.stack?.slice(0, 4000), page: window.location.pathname.slice(0, 200) });
  void fetch("/api/errors", { method: "POST", headers: { "content-type": "application/json" }, body, keepalive: true }).catch(() => {});
}

/** Shows a short message at the bottom of the page. With `undo`, it also offers to put the deleted thing back. */
export type ToastMessage = { text: string; undo?: string; onUndone?: () => unknown };
export const TOAST = "pm:toast";
export function showToast(message: string | ToastMessage) {
  window.dispatchEvent(new CustomEvent<ToastMessage>(TOAST, { detail: typeof message === "string" ? { text: message } : message }));
}

type Options = { method?: string; body?: unknown; form?: FormData };

export async function api<T = any>(url: string, opts: Options = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: opts.method ?? (opts.body || opts.form ? "POST" : "GET"),
      headers: opts.body ? { "content-type": "application/json" } : undefined,
      body: opts.form ?? (opts.body ? JSON.stringify(opts.body) : undefined),
    });
  } catch {
    throw new ClientError("Could not reach the server. Check that the app is running.", "OFFLINE");
  }
  const data = await res.json().catch(() => null);
  if (res.status === 401 && data?.code === "UNAUTHORIZED") {
    window.location.href = "/login";
    throw new ClientError("Log in to continue.", "UNAUTHORIZED", 401);
  }
  if (!res.ok && !data?.error && [502, 503, 504, 520, 521, 522, 523, 524, 530].includes(res.status)) {
    // These come from a proxy or tunnel in front of the app, not from the app, so the app did not answer.
    throw new ClientError(
      res.status === 524 || res.status === 504
        ? `The app took too long to answer (${res.status}). The work may still finish; refresh in a minute.`
        : `The app did not answer (${res.status}). It may be stopped or restarting. Check the window where npm start runs.`,
      "APP_UNREACHABLE",
      res.status,
    );
  }
  if (!res.ok) throw new ClientError(data?.error ?? `The request failed (${res.status}).`, data?.code, res.status, data?.fields);
  return data as T;
}

/** Loads data, and optionally keeps it fresh by polling. Pass null to skip loading. */
export function useApi<T = any>(url: string | null, opts: { poll?: number | ((data: T | null) => number | false) } = {}) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(Boolean(url));
  const pollRef = useRef(opts.poll);
  pollRef.current = opts.poll;
  const dataRef = useRef<T | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const generationRef = useRef(0);

  // A manual reload also restarts polling, so that work started by a button is followed.
  const reload = useCallback(async () => {
    if (!url) return;
    const generation = generationRef.current;
    clearTimeout(timerRef.current);
    try {
      const next = await api<T>(url);
      if (generation !== generationRef.current) return;
      dataRef.current = next;
      setData(next);
      setError(null);
    } catch (err) {
      if (generation !== generationRef.current) return;
      setError(err);
    } finally {
      if (generation === generationRef.current) setLoading(false);
    }
    const p = pollRef.current;
    const delay = typeof p === "function" ? p(dataRef.current) : p;
    clearTimeout(timerRef.current);
    if (delay) timerRef.current = setTimeout(reload, delay);
  }, [url]);

  useEffect(() => {
    generationRef.current++;
    setLoading(Boolean(url));
    dataRef.current = null;
    setData(null);
    reload();
    return () => {
      generationRef.current++;
      clearTimeout(timerRef.current);
    };
  }, [url, reload]);

  return { data, error, loading, reload };
}

export const isFinal = (status?: string) => status === "COMPLETED" || status === "FAILED" || status === "CANCELLED";

export function formatDate(value: string | Date | null | undefined, withTime = true) {
  if (!value) return "";
  const d = new Date(value);
  return d.toLocaleString("en-IN", withTime ? { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" } : { day: "numeric", month: "short", year: "numeric" });
}

export const formatNumber = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 1 });
