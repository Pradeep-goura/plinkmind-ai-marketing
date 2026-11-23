// TEST ONLY. Imitates Meta's Graph API (ad account, Page, Ad Library, uploads, campaigns, ads, insights),
// a small brand website and Tavily search on one local server. Never used by the app.
import { createServer } from "node:http";

export const STUB_META_TOKEN = "stub-meta-token";

const SITE = `<!doctype html><html><head><title>Acme Glow | Vitamin C serum</title>
<meta name="description" content="Acme Glow makes a vitamin C serum for dull skin.">
<meta property="og:site_name" content="Acme Glow">
<meta name="theme-color" content="#E4572E">
<link rel="stylesheet" href="/style.css">
<link rel="icon" href="/favicon.png">
</head><body style="color:#1B1B3A">
<h1>Glow in 14 days</h1><p>Our vitamin C serum brightens dull skin. Free shipping on orders over $40.</p>
<a href="/about">About us</a> <a href="/products/serum">Shop the serum</a> <a href="https://elsewhere.test/x">Partner</a>
</body></html>`;
const ABOUT = `<html><body><h1>About Acme Glow</h1><p>Founded by two chemists. Cruelty free and vegan.</p></body></html>`;
const CSS = `.btn{background:#E4572E;color:#fff}.hero{background:#E4572E}.link{color:#E4572E}.dark{color:#1B1B3A}.muted{color:#cccccc}.alt{color:#2E86AB}`;

export async function startStubMeta() {
  const requests = [];
  const objects = new Map();
  let counter = 1000;
  const state = { insights: [], failCreative: false, videoChecks: 0, adLibrary: true, imagePrompts: [] };
  const nextId = () => String(++counter);

  const send = (res, status, body, type = "application/json") => {
    res.writeHead(status, { "content-type": type });
    res.end(type === "application/json" ? JSON.stringify(body) : body);
  };
  const readBody = (req) =>
    new Promise((resolve) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => resolve(Buffer.concat(chunks)));
    });
  const parseForm = (buf, type) => {
    if (type?.startsWith("multipart/")) {
      // Only the text fields matter here. The video bytes are just counted.
      const text = buf.toString("latin1");
      const fields = {};
      for (const m of text.matchAll(/name="([^"]+)"(?:; filename="[^"]*")?\r\n(?:Content-Type: [^\r]+\r\n)?\r\n([\s\S]*?)\r\n--/g)) fields[m[1]] = m[1] === "source" ? `<${m[2].length} bytes>` : m[2];
      return fields;
    }
    return Object.fromEntries(new URLSearchParams(buf.toString()));
  };
  const json = (v) => {
    try {
      return JSON.parse(v);
    } catch {
      return v;
    }
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://stub");
    const raw = req.method === "POST" ? await readBody(req) : Buffer.alloc(0);

    // The brand website
    if (url.pathname === "/" || url.pathname === "/index.html") return send(res, 200, SITE, "text/html; charset=utf-8");
    if (url.pathname === "/about") return send(res, 200, ABOUT, "text/html");
    if (url.pathname === "/products/serum") return send(res, 200, "<html><body><p>Serum, 30 ml. 15% vitamin C.</p></body></html>", "text/html");
    if (url.pathname === "/style.css") return send(res, 200, CSS, "text/css");
    if (url.pathname === "/redirect-loop") {
      res.writeHead(302, { location: "/redirect-loop" });
      return res.end();
    }

    // An OpenAI-compatible image API. Each image is a solid color, so tests can tell photos apart.
    if (url.pathname === "/images/images/generations") {
      const body = JSON.parse(raw.toString());
      state.imagePrompts.push(body.prompt);
      const { default: sharp } = await import("sharp");
      const shade = 40 + ((state.imagePrompts.length * 53) % 200);
      const png = await sharp({ create: { width: 64, height: 80, channels: 3, background: { r: shade, g: 60, b: 90 } } }).png().toBuffer();
      return send(res, 200, { data: [{ b64_json: png.toString("base64") }] });
    }

    // Tavily search
    if (url.pathname === "/tavily/search") {
      const q = JSON.parse(raw.toString()).query;
      requests.push({ method: "POST", path: url.pathname, params: { query: q } });
      return send(res, 200, { results: [{ title: `Result for ${q}`, url: `https://forum.test/${encodeURIComponent(q)}`, content: "People say serums oxidise and turn orange. They want proof it works on sensitive skin." }] });
    }

    // Graph API: /vXX.X/...
    const m = /^\/(v\d+\.\d)\/(.+)$/.exec(url.pathname);
    if (!m) return send(res, 404, { error: "not found" });
    const path = m[2];
    const params = req.method === "GET" ? Object.fromEntries(url.searchParams) : parseForm(raw, req.headers["content-type"]);
    requests.push({ method: req.method, version: m[1], path, params });
    if (params.access_token !== STUB_META_TOKEN) return send(res, 400, { error: { message: "Invalid OAuth access token.", type: "OAuthException", code: 190 } });

    const account = /^act_(\d+)/.exec(path);
    if (req.method === "GET") {
      if (path === "act_123456789") return send(res, 200, { id: "act_123456789", name: "Acme Ads", currency: "INR", account_status: 1, timezone_name: "Asia/Kolkata" });
      if (path === "987654321") return send(res, 200, { id: "987654321", name: "Acme Glow Page" });
      if (path === "ads_archive") {
        if (!state.adLibrary) return send(res, 400, { error: { message: "Application does not have permission for this action", code: 10 } });
        const term = params.search_terms;
        return send(res, 200, {
          data: [
            { page_name: term, ad_creative_bodies: [`${term}: tired of serums that turn orange? Ours stays stable for 12 months.`], ad_creative_link_titles: ["Stable vitamin C"], ad_delivery_start_time: "2026-01-02", publisher_platforms: ["facebook", "instagram"], ad_snapshot_url: "https://www.facebook.com/ads/archive/render_ad/?id=1" },
            { page_name: term, ad_creative_bodies: [`New from ${term}`], ad_delivery_start_time: "2026-11-01", publisher_platforms: ["instagram"] },
          ],
        });
      }
      if (account && path.endsWith("/insights")) {
        const ids = json(params.filtering)?.[0]?.value ?? [];
        return send(res, 200, { data: state.insights.filter((r) => ids.includes(r.ad_id)) });
      }
      const obj = objects.get(path);
      if (obj?.type === "video") {
        state.videoChecks++;
        return send(res, 200, { id: path, status: { video_status: state.videoChecks > 1 ? "ready" : "processing" } });
      }
      return send(res, 404, { error: { message: `Unknown object ${path}`, code: 100 } });
    }

    // POST
    if (account) {
      const edge = path.split("/")[1];
      if (edge === "adimages") return send(res, 200, { images: { [params.name ?? "img"]: { hash: `hash${nextId()}` } } });
      if (edge === "advideos") {
        const id = nextId();
        objects.set(id, { type: "video", params });
        return send(res, 200, { id });
      }
      if (edge === "adcreatives" && state.failCreative) return send(res, 400, { error: { message: "Invalid parameter", code: 100, error_user_title: "Page not linked", error_user_msg: "The Page is not connected to this ad account." } });
      if (["campaigns", "adsets", "adcreatives", "ads"].includes(edge)) {
        const id = nextId();
        objects.set(id, { type: edge, params: Object.fromEntries(Object.entries(params).map(([k, v]) => [k, json(v)])) });
        return send(res, 200, { id });
      }
    }
    if (objects.has(path)) {
      const obj = objects.get(path);
      Object.assign(obj.params, Object.fromEntries(Object.entries(params).filter(([k]) => k !== "access_token").map(([k, v]) => [k, json(v)])));
      return send(res, 200, { success: true });
    }
    return send(res, 404, { error: { message: `Unknown object ${path}`, code: 100 } });
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}`;
  return { url, requests, objects, state, close: () => new Promise((r) => server.close(r)) };
}
