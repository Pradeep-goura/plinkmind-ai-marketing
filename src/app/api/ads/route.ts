import { z } from "zod";
import { parseBody, route } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { createProject, listProjects } from "@/ads/projects";

export const GET = route(async () => listProjects());

const input = z.object({
  url: z.string().trim().min(4, "Enter the brand's website address.").max(300),
  competitors: z.array(z.string().trim().min(1).max(80)).max(6).default([]),
});

export const POST = route(async (req) => {
  rateLimit("ads-create", 10, 60000);
  const body = await parseBody(req, input);
  return createProject(body.url, body.competitors);
});
