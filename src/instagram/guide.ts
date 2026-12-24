// Gives a brand's Instagram style guide to everyone who makes something for it: the CMO's team, Ember, the
// specialist agents, the picture prompts and the text on pictures and reels.
import { desc, isNotNull } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { CreativeStyle, InstagramGuide, InstagramStyle } from "@/db/schema";
import { isOwnBrand } from "@/ads/brand";
import { currentWorkspace } from "@/workspace/context";

type WithStyle = { instagram?: InstagramStyle | null } | null | undefined;

/** The look of a post when the brand has no guide of its own yet. */
export const DEFAULT_STYLE: CreativeStyle = { layout: "quiet", font: "clean" };

const guideOf = (p: WithStyle): InstagramGuide | null => (p?.instagram?.guide?.on ? p.instagram.guide : null);

/** The guide as instructions for an agent. Empty when there is none, or the owner turned it off. */
export function styleText(p: WithStyle): string {
  const g = guideOf(p);
  if (!g) return "";
  const line = (label: string, text: string) => (text ? `- ${label}: ${text}` : "");
  const items = (label: string, list: string[]) => (list.length ? `- ${label}:\n${list.map((x) => `  - ${x}`).join("\n")}` : "");
  return [
    "Instagram style guide for this brand, learned from the accounts its owner admires. Follow it for every post, reel, ad and picture prompt. Use its methods with this brand's own product, facts, colours and words. Never copy or name another account, its slogans, logo, people or pictures.",
    line("In short", g.summary),
    line("Colours", g.colours),
    line("Lettering", g.typography),
    line("Composition", g.composition),
    line("Pictures", g.pictures),
    line("Captions", g.captions),
    items("Ways to open that work", g.hooks),
    items("Formats that work", g.formats),
    items("Reels", g.reels),
    items("Avoid", g.avoid),
  ].filter(Boolean).join("\n");
}

/** Added to every picture prompt for the brand. */
export const pictureLook = (p: WithStyle) => guideOf(p)?.pictures || undefined;

/** How text is set on this brand's pictures, or undefined when it has no guide. */
export const creativeStyle = (p: WithStyle): CreativeStyle | undefined => guideOf(p)?.style;

/** The guide for work that names no brand, such as a chat with a specialist: the workspace's own company. */
export async function workspaceStyleText(): Promise<string> {
  const db = await getDb();
  const all = await db.select().from(schema.adProjects).where(isNotNull(schema.adProjects.instagram)).orderBy(desc(schema.adProjects.createdAt));
  // In the owner's workspace other companies can be marketed too, and their style is not Plinkmind's.
  return styleText(all.find((p) => guideOf(p) && (!currentWorkspace().owner || isOwnBrand(p))));
}
