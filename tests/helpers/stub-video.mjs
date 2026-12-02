// TEST ONLY. A local HTTP server that imitates the Gemini Interactions, Zhipu BigModel, fal.ai queue and
// Replicate prediction APIs, so tests exercise the real network path without a paid key. Never used by the app.
import { createServer } from "node:http";

export const STUB_VIDEO_KEY = "stub-video-key";

/**
 * Starts the stub. `video` is the MP4 it hands back. Each job reports "running" on its first check,
 * then finishes, so tests also cover polling. Prompts containing BLOCKED fail, and INSTANT finishes at once.
 */
export async function startStubVideo(video) {
  const requests = [];
  const jobs = new Map();
  const busy = { zhipu: 0 };
  let counter = 0;
  let base = "";

  const send = (res, status, body) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const readBody = (req) =>
    new Promise((resolve) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => resolve(raw ? JSON.parse(raw) : null));
    });
  const promptOf = (body) => {
    if (typeof body?.input === "string") return body.input;
    if (Array.isArray(body?.input)) return body.input.map((p) => p.text ?? "").join(" ");
    return body?.prompt ?? body?.input?.prompt ?? "";
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://stub");
    const body = req.method === "POST" ? await readBody(req) : null;
    requests.push({ method: req.method, path: url.pathname, query: url.search, headers: req.headers, body });

    if (url.pathname === "/files/clip.mp4") {
      requests.push({ method: "GET", path: `/files/clip.mp4${url.search}`, headers: req.headers, body: null });
      res.writeHead(200, { "content-type": "video/mp4", "content-length": video.length });
      return res.end(video);
    }

    // Pixabay video API: the key travels in the query string.
    if (url.pathname === "/pixabay/videos/") {
      requests.push({ method: "GET", path: `${url.pathname}${url.search}`, headers: req.headers, body: null });
      if (url.searchParams.get("key") !== "pixabay-key") return send(res, 400, "[ERROR 400] Invalid or missing API key");
      // Video 202 is the only tall one, so it should be listed first for a vertical video.
      const hit = (id) => {
        const tall = id === 202;
        const size = (w, h, name) => ({ url: `${base}/files/clip.mp4?${name}`, width: tall ? h : w, height: tall ? w : h, size: 1000, thumbnail: `${base}/files/thumb-${id}-${name}.jpg` });
        return { id, pageURL: `https://pixabay.com/videos/clip-${id}/`, type: "film", tags: "factory", duration: 12, user: `maker${id}`, videos: { large: { url: "", width: 0, height: 0, size: 0, thumbnail: "" }, medium: size(1920, 1080, "medium"), small: size(1280, 720, "small"), tiny: size(960, 540, "tiny") } };
      };
      const id = url.searchParams.get("id");
      if (id) return send(res, 200, { total: 1, totalHits: 1, hits: [hit(Number(id))] });
      return send(res, 200, { total: 3, totalHits: 3, hits: [hit(201), hit(202), hit(203)] });
    }

    // Pexels video API
    if (url.pathname.startsWith("/pexels/")) {
      if (req.headers.authorization !== "pexels-key") return send(res, 401, { error: "Unauthorized" });
      const video = (id) => ({
        id,
        url: `https://www.pexels.com/video/clip-${id}/`,
        image: `${base}/files/thumb-${id}.jpg`,
        duration: 8,
        width: 1080,
        height: 1920,
        user: { name: `Creator ${id}`, url: "https://www.pexels.com/@creator" },
        video_files: [
          { quality: "hls", file_type: "video/mp4", width: null, height: null, link: `${base}/files/clip.m3u8` },
          { quality: "sd", file_type: "video/mp4", width: 360, height: 640, link: `${base}/files/clip.mp4?small` },
          { quality: "hd", file_type: "video/mp4", width: 1080, height: 1920, link: `${base}/files/clip.mp4?hd` },
          { quality: "uhd", file_type: "video/mp4", width: 2160, height: 3840, link: `${base}/files/clip.mp4?uhd` },
        ],
      });
      if (url.pathname === "/pexels/v1/videos/search") {
        const q = url.searchParams.get("query") ?? "";
        if (q.includes("nothing")) return send(res, 200, { videos: [] });
        return send(res, 200, { videos: [video(101), video(102), video(103)], query: q });
      }
      const id = Number(url.pathname.split("/").pop());
      return send(res, 200, video(id));
    }

    // Google Gemini Interactions API
    if (url.pathname.startsWith("/gemini/")) {
      if (req.headers["x-goog-api-key"] !== STUB_VIDEO_KEY) return send(res, 403, { error: { message: "API key not valid." } });
      if (req.method === "POST" && url.pathname === "/gemini/interactions") {
        if (body.model === "unknown-model") return send(res, 404, { error: { message: "Model not found." } });
        const id = `v1_${++counter}`;
        const prompt = promptOf(body);
        jobs.set(id, { checks: 0, prompt });
        if (prompt.includes("INSTANT")) return send(res, 200, { id, status: "completed", steps: [{ type: "model_output", content: [{ type: "video", mime_type: "video/mp4", data: video.toString("base64") }] }] });
        return send(res, 200, { id, status: "in_progress" });
      }
      const id = decodeURIComponent(url.pathname.split("/").pop());
      const job = jobs.get(id);
      if (!job) return send(res, 404, { error: { message: "Interaction not found." } });
      if (job.checks++ < 1) return send(res, 200, { id, status: "in_progress" });
      if (job.prompt.includes("BLOCKED")) return send(res, 200, { id, status: "failed", error: { message: "The prompt was blocked by a safety filter." } });
      // Like the real filter, Gemini alone refuses some videos of people, with no reason given.
      if (job.prompt.includes("PEOPLE")) return send(res, 200, { id, status: "failed" });
      return send(res, 200, { id, status: "completed", steps: [{ type: "user_input", content: [] }, { type: "model_output", content: [{ type: "video", mime_type: "video/mp4", uri: `${base}/gemini-files/clip.mp4` }] }] });
    }
    if (url.pathname === "/gemini-files/clip.mp4") {
      if (req.headers["x-goog-api-key"] !== STUB_VIDEO_KEY) return send(res, 403, { error: { message: "No access." } });
      res.writeHead(200, { "content-type": "video/mp4" });
      return res.end(video);
    }

    // Zhipu BigModel: POST /videos/generations, then GET /async-result/{id}
    if (url.pathname.startsWith("/zhipu/")) {
      if (req.headers.authorization !== `Bearer ${STUB_VIDEO_KEY}`) return send(res, 401, { error: { code: "1000", message: "Authentication failed" } });
      if (req.method === "POST" && url.pathname === "/zhipu/videos/generations") {
        // Like the real free model at busy hours: refuse with a Chinese "too busy" message.
        if (busy.zhipu > 0) {
          busy.zhipu--;
          return send(res, 429, { error: { code: "1305", message: "该模型当前访问量过大，请您稍后再试" } });
        }
        const id = `zp-${++counter}`;
        jobs.set(id, { checks: 0, prompt: promptOf(body) });
        return send(res, 200, { id, model: body.model, request_id: "r1", task_status: "PROCESSING" });
      }
      const id = url.pathname.split("/").pop();
      const job = jobs.get(id);
      if (!job) return send(res, 404, { error: { message: "Task not found" } });
      if (job.checks++ < 1) return send(res, 200, { model: "cogvideox-flash", task_status: "PROCESSING" });
      if (job.prompt.includes("BLOCKED")) return send(res, 200, { model: "cogvideox-flash", task_status: "FAIL" });
      return send(res, 200, { model: "cogvideox-flash", task_status: "SUCCESS", video_result: [{ url: `${base}/files/clip.mp4`, cover_image_url: `${base}/files/cover.png` }] });
    }

    // Agnes AI: POST /agnes/v1/videos, then GET /agnes/agnesapi?video_id=..&model_name=.. (or /agnes/v1/videos/{task})
    if (url.pathname.startsWith("/agnes/")) {
      if (req.headers.authorization !== `Bearer ${STUB_VIDEO_KEY}`) return send(res, 401, { error: { message: "Invalid API key" } });
      if (req.method === "POST" && url.pathname === "/agnes/v1/videos") {
        const n = ++counter;
        const prompt = promptOf(body);
        // LOSTID imitates the known bug where the result endpoint does not know the video_id.
        const videoId = prompt.includes("LOSTID") ? `lost-${n}` : `video_${n}`;
        jobs.set(`task_${n}`, { checks: 0, prompt });
        if (!prompt.includes("LOSTID")) jobs.set(videoId, jobs.get(`task_${n}`));
        return send(res, 200, { id: `task_${n}`, task_id: `task_${n}`, video_id: videoId, object: "video", status: "queued" });
      }
      const key = url.pathname === "/agnes/agnesapi" ? url.searchParams.get("video_id") : url.pathname.split("/").pop();
      const job = jobs.get(key);
      if (!job) return send(res, 404, { error: { message: "video not found" } });
      if (job.checks++ < 1) return send(res, 200, { id: key, status: "in_progress", progress: 40 });
      if (job.prompt.includes("BLOCKED")) return send(res, 200, { id: key, status: "failed", error: { message: "Prompt rejected by safety review" } });
      return send(res, 200, { id: key, status: "completed", progress: 100, url: `${base}/files/clip.mp4`, seconds: "5", size: "720x1280" });
    }

    // fal.ai queue API
    if (url.pathname.startsWith("/fal/")) {
      if (req.headers.authorization !== `Key ${STUB_VIDEO_KEY}`) return send(res, 401, { detail: "Invalid key" });
      if (req.method === "POST") {
        const id = `fal-${++counter}`;
        jobs.set(id, { checks: 0, prompt: promptOf(body) });
        return send(res, 200, { request_id: id, status_url: `${base}/fal/requests/${id}/status`, response_url: `${base}/fal/requests/${id}` });
      }
      const parts = url.pathname.split("/");
      const isStatus = parts.at(-1) === "status";
      const id = isStatus ? parts.at(-2) : parts.at(-1);
      const job = jobs.get(id);
      if (isStatus) {
        if (job.checks++ < 1) return send(res, 202, { status: "IN_PROGRESS", request_id: id });
        return send(res, 200, job.prompt.includes("BLOCKED") ? { status: "COMPLETED", request_id: id, error: "Content was flagged." } : { status: "COMPLETED", request_id: id });
      }
      return send(res, 200, { video: { url: `${base}/files/clip.mp4`, content_type: "video/mp4" }, seed: 1 });
    }

    // Replicate predictions API
    if (url.pathname.startsWith("/replicate/")) {
      if (req.headers.authorization !== `Bearer ${STUB_VIDEO_KEY}`) return send(res, 401, { detail: "Unauthenticated" });
      if (req.method === "POST") {
        const id = `rep-${++counter}`;
        jobs.set(id, { checks: 0, prompt: promptOf(body) });
        return send(res, 201, { id, status: "starting", urls: { get: `${base}/replicate/predictions/${id}` } });
      }
      const id = url.pathname.split("/").pop();
      const job = jobs.get(id);
      if (job.checks++ < 1) return send(res, 200, { id, status: "processing" });
      if (job.prompt.includes("BLOCKED")) return send(res, 200, { id, status: "failed", error: "NSFW content detected." });
      return send(res, 200, { id, status: "succeeded", output: `${base}/files/clip.mp4` });
    }
    send(res, 404, { error: "not found" });
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
  return { url: base, requests, jobs, busy, close: () => new Promise((r) => server.close(r)) };
}
