// Tracked website links. Analytics tools read the utm_ values, so a visit can be traced to the post that brought it.
const slug = (t: string, max: number) => t.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").slice(0, max).replace(/^-+|-+$/g, "");

export const campaignSlug = (weekId: string, idea: string) => [weekId.toLowerCase(), slug(idea, 40)].filter(Boolean).join("-");

/** The page a post sends people to. Anything outside the company's own website falls back to its homepage. */
export function landingPage(wanted: string | undefined, site: string) {
  const home = new URL(/^https?:\/\//i.test(site) ? site : `https://${site}`);
  const bare = (h: string) => h.replace(/^www\./, "");
  try {
    const u = new URL(wanted || "/", home);
    return bare(u.host) === bare(home.host) && /^https?:$/.test(u.protocol) ? u.toString() : home.toString();
  } catch {
    return home.toString();
  }
}

export function trackedLink(page: string, o: { channel: string; campaign: string; ref: string; format: string }) {
  const u = new URL(page);
  u.searchParams.set("utm_source", o.channel === "devto" ? "dev.to" : o.channel);
  u.searchParams.set("utm_medium", ["instagram", "linkedin"].includes(o.channel) ? "social" : "content");
  u.searchParams.set("utm_campaign", o.campaign);
  u.searchParams.set("utm_content", slug(`${o.ref}-${o.format}`, 40));
  return u.toString();
}

export const trackedLinks = (page: string, o: { channels: string[]; campaign: string; ref: string; format: string }) =>
  Object.fromEntries(o.channels.map((channel) => [channel, trackedLink(page, { ...o, channel })]));
