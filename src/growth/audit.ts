// Checks a business's website the way a customer would, and lists the exact gaps a message can mention.
// It also picks up a contact email from the site when the listing had none.
import { fetchPublic } from "@/ads/brand-scan";
import type { LeadGap } from "@/db/schema";

export type Audit = { gaps: LeadGap[]; emails: string[]; phones: string[]; title: string; reachable: boolean };

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const NOT_EMAIL = /\.(png|jpe?g|gif|webp|svg|css|js)$|@\dx\.|example\.|sentry|wixpress|domain\.com/i;

export function emailsIn(html: string): string[] {
  const found = new Set<string>();
  for (const m of html.matchAll(/mailto:([^"'?>\s]+)/gi)) found.add(decodeURIComponent(m[1]).toLowerCase());
  for (const m of html.replace(/<[^>]+>/g, " ").matchAll(EMAIL)) found.add(m[0].toLowerCase());
  return [...found].filter((e) => !NOT_EMAIL.test(e) && e.length < 80);
}

const has = (html: string, re: RegExp) => re.test(html);

export async function auditWebsite(website: string | null): Promise<Audit> {
  if (!website) return { gaps: [{ key: "no_website", text: "No website is listed, so people who search for the business online find nothing to visit." }], emails: [], phones: [], title: "", reachable: false };
  const started = Date.now();
  let page: { url: string; body: string };
  try {
    page = await fetchPublic(website);
  } catch {
    return { gaps: [{ key: "site_down", text: `The website (${website}) did not open when we checked it, so visitors may see an error.` }], emails: [], phones: [], title: "", reachable: false };
  }
  const ms = Date.now() - started;
  const html = page.body;
  const gaps: LeadGap[] = [];
  if (!page.url.startsWith("https://")) gaps.push({ key: "no_https", text: "The website opens without a secure (https) connection, so browsers mark it \"Not secure\"." });
  if (!has(html, /<meta[^>]+name=["']viewport["']/i)) gaps.push({ key: "not_mobile", text: "The website is not set up for phones, so it shows tiny and hard to use on mobile." });
  const title = /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1]?.trim() ?? "";
  if (!title || title.length < 8) gaps.push({ key: "no_title", text: "The page has no proper title, which hurts how it shows up on Google." });
  if (!has(html, /<meta[^>]+name=["']description["']/i)) gaps.push({ key: "no_description", text: "There is no search description, so Google shows a random snippet instead of a clear pitch." });
  if (ms > 5000) gaps.push({ key: "slow", text: `The home page took about ${Math.round(ms / 1000)} seconds to load, and many visitors leave before that.` });
  if (!has(html, /wa\.me\/|api\.whatsapp\.com|whatsapp:\/\//i)) gaps.push({ key: "no_whatsapp", text: "There is no WhatsApp chat button, which is how most customers in India prefer to ask questions." });
  if (!has(html, /instagram\.com\/|facebook\.com\/|linkedin\.com\//i)) gaps.push({ key: "no_social", text: "The website does not link to any social media pages." });
  let emails = emailsIn(html);
  const phones = [...new Set([...html.matchAll(/tel:([+\d\s-]{8,})/gi)].map((m) => m[1].replace(/\s+/g, "")))];
  if (!emails.length) {
    // Many sites keep the address on a contact page.
    const href = /href=["']([^"']*contact[^"']*)["']/i.exec(html)?.[1];
    if (href) {
      try {
        const contact = await fetchPublic(new URL(href, page.url).toString());
        emails = emailsIn(contact.body);
      } catch {
        /* no contact page, no email */
      }
    }
  }
  if (!emails.length && !phones.length) gaps.push({ key: "no_contact", text: "The website shows no email or phone number to contact the business." });
  const host = new URL(page.url).hostname.replace(/^www\./, "");
  // An address on the business's own domain is the best one to write to.
  emails.sort((a, b) => Number(b.endsWith(host)) - Number(a.endsWith(host)));
  return { gaps, emails: emails.slice(0, 3), phones: phones.slice(0, 2), title, reachable: true };
}
