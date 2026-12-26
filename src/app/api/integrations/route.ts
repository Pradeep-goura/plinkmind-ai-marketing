import { z } from "zod";
import { LlmError, testLlmConnection } from "@/ai/llm";
import { ApiError, parseBody, route } from "@/lib/api";
import { logActivity } from "@/lib/activity";
import { testFreefield } from "@/media/freefield";
import { freefieldInUse, listIntegrations, saveTestResult } from "@/services/integrations";
import { MetaError, testMeta } from "@/ads/meta";
import { testWhatsApp } from "@/cmo/whatsapp";
import { graph as metaGraph } from "@/ads/meta";
import { getMetaConfig } from "@/lib/settings";

export const GET = route(async () => listIntegrations());

export const POST = route(async (req) => {
  const { id } = await parseBody(req, z.object({ id: z.string() }));
  if (id === "meta-ads") {
    try {
      const r = await testMeta();
      const message = `Connected to ad account "${r.account}" (${r.currency}) and Page "${r.page}".`;
      await saveTestResult("meta-ads", true, message);
      await logActivity({ action: "Meta connection test passed", detail: r.account, actor: "user" });
      return { ok: true, message };
    } catch (err) {
      const message = err instanceof MetaError ? err.message : "The Meta connection test failed.";
      await saveTestResult("meta-ads", false, message);
      return { ok: false, message };
    }
  }
  if (id === "freefield") {
    try {
      const uses = await freefieldInUse();
      if (!uses.length) throw new Error("Freefield is not set up. Add its address in Settings.");
      const message = `Connected. ${(await Promise.all(uses.map((u) => testFreefield(u.cfg, u.kind)))).join(" ")}`;
      await saveTestResult(id, true, message);
      return { ok: true, message };
    } catch (err) {
      const message = err instanceof Error ? err.message : "The test failed.";
      await saveTestResult(id, false, message);
      return { ok: false, message };
    }
  }
  if (id === "whatsapp" || id === "instagram") {
    try {
      let message: string;
      if (id === "whatsapp") {
        await testWhatsApp();
        message = "Sent you a test message on WhatsApp.";
      } else {
        const cfg = await getMetaConfig();
        const acc = await metaGraph<{ username?: string }>(cfg, "GET", cfg.instagramUserId, { fields: "username" });
        message = `Connected to Instagram account @${acc.username ?? cfg.instagramUserId}.`;
      }
      await saveTestResult(id, true, message);
      return { ok: true, message };
    } catch (err) {
      const message = err instanceof Error ? err.message : "The test failed.";
      await saveTestResult(id, false, message);
      return { ok: false, message };
    }
  }
  if (id !== "llm" && id !== "llm-backup") throw new ApiError(400, "This integration has no connection test.", "VALIDATION");
  try {
    const result = await testLlmConnection(id === "llm" ? "main" : "backup");
    const message = `Connected to ${result.model} in ${result.ms} ms.`;
    await saveTestResult(id, true, message);
    await logActivity({ action: "AI connection test passed", detail: result.model, actor: "user" });
    return { ok: true, message };
  } catch (err) {
    const message = err instanceof LlmError ? err.message : "The connection test failed.";
    await saveTestResult(id, false, message);
    await logActivity({ level: "warn", action: "AI connection test failed", detail: message, actor: "user" });
    return { ok: false, message };
  }
});
