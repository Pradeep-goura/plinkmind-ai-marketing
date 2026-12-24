// The check before a post goes out (Gate 2): what goes where, the exact text, and what is wrong with it.
// Everything here is measured by code. A "block" stops the approval, a "warn" is for the owner to judge.
import { access } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { bufferChannelsOf, channelText, usesAi, type Choices, type Post } from "@/buffer/queue";
import { getStorage } from "@/lib/storage";

export type Issue = { level: "block" | "warn"; text: string };
export type Route = { channel: string; via: "buffer" | "reminder" | "auto" | "you"; name?: string; text: string };
export type Review = { routes: Route[]; issues: Issue[]; aiLabel: boolean };

/** Buffer's published limits, which follow the networks' own. Counted the way Buffer counts: an emoji is two. */
const MAX_TEXT: Record<string, number> = { instagram: 2196, linkedin: 3000 };
const NAME: Record<string, string> = { instagram: "Instagram", linkedin: "LinkedIn", devto: "dev.to", blog: "Blog" };
const MB = 1048576;

const PRICE = /(?:[$€£₹]|(?:rs\.?|inr|usd|eur)\s)\s?\d[\d,.]*|\d[\d,.]*\s?%\s?(?:off|discount)/gi;
const digits = (s: string) => s.replace(/[^\d.]/g, "").replace(/\.0+$|\.$/g, "");

/** Prices and discounts in the text that appear nowhere in what we know about the company. */
export function unknownPrices(text: string, known: string) {
  const have = new Set((known.match(/\d[\d,.]*/g) ?? []).map(digits));
  return [...new Set((text.match(PRICE) ?? []).map((p) => p.trim().replace(/[.,]$/, "")))].filter((p) => !have.has(digits(p)));
}

/** Phrases the owner never wants to see, one per line or between commas. */
export const forbidden = (text: string, neverSay: string) => neverSay.split(/[\n,;]+/).map((p) => p.trim()).filter((p) => p.length > 2 && text.toLowerCase().includes(p.toLowerCase()));

export type ReviewFacts = { own: boolean; choices: Choices; publishMode: "auto" | "whatsapp"; neverSay: string; known: string; now?: Date };

export async function reviewPost(post: Post, f: ReviewFacts): Promise<Review> {
  const db = await getDb();
  const issues: Issue[] = [];
  const add = (level: Issue["level"], text: string) => issues.push({ level, text });
  const buffered = bufferChannelsOf(post, f.choices);
  const routes: Route[] = post.channels.map((channel) => {
    const choice = f.choices[channel];
    if (buffered.includes(channel)) return { channel, via: channel === "instagram" && choice.type === "profile" ? "reminder" : "buffer", name: choice.name, text: channelText(post, channel) };
    if (channel === "devto" || channel === "blog") return { channel, via: f.own ? "auto" : "you", text: "" };
    return { channel, via: f.own && f.publishMode === "auto" ? "auto" : "you", text: channelText(post, channel) };
  });

  for (const r of routes) {
    const name = NAME[r.channel] ?? r.channel;
    const max = MAX_TEXT[r.channel];
    if (max && r.text.length > max) add("block", `The ${name} text has ${r.text.length} characters, with its hashtags and link. The limit is ${max}.`);
    if (r.channel === "instagram" && post.format !== "story" && !post.caption.trim()) add("warn", "The Instagram caption is empty.");
    if (r.channel === "linkedin" && !post.linkedinText.trim()) add("warn", "The LinkedIn text is empty.");
    if (r.channel === "linkedin" && !post.article && Object.keys(post.trackedLinks).length && !post.trackedLinks.linkedin) add("warn", "The LinkedIn post has no tracked link, so its visits cannot be counted.");
    if (r.via === "reminder") add("warn", "This is a personal Instagram profile. Buffer cannot post there by itself, so it reminds you on your phone. A professional account posts automatically.");
  }
  if (routes.some((r) => r.channel === "instagram") && post.hashtags.length > 5) add("warn", `There are ${post.hashtags.length} hashtags. Instagram allows 5, so only the first 5 are used.`);

  const slides = post.format === "carousel" ? [post.resourceId, ...post.extraResourceIds] : [post.resourceId];
  if (post.format === "carousel" && (slides.length < 2 || slides.length > 10)) add("block", `A carousel needs 2 to 10 slides. This one has ${slides.length}.`);
  for (const [i, id] of slides.entries()) {
    const which = slides.length > 1 ? `Slide ${i + 1}` : "The picture or video";
    const [file] = id ? await db.select().from(schema.resources).where(eq(schema.resources.id, id)) : [];
    if (!file?.storageKey || !(await access(getStorage().localPath(file.storageKey)).then(() => true, () => false))) {
      add("block", `${which} is missing.`);
      continue;
    }
    if (buffered.length && (file.sizeBytes ?? 0) > 100 * MB) add("block", `${which} is larger than the 100 MB the app can send to Buffer.`);
  }

  const text = [post.caption, post.linkedinText, post.onImageText, ...post.scenes.map((s) => `${s.onScreenText} ${(s as { voiceover?: string }).voiceover ?? ""}`)].join("\n");
  for (const p of forbidden(text, f.neverSay)) add("warn", `It says "${p}", which is on your "never say" list.`);
  for (const p of unknownPrices(text, f.known)) add("warn", `"${p}" is not among the prices and offers the app knows. Check that it is true.`);
  if (post.scheduledAt && post.scheduledAt <= (f.now ?? new Date())) add("warn", "Its time has passed. It goes out a few minutes after you approve it.");
  return { routes, issues, aiLabel: buffered.includes("instagram") && (await usesAi(post)) };
}
