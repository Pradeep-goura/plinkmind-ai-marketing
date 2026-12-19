// TEST ONLY. Imitates Canva's sign-in and the parts of its REST API that the app uses.
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import sharp from "sharp";

export const CANVA_ID = "canva-test-app";
export const CANVA_SECRET = "canva-test-secret";

export async function startStubCanva(port = 0) {
  const state = {
    codes: new Map(), access: new Set(), refresh: new Set(), refreshed: 0, revoked: [],
    imports: [], designs: new Set(), exports: 0, next: 1,
    /** Answers "in progress" this many times before a job is done. */
    slow: 1,
    /** "failed" or "ok" */ import: "ok", export: "ok", scope: "ok",
    /** What an export returns: one size per page. */
    pages: [[1080, 1350]],
  };
  let url = "";
  const jobs = new Map();
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks);
    const at = new URL(req.url, "http://127.0.0.1");
    const send = (status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
    const refuse = (status, code) => send(status, { code, message: code });
    if (at.pathname === "/__health") return res.end("ok");
    if (at.pathname === "/authorize") {
      const q = at.searchParams;
      if (q.get("client_id") !== CANVA_ID || q.get("code_challenge_method") !== "s256" || !q.get("redirect_uri").startsWith("http://127.0.0.1")) return refuse(400, "bad_authorize");
      const code = randomUUID();
      state.codes.set(code, { challenge: q.get("code_challenge"), redirect: q.get("redirect_uri") });
      res.writeHead(302, { location: `${q.get("redirect_uri")}?code=${code}&state=${encodeURIComponent(q.get("state"))}` });
      return res.end();
    }
    if (at.pathname === "/design-page") return res.end("<h1>Canva editor</h1>");
    if (at.pathname.startsWith("/page/")) {
      if (req.headers.authorization) return refuse(400, "token_sent_to_download");
      const [w, h] = at.pathname.split("/")[2].split("x").map(Number);
      res.writeHead(200, { "content-type": "image/jpeg" });
      return res.end(await sharp({ create: { width: w, height: h, channels: 3, background: "#e0442b" } }).jpeg().toBuffer());
    }
    if (at.pathname === "/oauth/token" || at.pathname === "/oauth/revoke") {
      if (req.headers.authorization !== `Basic ${Buffer.from(`${CANVA_ID}:${CANVA_SECRET}`).toString("base64")}`) return refuse(401, "invalid_client");
      const body = new URLSearchParams(raw.toString());
      if (at.pathname === "/oauth/revoke") { state.revoked.push(body.get("token")); return send(200, {}); }
      if (body.get("grant_type") === "authorization_code") {
        const c = state.codes.get(body.get("code"));
        state.codes.delete(body.get("code"));
        if (!c || c.redirect !== body.get("redirect_uri") || createHash("sha256").update(body.get("code_verifier")).digest("base64url") !== c.challenge) return refuse(400, "invalid_grant");
      } else {
        await new Promise((r) => setTimeout(r, 20));
        // Like Canva, a refresh token works once.
        if (!state.refresh.delete(body.get("refresh_token"))) return refuse(400, "invalid_grant");
        state.refreshed++;
      }
      const access = randomUUID(), refresh = randomUUID();
      state.access.add(access);
      state.refresh.add(refresh);
      return send(200, { access_token: access, refresh_token: refresh, token_type: "Bearer", expires_in: 14400 });
    }
    if (!state.access.has((req.headers.authorization ?? "").replace("Bearer ", ""))) return refuse(401, "invalid_access_token");
    if (state.scope !== "ok") return refuse(403, "missing_scope");
    if (at.pathname === "/users/me/profile") return send(200, { profile: { display_name: "Test Owner" } });
    const [, kind, id] = at.pathname.split("/");
    const poll = (job) => {
      if (job.left-- > 0) return send(200, { job: { id: job.id, status: "in_progress" } });
      return send(200, { job: { id: job.id, ...job.end } });
    };
    if (req.method === "GET" && jobs.has(id)) return poll(jobs.get(id));
    if (req.method === "POST" && kind === "imports") {
      const meta = JSON.parse(req.headers["import-metadata"]);
      state.imports.push({ title: Buffer.from(meta.title_base64, "base64").toString(), mime: meta.mime_type, file: raw });
      const design = `D${state.next++}`;
      if (state.import === "ok") state.designs.add(design);
      const job = { id: `i${state.next++}`, left: state.slow, end: state.import === "ok" ? { status: "success", result: { designs: [{ id: design }] } } : { status: "failed", error: { code: "invalid_file", message: "The file could not be read." } } };
      jobs.set(job.id, job);
      return poll(job);
    }
    if (req.method === "POST" && kind === "exports") {
      const { design_id, format } = JSON.parse(raw.toString());
      if (!state.designs.has(design_id)) return refuse(404, "design_not_found");
      if (format.type !== "jpg" || !format.quality) return refuse(400, "invalid_request");
      state.exports++;
      const job = { id: `e${state.next++}`, left: state.slow, end: state.export === "ok" ? { status: "success", urls: state.pages.map(([w, h], i) => `${url}/page/${w}x${h}/${i}`) } : { status: "failed", error: { code: "license_required", message: "Pro" } } };
      jobs.set(job.id, job);
      return poll(job);
    }
    if (kind === "designs") return state.designs.has(id) ? send(200, { design: { id, urls: { edit_url: `${url}/design-page?id=${id}` } } }) : refuse(404, "design_not_found");
    refuse(404, "unknown");
  });
  await new Promise((r) => server.listen(port, "127.0.0.1", r));
  url = `http://127.0.0.1:${server.address().port}`;
  return { url, state, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}

// `node tests/helpers/stub-canva.mjs 4012` runs it on its own for browser tests.
if (process.argv[1]?.endsWith("stub-canva.mjs")) {
  startStubCanva(Number(process.argv[2] || 4012)).then((s) => console.log(`Stub Canva on ${s.url}`));
}
