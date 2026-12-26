// TEST ONLY. A local server that imitates the parts of Freefield this app calls, with its real door rules:
// the passcode is traded for a cookie, and each visitor sees only their own runs. Never used by the app.
import { createHmac } from "node:crypto";
import { createServer } from "node:http";

export const STUB_PASSCODE = "stub-door";

export async function startStubFreefield({ video, image }) {
  const state = { passcode: STUB_PASSCODE, down: false, limit: null, runs: new Map(), posts: [], logins: 0, needs: {}, liteNeeds: null, failNext: null };
  const aspect = { id: "aspect", type: "select", options: ["16:9 (Widescreen)", "9:16 (Portrait Widescreen)", "1:1 (Square)", "21:9 (Ultrawide)"].map((value) => ({ value })), default: "16:9 (Widescreen)" };
  const prompt = { id: "prompt", type: "textarea", required: true };
  const duration = { id: "duration", type: "slider", min: 2, max: 10, default: 5 };
  const enhance = { id: "enhance", type: "toggle", default: true };
  const side = (id) => ({ id, type: "select", options: [768, 1024, 1280, 1536].map((value) => ({ value })), default: 1024 });
  const file = (id) => ({ id, type: "image", required: true });
  const app = (id, type, inputs) => ({ id, name: id, runnable: true, inputs, outputs: [{ type }], needs: state.needs[id] ?? null, lite: { needs: state.liteNeeds } });
  const catalogue = () => [
    app("video-t2v", "video", [prompt, duration, enhance, aspect]),
    app("video", "video", [file("image"), prompt, duration, aspect]),
    app("z-image", "image", [prompt, side("width"), side("height")]),
    app("face-swap", "image", [file("face"), file("photo"), prompt]),
  ];
  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { "content-type": "application/json", ...headers });
    res.end(JSON.stringify(body));
  };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://stub");
    const chunks = [];
    for await (const c of req) chunks.push(c);
    if (state.down) return res.writeHead(530, { "content-type": "text/html" }).end("<h1>Tunnel error 1033</h1>");
    const door = createHmac("sha256", state.passcode).update("freefield-visitor").digest("hex");
    if (url.searchParams.get("key") === state.passcode) {
      state.logins++;
      return res.writeHead(303, { "set-cookie": `ff_key=${door}; Path=/; HttpOnly; Secure`, location: url.pathname }).end();
    }
    const cookies = Object.fromEntries((req.headers.cookie ?? "").split("; ").map((c) => c.split("=")));
    if (cookies.ff_key !== door) return send(res, 401, { error: "this demo needs its passcode" });
    const me = cookies.ff_vid;
    const [, , area, id, sub, arg] = url.pathname.split("/");
    if (area === "apps" && !id) return send(res, 200, { apps: catalogue(), lite_here: true });
    if (area === "apps" && sub === "run") {
      if (state.limit) return send(res, 429, { error: state.limit });
      const form = await new Request("http://stub", { method: "POST", headers: req.headers, body: Buffer.concat(chunks) }).formData();
      const fields = Object.fromEntries([...form].map(([k, v]) => [k, typeof v === "string" ? v : { name: v.name, type: v.type, size: v.size }]));
      const run = { id: `run${state.posts.length + 1}`, app: id, me, checks: 0, error: state.failNext };
      state.failNext = null;
      state.posts.push({ app: id, variant: url.searchParams.get("variant"), fields });
      state.runs.set(run.id, run);
      return send(res, 202, { id: run.id, status: "starting", outputs: [] });
    }
    if (area === "history") {
      const run = state.runs.get(id);
      if (!run || run.me !== me) return send(res, 404, { error: "unknown run" });
      const type = run.app === "z-image" ? "image" : "video";
      if (sub === "files") return res.writeHead(200, { "content-type": `${type}/x` }).end(arg === "out-0" ? (type === "image" ? image : video) : "");
      if (run.checks++ === 0) return send(res, 200, { id, status: "running", outputs: [] });
      if (run.error) return send(res, 200, { id, status: "failed", outputs: [], error: { message: run.error } });
      return send(res, 200, { id, status: "succeeded", outputs: [{ file: "out-0", type }] });
    }
    return send(res, 404, { error: "not found" });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { state, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => (server.closeAllConnections(), server.close(r))) };
}
