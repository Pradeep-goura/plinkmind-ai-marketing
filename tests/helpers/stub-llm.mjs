// TEST ONLY. A local HTTP server that speaks the OpenAI chat format so tests exercise the real
// network path, without a paid key. It is never imported by the application.
import { createServer } from "node:http";

/** Default behavior: echoes what it received so tests can prove real outputs were passed along. */
export function defaultBrain(req, state) {
  const system = req.messages[0].content;
  if (state.failStrategy && system.includes("Marketing Strategy specialist")) return { httpStatus: 400, message: "Simulated provider failure" };
  const lastUser = [...req.messages].reverse().find((m) => m.role === "user")?.content ?? "";

  if (system.includes("Decide how to handle")) {
    if (/^hello/i.test(lastUser)) return { content: JSON.stringify({ mode: "answer", reply: "Hello from the Commander." }) };
    return {
      content: JSON.stringify({
        mode: "workflow",
        title: "Test campaign",
        create_campaign: /campaign/i.test(lastUser) ? { name: "WebAR for real estate", objective: "Awareness", audience: "Real estate companies", market: "India", channels: ["Instagram"], kpis: "Reach" } : null,
        tasks: [
          { key: "research", agent_id: "research", title: "Research audience", instructions: "Research it", depends_on: [], review: false },
          { key: "strategy", agent_id: "strategy", title: "Define angle", instructions: "Define it", depends_on: ["research"], review: false },
          { key: "social", agent_id: "social", title: "Write posts", instructions: "Write posts", depends_on: ["strategy"], review: true },
        ],
      }),
    };
  }
  if (system.includes("You study one Instagram account")) return { content: JSON.stringify({ look: "Soft grey light and one object.", hooks: ["Opens on the object"], formats: ["One product"], whyItWorked: ["Likely: one clear subject"] }) };
  if (system.includes("one short style guide")) {
    return { content: JSON.stringify({ summary: "One calm subject in soft light.", colours: "Grey with one accent", typography: "Small and clean", composition: "Half the frame is empty", pictures: "Matt surfaces in gradient light", captions: "One short line", hooks: ["Show the result first"], formats: ["Single product"], reels: ["Move in the first second"], avoid: ["Crowded frames"], layout: "editorial", font: "serif" }) };
  }
  if (system.includes("Review a specialist")) return { content: JSON.stringify({ approved: true, issues: [], revision_instructions: "" }) };
  if (system.includes("Consolidate your team")) {
    return { content: JSON.stringify({ summary: "All agents finished.", final_markdown: `# Consolidated package\n\n${lastUser.slice(0, 3000)}`, conflicts: [], next_actions: ["Review the drafts"] }) };
  }
  if (system.includes("chatting directly")) return { content: `Chat reply from agent. You said: ${lastUser}` };

  const agent = system.includes("Market Research specialist") ? "research" : system.includes("Marketing Strategy specialist") ? "strategy" : system.includes("Social Media") ? "social" : system.includes("Video and Reels") ? "video" : system.includes("Creative Design") ? "creative" : "other";
  state.counter = (state.counter ?? 0) + 1;
  const marker = `MARKER-${agent}-${state.counter}`;
  const output = {
    summary: `${agent} finished ${marker}`,
    body_markdown: `Work by ${agent}. ${marker}. Received: ${/MARKER-[a-z]+-\d+/.exec(lastUser)?.[0] ?? "nothing"}`,
    deliverables: agent === "social" ? [{ title: "Instagram post", content_type: "social_post", platform: "Instagram", body: `Post copy ${marker}` }] : [],
    evidence: [{ claim: "Buyers want previews", status: "assumption", source: null }],
    open_questions: [],
    image_prompts: agent === "creative" ? ["A clean render of a phone showing WebAR furniture"] : undefined,
    video_plan: agent === "video" ? {
      objective: "Awareness", audience: "Furniture retailers", concept: "Show WebAR", hook: "See it before you buy",
      scenes: [
        { durationSec: 2, voiceover: "See the sofa in your room.", onScreenText: "See it first", visual: "Phone in living room" },
        { durationSec: 2, voiceover: "No app needed.", onScreenText: "No app needed", visual: "QR scan" },
      ],
      shotList: ["Phone close-up"], editingInstructions: "Fast cuts", musicSuggestion: "Light", socialCaption: "Caption", callToAction: "Visit", alternativeHooks: ["Hook B"], performanceMetrics: ["Completion rate"],
    } : null,
  };
  return { content: JSON.stringify(output) };
}

export function startStubLlm(port = 0) {
  const state = { requests: [], brain: defaultBrain, delayMs: 0, memo: {} };
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", async () => {
      if (req.url === "/__health") return res.end("ok");
      if (req.url === "/__control") {
        Object.assign(state.memo, JSON.parse(raw));
        return res.end("ok");
      }
      if (req.headers.authorization !== "Bearer stub-key") {
        res.writeHead(401, { "content-type": "application/json" });
        return res.end(JSON.stringify({ error: { message: "bad key" } }));
      }
      const body = JSON.parse(raw);
      state.requests.push(body);
      if (state.delayMs) await new Promise((r) => setTimeout(r, state.delayMs));
      const reply = state.brain(body, state.memo);
      if (reply.httpStatus) {
        res.writeHead(reply.httpStatus, { "content-type": "application/json" });
        return res.end(JSON.stringify({ error: { message: reply.message ?? "error" } }));
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          model: body.model,
          choices: [{ finish_reason: reply.finish_reason ?? "stop", message: { role: "assistant", content: reply.content ?? null, tool_calls: reply.tool_calls } }],
          usage: { prompt_tokens: 100, completion_tokens: 50 },
        }),
      );
    });
  });
  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => {
      const address = server.address();
      resolve({ state, url: `http://127.0.0.1:${address.port}/v1`, close: () => new Promise((r) => server.close(r)) });
    });
  });
}

// `node tests/helpers/stub-llm.mjs 4010` runs it on its own for browser tests.
if (process.argv[1]?.endsWith("stub-llm.mjs")) {
  startStubLlm(Number(process.argv[2] || 4010)).then((s) => console.log(`Stub LLM on ${s.url}`));
}
