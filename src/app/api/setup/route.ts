import { z } from "zod";
import { createProject } from "@/ads/projects";
import { analyseNew } from "@/market/analyse";
import { LlmError, resetLlmFailover, testLlmConnection } from "@/ai/llm";
import { ApiError, parseBody, route } from "@/lib/api";
import { logActivity } from "@/lib/activity";
import { rateLimit } from "@/lib/rate-limit";
import { LLM_PRESETS, saveSecret, setSetting } from "@/lib/settings";
import { requiredDone, setupChecklist } from "@/workspace/setup";
import { currentWorkspace } from "@/workspace/context";

/** What this workspace has set up. Only done or not and where to set it up: never a key. */
export const GET = route(async () => {
  const items = await setupChecklist();
  return { items, requiredDone: requiredDone(items), owner: currentWorkspace().owner };
});

/** The providers the short setup offers: a free plan, one key, and a model that is already chosen. */
const QUICK = ["gemini", "groq"] as const;

const input = z.object({
  provider: z.enum(QUICK).optional(),
  apiKey: z.string().trim().max(500).optional(),
  website: z.string().trim().max(300).optional(),
});

/** Everything a new user needs, in one step: checks the AI key, saves it, and starts learning the company from its website. */
export const POST = route(async (req) => {
  rateLimit("setup", 20, 60000);
  const { provider, apiKey, website } = await parseBody(req, input);
  const done = Object.fromEntries((await setupChecklist()).map((i) => [i.id, i.done]));
  if (!done.ai && !(provider && apiKey)) throw new ApiError(400, "Paste your AI key.", "VALIDATION", { apiKey: "Paste your AI key." });
  if (!done.company && !website) throw new ApiError(400, "Enter your website address.", "VALIDATION", { website: "Enter your website address." });

  let note: string | null = null;
  if (!done.ai && provider && apiKey) {
    const { label, model, baseUrl } = LLM_PRESETS[provider];
    try {
      await testLlmConnection({ provider, model, baseUrl, apiKey, useTools: true, fromEnv: false, problem: null });
    } catch (err) {
      if (!(err instanceof LlmError)) throw err;
      // Google answers a wrong key with "bad request", others with "not allowed".
      if (["AUTH", "BAD_REQUEST"].includes(err.code)) {
        const message = `${label} did not accept this key. Copy the whole key again and paste it here.`;
        throw new ApiError(400, message, "BAD_KEY", { apiKey: message });
      }
      if (err.code === "NETWORK") throw err;
      // Busy or out of its allowance says nothing against the key, so nobody is stopped here for it.
      note = `${label} is busy right now, so the key could not be checked. It is saved, and the team tries again by itself.`;
    }
    await setSetting("llm", { provider, model, baseUrl, useTools: true });
    await saveSecret("llm.apiKey", apiKey);
    await setSetting("integration_tests", {});
    resetLlmFailover();
    await logActivity({ action: "AI provider connected", detail: label, actor: "user" });
  }
  // After the key: reading the website already needs the AI.
  if (!done.company && website) await createProject(website, [], undefined, analyseNew);
  return { ok: true, note };
});
