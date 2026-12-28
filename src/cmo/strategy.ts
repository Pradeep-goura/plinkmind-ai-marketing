// The owner's own marketing strategy. It is optional: with none, the Strategist writes one. With one, every agent
// that plans, writes, reviews or makes ads follows it. Each company has its own.
import { desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { isOwnBrand } from "@/ads/brand";
import { background } from "@/ai/compact";
import { ApiError } from "@/lib/api-error";
import { getSetting, setSetting } from "@/lib/settings";
import { currentWorkspace } from "@/workspace/context";

type Project = typeof schema.adProjects.$inferSelect;

export const MAX_STRATEGY = 12000;
/** This much is always sent. The rest is left out only for an AI plan too small to take it. */
const ALWAYS = 3000;

const strategyKey = (p: Project | null) => (!p || isOwnBrand(p) ? "strategy" : `strategy.${p.id}`);

/** The company a strategy is for: the one chosen, else the owner's own, else the one added last. */
export async function strategyCompany(id?: string | null): Promise<Project | null> {
  const db = await getDb();
  if (id) {
    const [chosen] = await db.select().from(schema.adProjects).where(eq(schema.adProjects.id, id));
    if (!chosen) throw new ApiError(404, "Company not found.", "NOT_FOUND");
    return chosen;
  }
  const all = await db.select().from(schema.adProjects).orderBy(desc(schema.adProjects.createdAt));
  return (currentWorkspace().owner ? all.find(isOwnBrand) : all[0]) ?? null;
}

export async function getStrategy(p: Project | null): Promise<string> {
  // Outside the owner's workspace there is no company before the first one is added, so there is no strategy either.
  if (!p && !currentWorkspace().owner) return "";
  return (await getSetting<{ text?: string }>(strategyKey(p), {})).text ?? "";
}

export async function saveStrategy(p: Project | null, text: string): Promise<void> {
  if (!p && !currentWorkspace().owner) throw new ApiError(400, "Add your company's website first.", "NO_COMPANY");
  await setSetting(strategyKey(p), { text: text.trim() });
}

/** The strategy as instructions for an agent. Empty when the owner gave none. */
export async function strategyText(p: Project | null): Promise<string> {
  const text = await getStrategy(p);
  if (!text) return "";
  return [
    `The owner's own marketing strategy. Follow it before your own ideas: its audience, positioning, messages, channels, offers and timing. Fill in only what it leaves open, and say so when it conflicts with the goal. It never lifts the rules on honest claims, money and approval.\n<owner_strategy>\n${text.slice(0, ALWAYS)}\n</owner_strategy>`,
    text.length > ALWAYS ? background("The rest of the owner's strategy", text.slice(ALWAYS)) : "",
  ].filter(Boolean).join("\n");
}

/** For work that names no company, such as a chat with a specialist. */
export const workspaceStrategyText = async () => strategyText(await strategyCompany());
