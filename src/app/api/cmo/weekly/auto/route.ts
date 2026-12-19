import { z } from "zod";
import { parseBody, route } from "@/lib/api";
import { setAuto } from "@/cmo/weekly/start";

export const POST = route(async (req) => {
  const { adProjectId, on } = await parseBody(req, z.object({ adProjectId: z.string().uuid(), on: z.boolean() }));
  await setAuto(adProjectId, on);
  return { on };
});
