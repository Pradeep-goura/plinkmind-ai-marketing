// The whole analysis from one website link, with nothing else asked: the website check, the market and competitors,
// Instagram accounts, visibility and leads. Each part is saved as it finishes, and one that fails is said plainly.
import { eq } from "drizzle-orm";
import { fetchPublic } from "@/ads/brand-scan";
import { sayFor, type Say } from "@/ads/log";
import { startJob } from "@/ads/projects";
import { runResearch } from "@/ads/research";
import { buildProfile, describeFunnel, latestProfile } from "@/cmo/weekly/profile";
import { getDb, schema } from "@/db";
import { changeStyle } from "@/instagram/accounts";
import { linkProblem } from "@/instagram/read";
import { runStudy } from "@/instagram/study";
import { logActivity } from "@/lib/activity";
import { ApiError } from "@/lib/api";
import { getMetaConfig } from "@/lib/settings";
import { instagramInHits, instagramLinks, MAX_COMPETITORS } from "./competitors";
import { searchKind, webSearch } from "./search";
import { ownResults, refreshMarket } from "./weekly";

const FRESH = 30 * 86400000;

async function project(id: string) {
  const db = await getDb();
  return (await db.select().from(schema.adProjects).where(eq(schema.adProjects.id, id)))[0];
}

const why = (err: unknown) => (err instanceof Error ? err.message.slice(0, 200) : "unknown error");

/** The brand's own account from its website, and its competitors' accounts to learn from. What the owner typed always stays. */
export async function findInstagram(id: string, say: Say) {
  const p = await project(id);
  if (!p?.brand) return;
  const now = p.instagram;
  let own = now?.own ?? "";
  const live = (await searchKind()) === "live";
  if (!own) {
    own = (await fetchPublic(p.brand.url).then((x) => instagramLinks(x.body)[0], () => undefined)) ?? "";
    if (!own && live) own = instagramInHits(p.brand.name, await webSearch(`${p.brand.name} instagram`, 5)) ?? "";
  }
  let references = now?.references ?? [];
  if (!references.length) {
    const found: string[] = [];
    for (const c of (p.research?.competitors ?? []).slice(0, MAX_COMPETITORS)) {
      const handle = c.instagram ?? (live && c.checked ? instagramInHits(c.name, await webSearch(`${c.name} instagram`, 5)) : null);
      if (handle && handle !== own && !found.includes(handle)) found.push(handle);
    }
    references = found;
  }
  if (!own && !references.length) return void (await say("No Instagram accounts were found on the websites. You can add them by hand."));
  await changeStyle(id, (s) => ({ ...s, own: s.own || own, references: s.references.length ? s.references : references }));
  await say(`Instagram accounts: ${[own ? `@${own} (yours)` : "", ...references.map((r) => `@${r}`)].filter(Boolean).join(", ")}`);
  if (now?.guide) return; // Studying again would replace the guide in use. The owner does that with a button.
  const blocked = linkProblem(await getMetaConfig());
  if (blocked) return void (await say(`Their posts were not studied. ${blocked} Screenshots work too.`));
  await runStudy(id, say).then(() => say("Instagram style guide ready"), (err) => say(`The Instagram study did not finish: ${why(err)}`));
}

export async function runAnalysis(id: string, say: Say, competitors?: string[]) {
  const db = await getDb();
  const p = await project(id);
  if (!p?.brand) throw new ApiError(400, "The website could not be read, so there is nothing to analyse yet.", "NO_BRAND");
  const saved = await latestProfile(id);
  const fresh = saved?.seo.answers && Date.now() - saved.createdAt.getTime() < FRESH && !competitors;
  const profile = fresh ? saved : await buildProfile(id, p.brand, p.url, (t) => say(t)).catch(async (err) => {
    await say(`The website check did not finish: ${why(err)}`);
    return saved;
  });
  const siteFacts = profile ? `${describeFunnel(profile.funnel)} SEO ${profile.seo.score}/100. Problems: ${profile.seo.issues.map((i) => i.problem).join("; ") || "none"}. Missing for AI search: ${(profile.seo.answers ?? []).filter((c) => !c.ok).map((c) => c.label).join("; ") || "nothing"}.` : "";
  const research = await runResearch(p.brand, competitors ?? p.competitorNames, say, { siteFacts, results: await ownResults(id) });
  // The names the owner typed are kept as typed. Ones the team found are found again next time.
  await db.update(schema.adProjects).set({ research, ...(competitors ? { competitorNames: competitors } : {}), updatedAt: new Date() }).where(eq(schema.adProjects.id, id));
  await say(`Research done: ${research.competitors.length} competitors, ${research.personas.length} audiences${research.swot ? ", SWOT ready" : ""}`);
  await findInstagram(id, say).catch((err) => say(`Instagram accounts could not be searched: ${why(err)}`));
  await refreshMarket(id, say).catch((err) => say(`Leads and visibility did not finish: ${why(err)}`));
  await logActivity({ action: "Market analysis finished", detail: `${p.name}: ${research.competitors.map((c) => c.name).join(", ").slice(0, 200) || "no competitors found"}`, actor: "ads" });
}

/** Runs in the background. With competitors given (even none), everything is looked at again. */
export async function startAnalysis(id: string, competitors?: string[]) {
  const p = await project(id);
  if (!p) throw new ApiError(404, "Brand not found.", "NOT_FOUND");
  if (!p.brand) throw new ApiError(400, "Scan the brand's website first.", "NO_BRAND");
  startJob(id, "researching", () => runAnalysis(id, sayFor(id), competitors));
}

/** Follows the first scan of a new brand. The brand is usable already, so a failure here is told and does not undo it. */
export const analyseNew = (id: string) => runAnalysis(id, sayFor(id)).catch((err) => sayFor(id)(`The analysis did not finish: ${why(err)} Press "Analyse everything" to try again.`));
