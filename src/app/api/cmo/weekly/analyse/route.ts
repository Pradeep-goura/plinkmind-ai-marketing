import { z } from "zod";
import { parseBody, route } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { analyseBusiness } from "@/cmo/weekly/start";

export const POST = route(async (req) => {
  rateLimit("cmo-analyse", 5, 60000);
  const { adProjectId } = await parseBody(req, z.object({ adProjectId: z.string().uuid().nullish() }));
  return analyseBusiness(adProjectId ?? null);
});
