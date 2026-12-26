// One route for each step of an ads project: scan, research, generate, remix, apply-brand, launch, live, pause and results.
import { z } from "zod";
import { ApiError, parseBody, route } from "@/lib/api";
import { logActivity } from "@/lib/activity";
import { rateLimit } from "@/lib/rate-limit";
import { getSetting, setSetting } from "@/lib/settings";
import { AD_FORMATS, getProject } from "@/ads/generate";
import { goLive, launchAds, pauseAds, pauseCampaign, setTargetCost, syncResults } from "@/ads/launch";
import { startGenerate, startJob, startRemix, startScan } from "@/ads/projects";
import { startAnalysis } from "@/market/analyse";
import { runCommand } from "@/ads/command";
import { deleteCreator, generateCreators, makePortrait, updateCreator } from "@/ads/creators";

const generateInput = z.object({
  count: z.coerce.number().int().min(1).max(12).default(6),
  formats: z.array(z.enum(AD_FORMATS)).min(1, "Choose at least one format.").default(["static", "meme"]),
  persona: z.string().trim().max(120).optional(),
  useAiImages: z.boolean().default(false),
  note: z.string().trim().max(600).optional(),
  creatorId: z.string().uuid().optional(),
});

const creatorFields = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  persona: z.string().trim().max(200).optional(),
  look: z.string().trim().min(10).max(800).optional(),
  style: z.string().trim().max(200).optional(),
  voice: z.string().trim().max(200).optional(),
});

const remixInput = z.object({
  text: z.string().trim().min(20, "Paste the competitor ad's text (at least a sentence).").max(3000),
  competitor: z.string().trim().max(120).optional(),
  count: z.coerce.number().int().min(1).max(6).default(3),
  useAiImages: z.boolean().default(false),
});

const launchInput = z.object({
  adIds: z.array(z.string().uuid()).min(1, "Select at least one ad.").max(30),
  dailyBudget: z.coerce.number().positive("Enter a daily budget above 0."),
  countries: z.array(z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "Use two-letter country codes, such as IN or US.")).min(1).max(25),
  link: z.string().trim().max(500).optional(),
});

export const POST = route<{ id: string; action: string }>(async (req, { id, action }) => {
  switch (action) {
    case "scan": {
      rateLimit("ads-scan", 10, 60000);
      const p = await getProject(id);
      const { url } = await parseBody(req, z.object({ url: z.string().trim().max(300).optional() }));
      startScan(id, url || p.url);
      return { ok: true };
    }
    case "research": {
      rateLimit("ads-research", 6, 60000);
      const { competitors } = await parseBody(req, z.object({ competitors: z.array(z.string().trim().min(1).max(80)).max(6).optional() }));
      await startAnalysis(id, competitors ?? (await getProject(id)).competitorNames);
      return { ok: true };
    }
    case "generate": {
      rateLimit("ads-generate", 6, 60000);
      await getProject(id);
      startGenerate(id, await parseBody(req, generateInput));
      return { ok: true };
    }
    case "remix": {
      rateLimit("ads-generate", 6, 60000);
      await getProject(id);
      startRemix(id, await parseBody(req, remixInput));
      return { ok: true };
    }
    case "apply-brand": {
      const p = await getProject(id);
      if (!p.brand) throw new ApiError(400, "Scan the website first.", "NO_BRAND");
      const current = await getSetting<Record<string, unknown>>("brand", {});
      await setSetting("brand", { ...current, primary: p.brand.palette.primary, ink: p.brand.palette.ink });
      await logActivity({ action: "Brand colors applied", detail: `${p.brand.palette.primary} and ${p.brand.palette.ink} from ${p.name}`, actor: "user" });
      return { ok: true };
    }
    case "launch": {
      rateLimit("ads-launch", 5, 60000);
      await launchAds(id, await parseBody(req, launchInput));
      return { ok: true };
    }
    case "live": {
      const { confirmBudget } = await parseBody(req, z.object({ confirmBudget: z.coerce.number() }));
      await goLive(id, confirmBudget);
      return { ok: true };
    }
    case "pause": {
      const { adIds } = await parseBody(req, z.object({ adIds: z.array(z.string().uuid()).max(50).optional() }));
      if (adIds?.length) return { paused: await pauseAds(id, adIds) };
      await pauseCampaign(id);
      return { ok: true };
    }
    case "ask": {
      rateLimit("ads-ask", 20, 60000);
      const { message } = await parseBody(req, z.object({ message: z.string().trim().min(2, "Type an instruction.").max(2000) }));
      return runCommand(id, message);
    }
    case "creators": {
      rateLimit("ads-generate", 6, 60000);
      const { count } = await parseBody(req, z.object({ count: z.coerce.number().int().min(1).max(4).default(2) }));
      await getProject(id);
      startJob(id, "generating", async () => {
        await generateCreators(id, count);
      });
      return { ok: true };
    }
    case "creator-portrait": {
      rateLimit("ads-rerender", 10, 60000);
      const { creatorId } = await parseBody(req, z.object({ creatorId: z.string().uuid() }));
      return { resourceId: await makePortrait(id, creatorId) };
    }
    case "creator-update": {
      const { creatorId, fields } = await parseBody(req, z.object({ creatorId: z.string().uuid(), fields: creatorFields }));
      await updateCreator(id, creatorId, fields);
      return { ok: true };
    }
    case "creator-delete": {
      const { creatorId } = await parseBody(req, z.object({ creatorId: z.string().uuid() }));
      await deleteCreator(id, creatorId);
      return { ok: true };
    }
    case "target": {
      const { targetCpa } = await parseBody(req, z.object({ targetCpa: z.number().positive("Enter a cost above 0.").max(1e9).nullable() }));
      await setTargetCost(id, targetCpa);
      return { ok: true };
    }
    case "results": {
      rateLimit("ads-results", 10, 60000);
      return syncResults(id);
    }
    default:
      throw new ApiError(404, "Unknown action.", "NOT_FOUND");
  }
});
