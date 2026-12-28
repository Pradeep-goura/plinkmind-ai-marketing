import { z } from "zod";
import { brandLook } from "@/ads/brand";
import { getStrategy, MAX_STRATEGY, saveStrategy, strategyCompany } from "@/cmo/strategy";
import { parseBody, route } from "@/lib/api";
import { logActivity } from "@/lib/activity";

const id = z.uuid("Choose a company from the list.").nullish();

/** The owner's own marketing strategy for one company. */
export const GET = route(async (req) => {
  const company = await strategyCompany(id.parse(req.nextUrl.searchParams.get("company") || null));
  return { text: await getStrategy(company), company: brandLook(company).name, max: MAX_STRATEGY };
});

const input = z.object({ company: id, text: z.string().trim().max(MAX_STRATEGY, `Use at most ${MAX_STRATEGY.toLocaleString("en-IN")} characters. Keep the parts the team must follow.`) });

export const PUT = route(async (req) => {
  const body = await parseBody(req, input);
  const company = await strategyCompany(body.company);
  await saveStrategy(company, body.text);
  await logActivity({ action: body.text ? "Own marketing strategy saved" : "Own marketing strategy removed", detail: brandLook(company).name, actor: "user" });
});
