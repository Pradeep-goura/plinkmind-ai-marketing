import { z } from "zod";
import { parseBody, route } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { generateSceneImage } from "@/media/scene-image";

const input = z.object({
  sceneIndex: z.coerce.number().int().min(0).max(19),
  prompt: z.string().trim().min(5, "Describe the picture.").max(2000),
});

export const POST = route<{ id: string }>(async (req, { id }) => {
  rateLimit("scene-image", 10, 60000);
  const { sceneIndex, prompt } = await parseBody(req, input);
  return generateSceneImage(id, sceneIndex, prompt);
});
