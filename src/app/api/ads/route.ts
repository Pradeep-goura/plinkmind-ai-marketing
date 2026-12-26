import { z } from "zod";
import { parseBody, route } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { createProject, listProjects } from "@/ads/projects";
import { analyseNew } from "@/market/analyse";
import { readAccounts } from "@/instagram/accounts";

export const GET = route(async () => listProjects());

const input = z.object({
  url: z.string().trim().min(4, "Enter the brand's website address.").max(300),
  competitors: z.array(z.string().trim().min(1).max(80)).max(6).default([]),
  instagram: z.string().trim().max(200).default(""),
  references: z.array(z.string().trim().max(200)).max(20).default([]),
});

export const POST = route(async (req) => {
  rateLimit("ads-create", 10, 60000);
  const body = await parseBody(req, input);
  // Checked first, so a mistyped account does not leave a half-made brand behind.
  return createProject(body.url, body.competitors, readAccounts(body.instagram, body.references), analyseNew);
});
