// Which company a piece of work is for. The app can market other companies too, and their work must never carry
// Plinkmind's logo, colours, files or lessons, or go out on Plinkmind's own accounts.
import type { schema } from "@/db";
import type { BrandLook } from "@/db/schema";

type Project = Pick<typeof schema.adProjects.$inferSelect, "id" | "name" | "url" | "brand">;

export const OWN_SITE = "plinkmind.world";
/** Read when no brand has been scanned yet. Set CMO_WEBSITE to use another site, or to nothing to skip the scan. */
export const defaultSite = () => (process.env.CMO_WEBSITE ?? OWN_SITE).trim();

export const hostOf = (url: string) => {
  try {
    return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
};

/** True for the owner's own company. With no brand chosen, the work is the owner's. */
export function isOwnBrand(p: Project | null | undefined) {
  return !p || /plinkmind/i.test(`${p.brand?.name ?? p.name} ${hostOf(p.url)}`);
}

/** The name, website and colours that go on posts and videos. */
export function brandLook(p: Project | null | undefined): BrandLook {
  if (!p || isOwnBrand(p)) return { name: "Plinkmind", site: OWN_SITE, own: true };
  return { name: (p.brand?.name || p.name).slice(0, 60), site: hostOf(p.brand?.url || p.url), own: false, primary: p.brand?.palette?.primary, ink: p.brand?.palette?.ink };
}

/** Lessons from one company's posts are kept apart from another's. */
export const lessonsKey = (p: Project | null | undefined) => (!p || isOwnBrand(p) ? "cmo.learnings" : `cmo.learnings.${p.id}`);
