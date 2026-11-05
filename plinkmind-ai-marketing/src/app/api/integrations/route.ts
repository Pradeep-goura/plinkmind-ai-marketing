import { z } from "zod";
import { LlmError, testLlmConnection } from "@/ai/llm";
import { ApiError, parseBody, route } from "@/lib/api";
import { logActivity } from "@/lib/activity";
import { listIntegrations, saveTestResult } from "@/services/integrations";

export const GET = route(async () => listIntegrations());

export const POST = route(async (req) => {
  const { id } = await parseBody(req, z.object({ id: z.string() }));
  if (id !== "llm") throw new ApiError(400, "This integration has no connection test.", "VALIDATION");
  try {
    const result = await testLlmConnection();
    const message = `Connected to ${result.model} in ${result.ms} ms.`;
    await saveTestResult("llm", true, message);
    await logActivity({ action: "AI connection test passed", detail: result.model, actor: "user" });
    return { ok: true, message };
  } catch (err) {
    const message = err instanceof LlmError ? err.message : "The connection test failed.";
    await saveTestResult("llm", false, message);
    await logActivity({ level: "warn", action: "AI connection test failed", detail: message, actor: "user" });
    return { ok: false, message };
  }
});
