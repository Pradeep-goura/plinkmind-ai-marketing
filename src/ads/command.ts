// The command box: a person types what they want, the agent picks one action and starts it.
// Spending actions (launching, going live) are deliberately not available here. Those need the Launch tab.
import { z } from "zod";
import { getDb, schema } from "@/db";
import { eq } from "drizzle-orm";
import { ApiError } from "@/lib/api";
import { aiJson, asList, asText } from "./ai";
import { generateCreators } from "./creators";
import { AD_FORMATS, getProject } from "./generate";
import { agentLog, AGENT_NAME } from "./log";
import { startGenerate, startJob, startRemix, startScan } from "./projects";
import { startAnalysis } from "@/market/analyse";
import { syncResults } from "./launch";
import { currentWorkspace } from "@/workspace/context";

const decisionSchema = z.object({
  action: z.enum(["scan", "research", "generate", "remix", "creators", "results", "answer"]).catch("answer"),
  reply: z.unknown().transform(asText),
  url: z.unknown().transform(asText).optional(),
  competitors: z.unknown().transform(asList).optional(),
  count: z.coerce.number().int().min(1).max(12).catch(4).optional(),
  formats: z.unknown().transform((v) => asList(v).filter((f) => (AD_FORMATS as readonly string[]).includes(f))).optional(),
  persona: z.unknown().transform(asText).optional(),
  creator: z.unknown().transform(asText).optional(),
  text: z.unknown().transform(asText).optional(),
  note: z.unknown().transform(asText).optional(),
});

export async function runCommand(projectId: string, message: string) {
  const p = await getProject(projectId);
  await agentLog(p.id, message, "user");
  const db = await getDb();
  const ads = await db.select({ status: schema.ads.status, format: schema.ads.format, verdict: schema.ads.verdict }).from(schema.ads).where(eq(schema.ads.projectId, p.id));
  const count = (pred: (a: (typeof ads)[number]) => boolean) => ads.filter(pred).length;
  const context = {
    brand: p.brand ? { name: p.brand.name, oneLiner: p.brand.oneLiner, audience: p.brand.audience } : null,
    research: p.research ? { competitors: p.research.competitors.map((c) => c.name), audiences: p.research.personas.map((x) => x.name), angles: p.research.angles.map((a) => a.name), gaps: p.research.gaps } : null,
    creators: p.creators.map((c) => ({ name: c.name, persona: c.persona })),
    ads: { total: ads.length, toReview: count((a) => a.status === "draft"), approved: count((a) => a.status === "approved"), inMeta: count((a) => a.status === "launched" || a.status === "paused"), winners: count((a) => a.verdict === "winner") },
    campaign: p.meta?.campaignId ? { live: Boolean(p.meta.live), dailyBudget: p.meta.dailyBudget } : null,
    recentLessons: p.learnings.slice(-5).map((l) => `${l.kind}: ${l.summary}`),
  };
  const d = await aiJson({
    purpose: "ads command",
    temperature: 0.2,
    schema: decisionSchema,
    system: `You are ${AGENT_NAME}, the ads agent on the AI CMO's team inside ${currentWorkspace().owner ? "Plinkmind AI Marketing" : "the company's AI marketing app"}. A marketer gives you an instruction. Choose exactly one action:
- "scan": read the brand's website again. Optional "url".
- "research": research competitors and audiences. Optional "competitors" list.
- "generate": make ads. "count" (1 to 12), "formats" from ${AD_FORMATS.join(", ")}, optional "persona", optional "creator" (a creator's name), optional "note" with any extra direction. Video ads are filmed and rendered automatically.
- "remix": write original ads from a competitor ad. "text" is the competitor ad's text, which must be in the message.
- "creators": design new AI creators. "count" (1 to 4).
- "results": read the latest results from Meta.
- "answer": just reply, for questions, advice or anything else.
You cannot launch ads, go live, change budgets or spend money. If asked, use "answer" and say the marketer does that on the Launch tab, where they confirm the budget.
"reply" is always one or two short, friendly sentences to the marketer, in the language they wrote in, saying what you are doing or answering them. Never claim something is done before it is.`,
    prompt: `Current state: ${JSON.stringify(context)}\n\nMarketer: ${message}`,
  });

  const formats = d.formats?.length ? d.formats : ["static", "meme"];
  const creator = d.creator ? p.creators.find((c) => c.name.toLowerCase() === d.creator!.toLowerCase()) : undefined;
  try {
    switch (d.action) {
      case "scan":
        startScan(p.id, d.url && /\./.test(d.url) ? d.url : p.url);
        break;
      case "research":
        await startAnalysis(p.id, d.competitors?.length ? d.competitors.slice(0, 6) : p.competitorNames);
        break;
      case "generate":
        if (!p.brand) throw new ApiError(400, "Scan the brand's website first.", "NO_BRAND");
        startGenerate(p.id, { count: d.count ?? 4, formats, persona: d.persona || undefined, note: d.note || undefined, useAiImages: false, creatorId: creator?.id });
        break;
      case "remix":
        if (!d.text || d.text.length < 20) throw new ApiError(400, "Paste the competitor ad's text in your message, and I will remix it.", "VALIDATION");
        startRemix(p.id, { text: d.text, count: Math.min(d.count ?? 3, 6), useAiImages: false });
        break;
      case "creators":
        startJob(p.id, "generating", async () => {
          await generateCreators(p.id, Math.min(d.count ?? 2, 4));
        });
        break;
      case "results":
        await syncResults(p.id);
        break;
    }
  } catch (err) {
    const reply = err instanceof Error ? err.message : "That did not work.";
    await agentLog(p.id, reply, "agent");
    return { action: "answer", reply };
  }
  await agentLog(p.id, d.reply || "On it.", "agent");
  return { action: d.action, reply: d.reply };
}
