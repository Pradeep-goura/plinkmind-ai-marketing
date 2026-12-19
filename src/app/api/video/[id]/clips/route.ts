import { z } from "zod";
import { parseBody, route } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { firstReadyVideo, VIDEO_PRESETS } from "@/lib/settings";
import { listClips, startClip } from "@/media/ai-clips";
import { supportsStartImage } from "@/media/ai-video";

export const GET = route<{ id: string }>(async (_req, { id }) => {
  const [clips, { cfg }] = await Promise.all([listClips(id), firstReadyVideo()]);
  return {
    clips,
    provider: {
      ready: !cfg.problem,
      problem: cfg.problem,
      label: cfg.provider ? VIDEO_PRESETS[cfg.provider].name : null,
      model: cfg.model,
      cost: cfg.provider ? VIDEO_PRESETS[cfg.provider].cost : null,
      startImage: supportsStartImage(cfg.provider),
    },
  };
});

const inputSchema = z.object({
  sceneIndex: z.coerce.number().int().min(0).max(19),
  prompt: z.string().trim().min(5, "Describe what the clip should show.").max(2000).optional(),
  useSceneImage: z.boolean().default(false),
});

export const POST = route<{ id: string }>(async (req, { id }) => {
  rateLimit("ai-clip", 6, 60000);
  const input = await parseBody(req, inputSchema);
  return startClip({ projectId: id, ...input });
});
