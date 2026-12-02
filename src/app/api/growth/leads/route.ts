import { z } from "zod";
import { parseBody, route } from "@/lib/api";
import { addManualLead } from "@/growth/engine";

export const POST = route(async (req) => {
  const body = await parseBody(
    req,
    z.object({
      kind: z.enum(["founder", "brand", "local"]),
      name: z.string().trim().max(200).default(""),
      company: z.string().trim().max(200).default(""),
      email: z.string().trim().email("Enter a valid email address.").or(z.literal("")).optional(),
      website: z.string().trim().max(300).optional(),
      phone: z.string().trim().max(40).optional(),
      notes: z.string().trim().max(2000).optional(),
    }).refine((v) => v.name || v.company, "Give a name or a company."),
  );
  return addManualLead({ ...body, email: body.email || null, website: body.website ? (/^https?:\/\//.test(body.website) ? body.website : `https://${body.website}`) : null });
});
