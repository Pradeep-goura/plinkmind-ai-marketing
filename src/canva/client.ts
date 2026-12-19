// Canva's official REST API: sign-in with OAuth and PKCE, import a file as a design, export it again.
// Docs: https://www.canva.dev/docs/apps/rest-apis. None of these calls is listed as needing a paid Canva plan.
import { createHash, randomBytes } from "node:crypto";
import { safeEqual } from "@/lib/crypto";
import { getSecret, getSetting, saveSecret, setSetting } from "@/lib/settings";
import { currentWorkspace, runInWorkspace, type Workspace } from "@/workspace/context";

export class CanvaError extends Error {
  constructor(message: string, readonly kind: "refused" | "temporary" | "reconnect" | "gone" = "refused") {
    super(message);
  }
}

const apiUrl = () => (process.env.CANVA_API_URL?.trim() || "https://api.canva.com/rest/v1").replace(/\/+$/, "");
const authorizeUrl = () => process.env.CANVA_AUTHORIZE_URL?.trim() || "https://www.canva.com/api/oauth/authorize";
/** The least the app needs: make designs, and read them back. */
export const CANVA_SCOPES = ["design:content:read", "design:content:write", "design:meta:read", "profile:read"];
const RECONNECT = "Canva needs you to connect again, in Settings under AI CMO and WhatsApp.";
const PRO = "The design uses a Canva Pro element that your plan cannot export. Replace it in Canva, then try again.";

type Tokens = { access: string; refresh: string; expiresAt: number };

export async function canvaStatus() {
  const { clientId = "" } = await getSetting<{ clientId?: string }>("canva", {});
  const hasSecret = Boolean(await getSecret("canva.clientSecret"));
  return { clientId, hasSecret, connected: Boolean(clientId && hasSecret && (await getSecret("canva.tokens"))), account: (await getSetting<{ name?: string }>("canva.account", {})).name ?? "" };
}

async function forget() {
  await saveSecret("canva.tokens", null);
  await setSetting("canva.account", {});
}

/** Saves the Canva app's details. New details end the old connection, because its tokens belong to the old app. */
export async function saveCanvaApp(clientId: string, clientSecret: string | null) {
  const before = await canvaStatus();
  if (clientSecret) await saveSecret("canva.clientSecret", clientSecret);
  await setSetting("canva", { clientId });
  if (clientSecret || before.clientId !== clientId) await forget();
}

async function credentials() {
  const { clientId } = await getSetting<{ clientId?: string }>("canva", {});
  const secret = await getSecret("canva.clientSecret");
  if (!clientId || !secret) throw new CanvaError("Add your Canva app's client ID and secret in Settings first.", "reconnect");
  return { clientId, basic: `Basic ${Buffer.from(`${clientId}:${secret}`).toString("base64")}` };
}

type Login = { state: string; verifier: string; redirect: string; back: string; until: number; workspace: Workspace };
// One sign-in at a time per workspace, kept for ten minutes. The state proves that the answer belongs to a sign-in
// started here, and names the workspace it returns to. Problems and token refreshes are per workspace too.
const store = globalThis as unknown as { __pmCanvaLogins?: Map<string, Login>; __pmCanvaProblems?: Map<string, string>; __pmCanvaRefreshes?: Map<string, Promise<Tokens>> };
const logins = (store.__pmCanvaLogins ??= new Map());
const problems = (store.__pmCanvaProblems ??= new Map());
const refreshes = (store.__pmCanvaRefreshes ??= new Map());

/** Why this workspace's last sign-in did not work, for the Settings page. */
export const loginProblem = () => problems.get(currentWorkspace().id) ?? null;

/** "back" is the address the owner came from, where they are logged in. */
export async function startLogin(redirect: string, back: string) {
  const { clientId } = await credentials();
  const verifier = randomBytes(64).toString("base64url");
  const state = randomBytes(32).toString("base64url");
  const workspace = currentWorkspace();
  problems.delete(workspace.id);
  logins.set(workspace.id, { state, verifier, redirect, back, until: Date.now() + 10 * 60000, workspace });
  const url = new URL(authorizeUrl());
  url.search = new URLSearchParams({ code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "s256", scope: CANVA_SCOPES.join(" "), response_type: "code", client_id: clientId, state, redirect_uri: redirect }).toString();
  return url.toString();
}

export async function finishLogin(state: string, code: string | null): Promise<{ ok: boolean; back: string; workspace?: Workspace }> {
  // A wrong state changes nothing, so a stranger cannot disturb a sign-in that is under way.
  const login = state ? [...logins.values()].find((l) => safeEqual(l.state, state)) : undefined;
  if (!login) return { ok: false, back: "" };
  logins.delete(login.workspace.id);
  try {
    if (login.until < Date.now()) throw new CanvaError("The Canva sign-in took too long. Try again.");
    if (!code) throw new CanvaError("You did not allow the connection in Canva.");
    // The callback is open without a login, so it saves the connection in the workspace that started the sign-in.
    await runInWorkspace(login.workspace, () => connect(login, code));
    return { ok: true, back: login.back, workspace: login.workspace };
  } catch (err) {
    problems.set(login.workspace.id, err instanceof CanvaError ? err.message : "The Canva sign-in could not be finished.");
    return { ok: false, back: login.back };
  }
}

async function connect(login: { verifier: string; redirect: string }, code: string) {
  const tokens = await askToken({ grant_type: "authorization_code", code, code_verifier: login.verifier, redirect_uri: login.redirect });
  await saveSecret("canva.tokens", JSON.stringify(tokens));
  const name = await call<{ profile?: { display_name?: string } }>("/users/me/profile").then((r) => r.profile?.display_name ?? "", () => "");
  await setSetting("canva.account", { name });
}

async function askToken(body: Record<string, string>): Promise<Tokens> {
  const { basic } = await credentials();
  let res: Response;
  try {
    res = await fetch(`${apiUrl()}/oauth/token`, { method: "POST", headers: { Authorization: basic, "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body), signal: AbortSignal.timeout(30000) });
  } catch {
    throw new CanvaError("Could not reach Canva.", "temporary");
  }
  if (res.status === 429 || res.status >= 500) throw new CanvaError("Canva is busy. Try again in a minute.", "temporary");
  const json = (await res.json().catch(() => null)) as { access_token?: string; refresh_token?: string; expires_in?: number; message?: string; error_description?: string } | null;
  if (!res.ok || !json?.access_token || !json.refresh_token) {
    const why = json?.message ?? json?.error_description ?? `status ${res.status}`;
    throw new CanvaError(body.grant_type === "refresh_token" ? RECONNECT : res.status === 401 ? "Canva did not accept the client ID and secret. Check them in Settings." : `Canva did not finish the sign-in: ${why}`, "reconnect");
  }
  return { access: json.access_token, refresh: json.refresh_token, expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000 };
}

async function accessToken(stale?: string): Promise<string> {
  const saved = await getSecret("canva.tokens");
  if (!saved) throw new CanvaError(RECONNECT, "reconnect");
  const tokens = JSON.parse(saved) as Tokens;
  if (tokens.access !== stale && tokens.expiresAt > Date.now() + 60000) return tokens.access;
  // Canva takes a refresh token only once, so two requests of a workspace must share one refresh.
  const ws = currentWorkspace().id;
  let refresh = refreshes.get(ws);
  if (!refresh) {
    let mine: Promise<Tokens> | undefined = undefined;
    mine = (async () => {
      try {
        // Read again: another request may have renewed it in the meantime.
        const latest = JSON.parse((await getSecret("canva.tokens")) ?? saved) as Tokens;
        if (latest.refresh !== tokens.refresh) return latest;
        const next = await askToken({ grant_type: "refresh_token", refresh_token: tokens.refresh });
        await saveSecret("canva.tokens", JSON.stringify(next));
        return next;
      } catch (err) {
        if (err instanceof CanvaError && err.message === RECONNECT) await forget();
        throw err;
      } finally {
        if (refreshes.get(ws) === mine) refreshes.delete(ws);
      }
    })();
    refresh = mine;
    refreshes.set(ws, mine);
  }
  return (await refresh).access;
}

async function call<T>(path: string, init: { method?: string; headers?: Record<string, string>; body?: BodyInit } = {}, stale?: string): Promise<T> {
  const token = await accessToken(stale);
  let res: Response;
  try {
    res = await fetch(`${apiUrl()}${path}`, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(60000) });
  } catch {
    throw new CanvaError("Could not reach Canva.", "temporary");
  }
  if (res.status === 401) {
    if (!stale) return call<T>(path, init, token);
    throw new CanvaError(RECONNECT, "reconnect");
  }
  if (res.status === 429 || res.status >= 500) throw new CanvaError(res.status === 429 ? "Canva's request limit is reached. Try again in a minute." : "Canva has a problem right now. Try again later.", "temporary");
  const json = (await res.json().catch(() => null)) as (T & { code?: string; message?: string }) | null;
  if (res.status === 404) throw new CanvaError("This design is no longer in Canva.", "gone");
  if (!res.ok || !json) {
    if (json?.code === "missing_scope") throw new CanvaError(`Your Canva app is missing a permission. Switch on: ${CANVA_SCOPES.join(", ")}. Then connect again.`);
    if (json?.code === "license_required") throw new CanvaError(PRO);
    throw new CanvaError(`Canva: ${json?.message ?? `error ${res.status}`}`);
  }
  return json;
}

const waitMs = () => Number(process.env.CANVA_WAIT_MS) || 80000;
type Job = { id: string; status: "in_progress" | "success" | "failed"; error?: { code?: string; message?: string } };

/** Asks until a job is done. Returns null when it needs longer than the app waits. */
async function finished<J extends Job>(first: J, path: string, what: string): Promise<J | null> {
  const until = Date.now() + waitMs();
  let job = first;
  for (let wait = Math.min(1000, waitMs() / 4); job.status === "in_progress"; wait = Math.min(wait * 1.5, 5000)) {
    if (Date.now() + wait > until) return null;
    await new Promise((r) => setTimeout(r, wait));
    job = (await call<{ job: J }>(`${path}/${first.id}`)).job;
  }
  if (job.status === "failed") throw new CanvaError(job.error?.code === "license_required" ? PRO : `${what}: ${job.error?.message ?? "Canva gave no reason."}`);
  return job;
}

type ImportJob = Job & { result?: { designs: { id: string }[] } };
const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

/** Starts turning a PowerPoint file into a design. */
export async function startImport(title: string, file: Buffer): Promise<ImportJob> {
  // Canva allows 50 characters in a title.
  const short = [...title].slice(0, 50).join("");
  const metadata = JSON.stringify({ title_base64: Buffer.from(short).toString("base64"), mime_type: PPTX });
  return (await call<{ job: ImportJob }>("/imports", { method: "POST", headers: { "Content-Type": "application/octet-stream", "Import-Metadata": metadata }, body: new Uint8Array(file) })).job;
}

/** The new design's id, or null when Canva is still working on it. */
export async function finishImport(job: ImportJob | string): Promise<string | null> {
  const first = typeof job === "string" ? (await call<{ job: ImportJob }>(`/imports/${job}`)).job : job;
  const done = await finished(first, "/imports", "Canva could not read the design");
  if (!done) return null;
  const id = done.result?.designs[0]?.id;
  if (!id) throw new CanvaError("Canva did not return a design.");
  return id;
}

/** A fresh address for editing. Canva's addresses stop working after 30 days. */
export async function editUrl(designId: string): Promise<string> {
  const { design } = await call<{ design: { urls: { edit_url: string } } }>(`/designs/${designId}`);
  return design.urls.edit_url;
}

const MAX_PAGE = 40 * 1024 * 1024;

/** Every page of a design as a picture, in order. */
export async function exportPages(designId: string): Promise<Buffer[]> {
  type ExportJob = Job & { urls?: string[] };
  const { job } = await call<{ job: ExportJob }>("/exports", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ design_id: designId, format: { type: "jpg", quality: 95 } }) });
  const done = await finished(job, "/exports", "Canva could not export the design");
  if (!done) throw new CanvaError("Canva needs longer than usual. Try again in a minute.", "temporary");
  const pages: Buffer[] = [];
  for (const url of done.urls ?? []) {
    // The address carries its own permission, so the token is not sent along.
    const res = await fetch(url, { signal: AbortSignal.timeout(60000) }).catch(() => null);
    if (!res?.ok) throw new CanvaError("The finished picture could not be downloaded from Canva. Try again.", "temporary");
    const data = Buffer.from(await res.arrayBuffer());
    if (data.length > MAX_PAGE) throw new CanvaError("A picture from Canva is too large.");
    pages.push(data);
  }
  return pages;
}

/** Ends the connection here and at Canva. */
export async function disconnectCanva() {
  const saved = await getSecret("canva.tokens");
  if (saved) {
    const { basic } = await credentials();
    await fetch(`${apiUrl()}/oauth/revoke`, { method: "POST", headers: { Authorization: basic, "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: (JSON.parse(saved) as Tokens).refresh }), signal: AbortSignal.timeout(15000) }).catch(() => {});
  }
  await forget();
}
