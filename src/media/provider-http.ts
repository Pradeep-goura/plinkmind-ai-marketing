// The request helper and error type shared by the AI video providers and Freefield.

/** Errors from before the request was sent. Nothing reached the provider, so asking again cannot pay twice. */
const NOT_SENT = ["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH", "ENETDOWN", "UND_ERR_CONNECT_TIMEOUT"];

function notSent(err: unknown) {
  const cause = (err as { cause?: { code?: string; message?: string; errors?: { code?: string }[] } } | null)?.cause;
  const codes = [cause?.code, ...(cause?.errors ?? []).map((e) => e.code)];
  return codes.some((c) => c && NOT_SENT.includes(c)) || /before secure TLS connection/i.test(cause?.message ?? "");
}

export class VideoProviderError extends Error {
  constructor(message: string, public busy = false) {
    super(message);
  }
}

export async function request(url: string, init: RequestInit, label: string, timeoutMs = 120000) {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    const timedOut = err instanceof Error && err.name === "TimeoutError";
    throw new VideoProviderError(timedOut ? `${label} took too long to respond.` : `Could not reach ${label} at ${new URL(url).host}.`, !timedOut && notSent(err));
  }
}
