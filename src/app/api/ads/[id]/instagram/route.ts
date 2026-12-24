// A brand's Instagram style: its accounts (PUT), the study (POST) and the style guide (PATCH).
import { z } from "zod";
import { ApiError, parseBody, route } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { saveAccounts } from "@/instagram/accounts";
import { guideInput, saveGuide, startStudy } from "@/instagram/study";

const accounts = z.object({ own: z.string().trim().max(200).default(""), references: z.array(z.string().trim().max(200)).max(20).default([]) });

export const PUT = route<{ id: string }>(async (req, { id }) => {
  const body = await parseBody(req, accounts);
  return saveAccounts(id, body.own, body.references);
});

export const POST = route<{ id: string }>(async (_req, { id }) => {
  rateLimit("instagram-study", 4, 60000);
  await startStudy(id);
  return { ok: true };
});

export const PATCH = route<{ id: string }>(async (req, { id }) => {
  const body = await parseBody(req, guideInput.partial());
  if (!Object.keys(body).length) throw new ApiError(400, "Nothing to save.", "VALIDATION");
  return saveGuide(id, body);
});
