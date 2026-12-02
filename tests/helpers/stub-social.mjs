// TEST ONLY. Imitates the WhatsApp Cloud API, Instagram publishing, LinkedIn's Posts API and AI Horde on one local server.
import { createServer } from "node:http";
import sharp from "sharp";

export const WA_TOKEN = "wa-token";
export const META_TOKEN = "meta-token";
export const LI_TOKEN = "li-token";
export const DEVTO_KEY = "devto-key";
export const GH_TOKEN = "gh-token";

export async function startStubSocial() {
  const requests = [];
  const state = { ghFiles: new Map(), waWindowClosed: false, igFail: false, hordeCensored: false, hordeChecks: 0, igStatusChecks: 0, nextId: 5000, waMedia: new Map() };
  let base = "";
  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { "content-type": "application/json", ...headers });
    res.end(JSON.stringify(body));
  };
  const read = (req) => new Promise((resolve) => { const c = []; req.on("data", (d) => c.push(d)); req.on("end", () => resolve(Buffer.concat(c))); });

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://stub");
    const raw = req.method === "POST" || req.method === "PUT" ? await read(req) : Buffer.alloc(0);
    const type = req.headers["content-type"] ?? "";
    let body = null;
    if (type.includes("json") && raw.length) body = JSON.parse(raw.toString());
    else if (type.includes("x-www-form-urlencoded")) body = Object.fromEntries(new URLSearchParams(raw.toString()));
    else if (req.method === "GET") body = Object.fromEntries(url.searchParams);
    requests.push({ method: req.method, path: url.pathname, headers: req.headers, body, size: raw.length });
    const id = () => String(state.nextId++);

    // AI Horde
    if (url.pathname === "/horde/generate/async") return send(res, 202, { id: "h1", kudos: 10 });
    if (url.pathname.startsWith("/horde/generate/check/")) return send(res, 200, { done: ++state.hordeChecks % 2 === 0, faulted: false, is_possible: true });
    if (url.pathname.startsWith("/horde/generate/status/")) return send(res, 200, { done: true, generations: [{ img: `${base}/horde-files/pic.webp`, censored: state.hordeCensored }] });
    if (url.pathname === "/horde-files/pic.webp") {
      const pic = await sharp({ create: { width: 512, height: 768, channels: 3, background: "#2a7ab0" } }).webp().toBuffer();
      res.writeHead(200, { "content-type": "image/webp" });
      return res.end(pic);
    }

    // WhatsApp Cloud API and Instagram, both on the Graph API
    const g = /^\/(v\d+\.\d)\/(.+)$/.exec(url.pathname);
    if (g) {
      const path = g[2];
      const auth = req.headers.authorization?.replace("Bearer ", "") ?? body?.access_token;
      if (path.startsWith("123456/")) {
        if (auth !== WA_TOKEN) return send(res, 401, { error: { message: "Invalid OAuth access token", code: 190 } });
        if (path === "123456/media") {
          const mid = `media-${id()}`;
          state.waMedia.set(mid, raw.length);
          return send(res, 200, { id: mid });
        }
        if (path === "123456/messages") {
          if (state.waWindowClosed && body.type !== "template") return send(res, 400, { error: { message: "Re-engagement message", code: 131047, error_data: { details: "More than 24 hours have passed since the recipient last replied." } } });
          return send(res, 200, { messaging_product: "whatsapp", messages: [{ id: `wamid.${id()}` }] });
        }
      }
      if (path === "inbound-media-1") return send(res, 200, { url: `${base}/wa-files/photo.jpg`, mime_type: "image/jpeg", file_size: 1000 });
      if (auth !== META_TOKEN) return send(res, 400, { error: { message: "Invalid OAuth access token.", code: 190 } });
      if (path === "1789/media") {
        if (state.igFail) return send(res, 400, { error: { message: "Media download failed", code: 9004, error_user_msg: "The image could not be downloaded." } });
        if (body.media_type === "CAROUSEL" && String(body.children ?? "").split(",").length < 2) return send(res, 400, { error: { message: "A carousel needs children", code: 100 } });
        return send(res, 200, { id: `container-${id()}` });
      }
      if (path.startsWith("container-")) return send(res, 200, { status_code: ++state.igStatusChecks % 2 === 0 ? "FINISHED" : "IN_PROGRESS" });
      if (path === "1789/media_publish") return send(res, 200, { id: `igmedia-${id()}` });
      if (path === "1789") return send(res, 200, { username: "plinkmind" });
      if (path.startsWith("igmedia-") && path.endsWith("/insights")) return send(res, 200, { data: [{ name: "reach", values: [{ value: 1200 }] }, { name: "likes", values: [{ value: 85 }] }, { name: "comments", values: [{ value: 6 }] }, { name: "saved", values: [{ value: 14 }] }, { name: "shares", values: [{ value: 9 }] }] });
      if (path.startsWith("igmedia-")) return send(res, 200, { permalink: `https://www.instagram.com/p/${path}/` });
      return send(res, 404, { error: { message: `Unknown ${path}`, code: 100 } });
    }
    if (url.pathname === "/wa-files/photo.jpg") {
      if (req.headers.authorization !== `Bearer ${WA_TOKEN}`) return send(res, 401, {});
      const pic = await sharp({ create: { width: 300, height: 300, channels: 3, background: "#ffaa00" } }).jpeg().toBuffer();
      res.writeHead(200, { "content-type": "image/jpeg" });
      return res.end(pic);
    }

    // dev.to
    if (url.pathname === "/devto/articles") {
      if (req.headers["api-key"] !== DEVTO_KEY) return send(res, 401, { error: "unauthorized", status: 401 });
      const n = id();
      return send(res, 201, { id: Number(n), url: `https://dev.to/plinkmind/${body.article.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${n}` });
    }

    // GitHub contents API
    const gh = /^\/github\/repos\/([^/]+\/[^/]+)\/contents\/(.+)$/.exec(url.pathname);
    if (gh) {
      if (req.headers.authorization !== `Bearer ${GH_TOKEN}`) return send(res, 401, { message: "Bad credentials" });
      if (gh[1] !== "plinkmind/plinkmind.github.io") return send(res, 404, { message: "Not Found" });
      const path = decodeURIComponent(gh[2]);
      if (req.method === "GET") return state.ghFiles.has(path) ? send(res, 200, { sha: state.ghFiles.get(path).sha }) : send(res, 404, { message: "Not Found" });
      if (state.ghFiles.has(path) && body.sha !== state.ghFiles.get(path).sha) return send(res, 409, { message: "sha mismatch" });
      state.ghFiles.set(path, { sha: `sha-${id()}`, content: Buffer.from(body.content, "base64"), branch: body.branch, message: body.message });
      return send(res, 201, { content: { path } });
    }

    // LinkedIn
    if (url.pathname.startsWith("/rest/") || url.pathname.startsWith("/li-upload/")) {
      if (req.headers.authorization !== `Bearer ${LI_TOKEN}`) return send(res, 401, { message: "Invalid access token" });
      if (url.pathname.startsWith("/rest/") && !req.headers["linkedin-version"]) return send(res, 426, { message: "Missing LinkedIn-Version" });
      if (url.pathname === "/rest/images" && url.searchParams.get("action") === "initializeUpload") return send(res, 200, { value: { uploadUrl: `${base}/li-upload/img`, image: "urn:li:image:C4D" } });
      if (url.pathname === "/rest/videos" && url.searchParams.get("action") === "initializeUpload") {
        const size = body.initializeUploadRequest.fileSizeBytes;
        const half = Math.floor(size / 2);
        return send(res, 200, { value: { video: "urn:li:video:V1", uploadToken: "", uploadInstructions: [{ uploadUrl: `${base}/li-upload/v1`, firstByte: 0, lastByte: half - 1 }, { uploadUrl: `${base}/li-upload/v2`, firstByte: half, lastByte: size - 1 }] } });
      }
      if (url.pathname === "/rest/videos" && url.searchParams.get("action") === "finalizeUpload") return send(res, 200, {});
      if (url.pathname.startsWith("/li-upload/")) return send(res, 201, {}, { etag: `etag-${url.pathname.split("/").pop()}` });
      if (url.pathname === "/rest/posts") {
        res.writeHead(201, { "x-restli-id": "urn:li:share:777" });
        return res.end();
      }
    }
    send(res, 404, { error: "not found" });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
  return { url: base, requests, state, close: () => new Promise((r) => server.close(r)) };
}
