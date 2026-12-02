// The growth team's loop, the same for every routine: find, record, act, verify, follow up.
// Lead scans (social posts, founders, local businesses, brands), sending, follow-ups, the inbox,
// the daily report and the stuck-work monitor each run as a "routine" with its own run log.
import { and, asc, desc, eq, gte, inArray, isNotNull, lte, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { LeadGap } from "@/db/schema";
import { logActivity } from "@/lib/activity";
import { ApiError } from "@/lib/api";
import { getCmoConfig, getSetting, setSetting } from "@/lib/settings";
import { sendButtons, sendText } from "@/cmo/whatsapp";
import { auditWebsite } from "./audit";
import { getGrowthConfig, SOCIAL_DOMAINS, type GrowthConfig, type SocialPlatform } from "./config";
import { finalBody, newPart, readNewMail, sendEmail, type InboundMail } from "./mail";
import { findPlaces, PLACE_CATEGORIES, searchWeb, type SearchHit } from "./sources";
import { extractPeople, GROWTH_TEAM, judgePosts, readReply, writeFirstMessage, writeFollowUp } from "./writers";

export type Lead = typeof schema.leads.$inferSelect;
export type Routine = "social" | "founders" | "local" | "brands" | "send" | "followups" | "inbox" | "report";
export const ROUTINES: Routine[] = ["social", "founders", "local", "brands", "send", "followups", "inbox", "report"];

/** Lead statuses that are finished: nothing more will be sent to them. */
export const CLOSED = ["bounced", "unsubscribed", "skipped", "won", "lost", "no_reply", "done", "no_contact"];

/** WhatsApp is a convenience. If it is not set up, everything is still visible in the app. */
const notify = (fn: () => Promise<unknown>) => fn().catch(() => {});

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);

export function domainOf(value: string | null | undefined): string {
  if (!value) return "";
  const v = value.trim().toLowerCase();
  if (v.includes("@") && !v.includes("/")) return v.split("@")[1] ?? "";
  try {
    return new URL(/^https?:\/\//.test(v) ? v : `http://${v}`).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

const FREE_MAIL = new Set(["gmail.com", "yahoo.com", "yahoo.co.in", "outlook.com", "hotmail.com", "rediffmail.com", "icloud.com", "proton.me", "protonmail.com", "live.com"]);

function normalUrl(u: string) {
  try {
    const url = new URL(u);
    return `${url.hostname.replace(/^www\./, "")}${url.pathname.replace(/\/+$/, "")}`.toLowerCase();
  } catch {
    return u.toLowerCase();
  }
}

export async function leadLog(id: string, who: string, text: string) {
  const db = await getDb();
  const [l] = await db.select({ log: schema.leads.log }).from(schema.leads).where(eq(schema.leads.id, id));
  if (!l) return;
  await db.update(schema.leads).set({ log: [...l.log, { at: new Date().toISOString(), who, text: text.slice(0, 500) }].slice(-60), updatedAt: new Date() }).where(eq(schema.leads.id, id));
}

async function setLead(id: string, fields: Partial<Lead>) {
  const db = await getDb();
  const [row] = await db.update(schema.leads).set({ ...fields, updatedAt: new Date() }).where(eq(schema.leads.id, id)).returning();
  return row;
}

/** Saves a lead unless one with the same key exists. Returns null for a duplicate, so nobody is worked twice. */
export async function addLead(values: typeof schema.leads.$inferInsert): Promise<Lead | null> {
  const db = await getDb();
  const [row] = await db.insert(schema.leads).values(values).onConflictDoNothing({ target: schema.leads.dedupeKey }).returning();
  return row ?? null;
}

async function exists(dedupeKey: string) {
  const db = await getDb();
  return (await db.select({ id: schema.leads.id }).from(schema.leads).where(eq(schema.leads.dedupeKey, dedupeKey)).limit(1)).length > 0;
}

export async function suppress(value: string, reason: string) {
  const db = await getDb();
  await db.insert(schema.suppressions).values({ value: value.toLowerCase().trim(), reason }).onConflictDoNothing();
}

export async function isSuppressed(email: string) {
  const db = await getDb();
  const e = email.toLowerCase().trim();
  const rows = await db.select().from(schema.suppressions).where(inArray(schema.suppressions.value, [e, domainOf(e)]));
  return rows.length > 0;
}

/** Whether anyone at this company was already emailed. Free mail domains (gmail and so on) do not count as one company. */
async function domainContacted(email: string, exceptLeadId: string) {
  const d = domainOf(email);
  if (!d || FREE_MAIL.has(d)) return false;
  const db = await getDb();
  const rows = await db
    .select({ id: schema.outreachMessages.leadId })
    .from(schema.outreachMessages)
    .where(and(eq(schema.outreachMessages.direction, "out"), sql`lower(split_part(${schema.outreachMessages.address}, '@', 2)) = ${d}`));
  return rows.some((r) => r.id !== exceptLeadId);
}

/** Emails sent since local midnight, for the daily cap. */
async function sentToday(now: Date) {
  const offset = (await getCmoConfig()).utcOffsetMinutes;
  const local = new Date(now.getTime() + offset * 60000);
  const start = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - offset * 60000);
  const db = await getDb();
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.outreachMessages).where(and(eq(schema.outreachMessages.direction, "out"), eq(schema.outreachMessages.channel, "email"), gte(schema.outreachMessages.createdAt, start)));
  return r?.n ?? 0;
}

const facts = (l: Lead) => ({ kind: l.kind, name: l.name, company: l.company, role: l.role, website: l.website, city: l.city, category: l.category, reason: l.reason, postText: l.postText.slice(0, 1200), gaps: l.gaps.map((g) => ({ text: g.text })) });

/** First status for a fresh draft: waiting for the owner, or straight into the send queue. */
const draftedStatus = (cfg: GrowthConfig, hasEmail: boolean) => (hasEmail ? (cfg.sendMode === "auto" ? "approved" : "ready") : "ready");

/**
 * Drafts the first message. If the writer fails (a busy or weak model), the lead is kept with the reason,
 * so the owner can write it or try again; one failed draft never stops a scan.
 */
async function draftFirst(lead: Lead, cfg: GrowthConfig) {
  const channel = lead.email ? "email" : lead.phone ? "whatsapp" : "none";
  const attachmentId = lead.kind !== "local" ? cfg.attachmentId : null;
  try {
    const msg = await writeFirstMessage(facts(lead), Boolean(attachmentId));
    if (!msg.body.trim()) throw new Error("The writer returned an empty message.");
    return await setLead(lead.id, { subject: msg.subject, draft: msg.body, shortDraft: msg.short, channel, attachmentId, error: null, status: channel === "none" ? "no_contact" : draftedStatus(cfg, Boolean(lead.email)) });
  } catch (err) {
    const reason = err instanceof Error ? err.message : "unknown error";
    await leadLog(lead.id, GROWTH_TEAM.writer, `Could not draft the message: ${reason}`);
    return setLead(lead.id, { channel, attachmentId, status: channel === "none" ? "no_contact" : "ready", error: `The writer could not draft this message (${reason.slice(0, 200)}). Write it with Edit, or press Send to try drafting again.` });
  }
}

type Result = { summary: string; counts: Record<string, number>; report?: string };

// ---------- Routines ----------

async function socialScan(cfg: GrowthConfig): Promise<Result> {
  const platforms = cfg.social.platforms.filter((p) => SOCIAL_DOMAINS[p]);
  const domains = platforms.flatMap((p) => SOCIAL_DOMAINS[p]);
  const hits: SearchHit[] = [];
  const seen = new Set<string>();
  for (const keyword of cfg.social.keywords.slice(0, 8)) {
    for (const h of await searchWeb(keyword, { max: 8, timeRange: "week", domains })) {
      const key = normalUrl(h.url);
      if (seen.has(key) || (await exists(`post:${key}`))) continue;
      seen.add(key);
      hits.push(h);
    }
  }
  let found = 0, hot = 0;
  for (let i = 0; i < hits.length; i += 8) {
    const batch = hits.slice(i, i + 8);
    for (const j of await judgePosts(batch)) {
      const h = batch[j.index];
      const key = `post:${normalUrl(h.url)}`;
      if (!j.isLead) {
        // Remembered as seen, so the same post is not judged again tomorrow.
        await addLead({ kind: "social", source: platformOf(h.url), dedupeKey: key, postUrl: h.url, postText: h.content, status: "skipped", reason: "Not a lead", name: j.name });
        continue;
      }
      const lead = await addLead({ kind: "social", source: platformOf(h.url), dedupeKey: key, name: j.name, postUrl: h.url, postText: `${h.title}\n${h.content}`.trim(), heat: j.heat, score: Math.round(j.score), reason: j.need, draft: j.reply, channel: "social", status: "ready" });
      if (!lead) continue;
      found++;
      await leadLog(lead.id, GROWTH_TEAM.scout, `Found on ${lead.source}: ${j.need}`);
      if (j.heat === "hot") {
        hot++;
        await notify(() => sendButtons(`🔥 *Hot lead on ${lead.source}*\n${j.need}\n${h.url}\n\n*Suggested reply* (open the link, paste, post):\n${j.reply}`.slice(0, 1000), [{ id: `lead_done:${lead.id}`, title: "I replied" }, { id: `lead_skip:${lead.id}`, title: "Skip" }]));
      }
    }
  }
  return { summary: `Read ${hits.length} new public posts on ${platforms.join(", ")}: ${found} leads, ${hot} hot.`, counts: { posts: hits.length, leads: found, hot } };
}

function platformOf(url: string): string {
  const d = domainOf(url);
  return (Object.keys(SOCIAL_DOMAINS) as SocialPlatform[]).find((p) => SOCIAL_DOMAINS[p].some((x) => d === x || d.endsWith(`.${x}`))) ?? d;
}

/** Founders and brands: found through web search, then each company's website is read for a contact email. */
async function peopleScan(cfg: GrowthConfig, kind: "founder" | "brand"): Promise<Result> {
  const conf = kind === "founder" ? cfg.founders : cfg.brands;
  let added = 0, withEmail = 0, looked = 0;
  for (const query of conf.queries) {
    if (added >= conf.perRun) break;
    const hits = await searchWeb(query, { max: 8, timeRange: "month" });
    looked += hits.length;
    for (const p of await extractPeople(hits, kind)) {
      if (added >= conf.perRun) break;
      const domain = domainOf(p.website);
      const key = kind === "founder" ? `founder:${domain || slug(p.company)}:${slug(p.name)}` : `brand:${domain || slug(p.company)}`;
      if (await exists(key)) continue;
      let email = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(p.email) ? p.email.toLowerCase() : null;
      if (!email && p.website) {
        const audit = await auditWebsite(/^https?:\/\//.test(p.website) ? p.website : `https://${p.website}`).catch(() => null);
        email = audit?.emails[0] ?? null;
      }
      const lead = await addLead({ kind, source: "web", dedupeKey: key, name: p.name, company: p.company, role: p.role, website: p.website || null, email, reason: p.why, postUrl: p.source || null, heat: "warm", score: 50 });
      if (!lead) continue;
      added++;
      await leadLog(lead.id, GROWTH_TEAM.researcher, `Found ${p.name || p.company}${email ? `, email ${email}` : ", no public email yet"}.`);
      if (email && !(await isSuppressed(email))) {
        withEmail++;
        await draftFirst(lead, cfg);
        await leadLog(lead.id, GROWTH_TEAM.writer, "Drafted the first email.");
      } else {
        await setLead(lead.id, { status: "no_contact", notes: email ? "This address is on the do-not-contact list." : "No public email found. Add one by hand to reach them." });
      }
    }
  }
  return { summary: `Searched ${looked} results: ${added} new ${kind === "founder" ? "founders" : "brands"}, ${withEmail} with an email and a draft ready.`, counts: { results: looked, leads: added, drafts: withEmail } };
}

/** Local businesses, one place and category at a time, in the owner's order: the first place is covered before the next. */
async function localScan(cfg: GrowthConfig): Promise<Result> {
  const { places, categories, perRun } = cfg.local;
  const cats = categories.filter((c) => PLACE_CATEGORIES[c]);
  if (!places.length || !cats.length) return { summary: "Add at least one place and one business type under Setup.", counts: {} };
  const cursor = await getSetting<{ place: number; category: number }>("growth.localCursor", { place: 0, category: 0 });
  let p = cursor.place % places.length, c = cursor.category % cats.length;
  const place = places[p], category = cats[c];
  const all = await findPlaces(place, category);
  const fresh: typeof all = [];
  for (const b of all) if (!(await exists(`osm:${b.osmId}`))) fresh.push(b);
  const batch = fresh.slice(0, perRun);
  let drafted = 0, noContact = 0;
  for (const b of batch) {
    const audit = await auditWebsite(b.website).catch(() => ({ gaps: [] as LeadGap[], emails: [] as string[], phones: [] as string[] }));
    const email = b.email?.toLowerCase() ?? audit.emails[0] ?? null;
    const phone = b.phone ?? audit.phones[0] ?? null;
    const lead = await addLead({ kind: "local", source: "openstreetmap", dedupeKey: `osm:${b.osmId}`, company: b.name, website: b.website, email, phone, city: place, region: place.split(",").pop()?.trim() ?? "", category: PLACE_CATEGORIES[category].label, gaps: audit.gaps, reason: b.address, heat: audit.gaps.some((g) => g.key === "no_website" || g.key === "site_down") ? "warm" : "cold", score: Math.min(90, audit.gaps.length * 15) });
    if (!lead) continue;
    await leadLog(lead.id, GROWTH_TEAM.researcher, `Checked ${b.website ?? "(no website)"}: ${audit.gaps.length} gaps.`);
    if ((email && !(await isSuppressed(email))) || phone) {
      await draftFirst(lead, cfg);
      drafted++;
    } else {
      await setLead(lead.id, { status: "no_contact", notes: "No email or phone found." });
      noContact++;
    }
  }
  // When this category has nothing new left, move on; after the last category, the next place.
  if (fresh.length <= perRun) {
    c++;
    if (c >= cats.length) {
      c = 0;
      p = (p + 1) % places.length;
    }
  }
  await setSetting("growth.localCursor", { place: p, category: c });
  return { summary: `${PLACE_CATEGORIES[category].label} in ${place}: ${all.length} listed, ${batch.length} new checked, ${drafted} messages drafted, ${noContact} without contact details.`, counts: { listed: all.length, checked: batch.length, drafts: drafted, noContact } };
}

/** Sends a lead's approved first email, within the cap and the do-not-contact rules. */
async function sendFirst(lead: Lead, cfg: GrowthConfig, now: Date): Promise<"sent" | "held" | "blocked"> {
  if (!lead.email) return "blocked";
  if (await isSuppressed(lead.email)) {
    await setLead(lead.id, { status: "skipped", notes: "On the do-not-contact list." });
    return "blocked";
  }
  if (cfg.oncePerDomain && (await domainContacted(lead.email, lead.id))) {
    await setLead(lead.id, { status: "skipped", notes: "Someone at this company was already contacted." });
    await leadLog(lead.id, GROWTH_TEAM.writer, "Not sent: this company was already contacted.");
    return "blocked";
  }
  if (!lead.draft.trim()) {
    await setLead(lead.id, { status: "ready", error: "The email is empty. Write it with Edit, then send it." });
    return "blocked";
  }
  if ((await sentToday(now)) >= cfg.dailyEmailCap) return "held";
  const body = await finalBody(lead.draft);
  const db = await getDb();
  try {
    const { messageId } = await sendEmail({ to: lead.email, subject: lead.subject || `Hello from ${lead.company || "us"}`, body, attachmentId: lead.attachmentId });
    await db.insert(schema.outreachMessages).values({ leadId: lead.id, direction: "out", address: lead.email, subject: lead.subject, body, messageId, status: "sent" });
    await setLead(lead.id, { status: "sent", lastContactAt: now, followUpAt: new Date(now.getTime() + cfg.followUps.afterDays * 86400000), error: null });
    await leadLog(lead.id, GROWTH_TEAM.writer, `Emailed ${lead.email}.`);
    return "sent";
  } catch (err) {
    const message = (err as Error).message;
    await setLead(lead.id, { status: "failed", error: message.slice(0, 500) });
    await leadLog(lead.id, GROWTH_TEAM.writer, `Could not send: ${message}`);
    throw err;
  }
}

/** Sends approved first emails and approved replies. */
async function sendQueue(cfg: GrowthConfig, now: Date): Promise<Result> {
  const db = await getDb();
  const queue = await db.select().from(schema.leads).where(inArray(schema.leads.status, ["approved", "reply_approved"])).orderBy(desc(schema.leads.score), asc(schema.leads.createdAt)).limit(50);
  let sent = 0, held = 0, blocked = 0, replies = 0;
  for (const lead of queue) {
    if (lead.status === "reply_approved") {
      await sendReply(lead, now);
      replies++;
      continue;
    }
    const r = await sendFirst(lead, cfg, now);
    if (r === "sent") sent++;
    else if (r === "held") {
      held++;
      break;
    } else blocked++;
  }
  if (!queue.length) return { summary: "Nothing waiting to send.", counts: {} };
  return { summary: `Sent ${sent} first emails and ${replies} replies.${held ? ` The daily cap of ${cfg.dailyEmailCap} is reached; the rest go tomorrow.` : ""}${blocked ? ` ${blocked} held back by the do-not-contact rules.` : ""}`, counts: { sent, replies, blocked, capped: held } };
}

async function lastMessage(leadId: string, direction?: "in" | "out") {
  const db = await getDb();
  const rows = await db.select().from(schema.outreachMessages).where(direction ? and(eq(schema.outreachMessages.leadId, leadId), eq(schema.outreachMessages.direction, direction)) : eq(schema.outreachMessages.leadId, leadId)).orderBy(desc(schema.outreachMessages.createdAt)).limit(1);
  return rows[0] ?? null;
}

async function sendReply(lead: Lead, now: Date) {
  const incoming = await lastMessage(lead.id, "in");
  if (!lead.email || !lead.draft.trim()) return;
  const body = await finalBody(lead.draft);
  const subject = incoming?.subject ? (/^re:/i.test(incoming.subject) ? incoming.subject : `Re: ${incoming.subject}`) : `Re: ${lead.subject}`;
  const { messageId } = await sendEmail({ to: lead.email, subject, body, inReplyTo: incoming?.messageId ?? null });
  const db = await getDb();
  await db.insert(schema.outreachMessages).values({ leadId: lead.id, direction: "out", address: lead.email, subject, body, messageId, inReplyTo: incoming?.messageId ?? null, status: "sent" });
  await setLead(lead.id, { status: "conversation", lastContactAt: now, followUpAt: null });
  await leadLog(lead.id, GROWTH_TEAM.inbox, "Sent the reply.");
}

/** Follow-ups for emails without an answer, in the same thread. After the last one the lead is closed as no reply. */
async function followUps(cfg: GrowthConfig, now: Date): Promise<Result> {
  if (!cfg.followUps.enabled) return { summary: "Follow-ups are switched off.", counts: {} };
  const db = await getDb();
  const due = await db.select().from(schema.leads).where(and(eq(schema.leads.status, "sent"), isNotNull(schema.leads.followUpAt), lte(schema.leads.followUpAt, now))).limit(30);
  let sent = 0, closed = 0, held = 0;
  for (const lead of due) {
    if (lead.followUps >= cfg.followUps.max || !lead.email) {
      await setLead(lead.id, { status: "no_reply", followUpAt: null });
      closed++;
      continue;
    }
    if (await isSuppressed(lead.email)) {
      await setLead(lead.id, { status: "unsubscribed", followUpAt: null });
      continue;
    }
    if ((await sentToday(now)) >= cfg.dailyEmailCap) {
      held++;
      break;
    }
    const last = await lastMessage(lead.id, "out");
    const n = lead.followUps + 1;
    const msg = await writeFollowUp(facts(lead), n, last?.body ?? lead.draft);
    const body = await finalBody(msg.body);
    const subject = last?.subject ? (/^re:/i.test(last.subject) ? last.subject : `Re: ${last.subject}`) : lead.subject;
    const { messageId } = await sendEmail({ to: lead.email, subject, body, inReplyTo: last?.messageId ?? null });
    await db.insert(schema.outreachMessages).values({ leadId: lead.id, direction: "out", address: lead.email, subject, body, messageId, inReplyTo: last?.messageId ?? null, status: "sent" });
    await setLead(lead.id, { followUps: n, lastContactAt: now, followUpAt: new Date(now.getTime() + cfg.followUps.afterDays * 86400000) });
    await leadLog(lead.id, GROWTH_TEAM.writer, `Sent follow-up ${n}.`);
    sent++;
  }
  return { summary: due.length ? `Sent ${sent} follow-ups, closed ${closed} without reply.${held ? " Daily cap reached; the rest go tomorrow." : ""}` : "No follow-ups due.", counts: { sent, closed, capped: held } };
}

/** Handles new mail: bounces close the lead and block the address; replies get a drafted answer. */
export async function processInbound(mails: InboundMail[], now = new Date()): Promise<Result> {
  const db = await getDb();
  const cfg = await getGrowthConfig();
  let replies = 0, bounces = 0, ignored = 0, autoSent = 0;
  for (const mail of mails) {
    if (mail.messageId && (await db.select({ id: schema.outreachMessages.id }).from(schema.outreachMessages).where(eq(schema.outreachMessages.messageId, mail.messageId)).limit(1)).length) continue;
    if (mail.bounceFor) {
      const [lead] = await db.select().from(schema.leads).where(eq(schema.leads.email, mail.bounceFor)).limit(1);
      await suppress(mail.bounceFor, "bounced");
      if (lead) {
        await db.insert(schema.outreachMessages).values({ leadId: lead.id, direction: "in", address: mail.bounceFor, subject: mail.subject, body: mail.text.slice(0, 4000), messageId: mail.messageId, status: "bounce" });
        await setLead(lead.id, { status: "bounced", followUpAt: null });
        await leadLog(lead.id, GROWTH_TEAM.inbox, `The email to ${mail.bounceFor} bounced. The address will not be used again.`);
      }
      bounces++;
      continue;
    }
    const [lead] = await db.select().from(schema.leads).where(eq(schema.leads.email, mail.from)).limit(1);
    if (!lead) {
      ignored++;
      continue;
    }
    const text = newPart(mail.text) || mail.text;
    await db.insert(schema.outreachMessages).values({ leadId: lead.id, direction: "in", address: mail.from, subject: mail.subject, body: text.slice(0, 8000), messageId: mail.messageId, inReplyTo: mail.inReplyTo, status: "received" });
    replies++;
    const thread = await db.select().from(schema.outreachMessages).where(eq(schema.outreachMessages.leadId, lead.id)).orderBy(asc(schema.outreachMessages.createdAt));
    const r = await readReply(facts(lead), thread.slice(0, -1), text);
    if (r.intent === "unsubscribe") {
      await suppress(mail.from, "asked not to be contacted");
      await setLead(lead.id, { status: "unsubscribed", repliedAt: now, followUpAt: null });
      await leadLog(lead.id, GROWTH_TEAM.inbox, "They asked not to be contacted. Added to the do-not-contact list.");
      continue;
    }
    if (r.intent === "out_of_office") {
      await leadLog(lead.id, GROWTH_TEAM.inbox, "Out-of-office reply. Follow-ups continue as planned.");
      continue;
    }
    const heat = r.hot ? "hot" : lead.heat === "hot" ? "hot" : "warm";
    if (r.intent === "not_interested") {
      await setLead(lead.id, { status: "lost", repliedAt: now, followUpAt: null, draft: r.reply });
      await leadLog(lead.id, GROWTH_TEAM.inbox, `Not interested: ${r.why}`);
      continue;
    }
    const auto = cfg.sendMode === "auto" && !r.needsOwner && r.reply.trim();
    await setLead(lead.id, { status: auto ? "reply_approved" : "replied", repliedAt: now, followUpAt: null, draft: r.reply, heat, reason: r.why || lead.reason });
    await leadLog(lead.id, GROWTH_TEAM.inbox, `${lead.name || lead.company || mail.from} replied (${r.intent}). ${auto ? "The answer goes out by itself." : r.needsOwner ? `Needs you: ${r.why}` : "Answer drafted for you to approve."}`);
    if (auto) autoSent++;
    else
      await notify(() =>
        sendButtons(
          `${heat === "hot" ? "🔥 " : ""}*Reply from ${lead.name || lead.company || mail.from}*${r.needsOwner ? ` (needs you: ${r.why})` : ""}\n\n"${text.slice(0, 350)}"\n\n*Suggested answer:*\n${r.reply.slice(0, 450)}`.slice(0, 1000),
          [{ id: `reply_ok:${lead.id}`, title: "Send this answer" }, { id: `reply_mine:${lead.id}`, title: "I'll answer" }],
        ),
      );
  }
  if (autoSent) await sendQueue(cfg, now);
  return { summary: mails.length ? `Read ${mails.length} new emails: ${replies} replies from leads, ${bounces} bounces.` : "No new email.", counts: { mails: mails.length, replies, bounces, ignored } };
}

async function inbox(): Promise<Result> {
  return processInbound(await readNewMail());
}

// ---------- Daily report and the stuck-work monitor ----------

export type Issue = { what: string; why: string; fix: string };

/** Work that is stuck, failed or waiting on the owner. Each comes with what unblocks it. */
export async function findIssues(now = new Date()): Promise<Issue[]> {
  const db = await getDb();
  const issues: Issue[] = [];
  const hour = 3600000;
  const stuckRuns = await db.select().from(schema.growthRuns).where(and(eq(schema.growthRuns.status, "running"), lte(schema.growthRuns.startedAt, new Date(now.getTime() - hour))));
  for (const r of stuckRuns) {
    await db.update(schema.growthRuns).set({ status: "failed", error: "Stopped answering (server restart or a hung connection).", finishedAt: now }).where(eq(schema.growthRuns.id, r.id));
    issues.push({ what: `The ${r.routine} run that started ${r.startedAt.toISOString().slice(11, 16)} UTC`, why: "It stopped answering, usually after a server restart.", fix: "Nothing to do: it runs again on schedule." });
  }
  const since = new Date(now.getTime() - 24 * hour);
  const failedRuns = await db.select().from(schema.growthRuns).where(and(eq(schema.growthRuns.status, "failed"), gte(schema.growthRuns.startedAt, since)));
  const byRoutine = new Map<string, (typeof failedRuns)[number]>();
  for (const r of failedRuns) if (r.error && !r.error.startsWith("Stopped answering")) byRoutine.set(r.routine, r);
  for (const [routine, r] of byRoutine) issues.push({ what: `Routine "${routine}" failed`, why: r.error ?? "Unknown error", fix: routine === "inbox" || routine === "send" || routine === "followups" ? "Check the mailbox settings under Leads and Outreach, Setup." : "Check the keys in Settings; it retries on schedule." });
  const failedLeads = await db.select().from(schema.leads).where(eq(schema.leads.status, "failed")).limit(5);
  for (const l of failedLeads) issues.push({ what: `Email to ${l.company || l.name || l.email}`, why: l.error ?? "Could not send.", fix: "Fix the mailbox settings, then press Send again on the lead." });
  const stuckPosts = await db.select().from(schema.cmoPosts).where(and(eq(schema.cmoPosts.status, "drafting"), lte(schema.cmoPosts.updatedAt, new Date(now.getTime() - 2 * hour))));
  for (const p of stuckPosts) issues.push({ what: `CMO post ${p.ref} "${p.title}"`, why: "Production has not finished in 2 hours.", fix: "Pause and resume its mission on the AI CMO page." });
  const failedPosts = await db.select().from(schema.cmoPosts).where(and(eq(schema.cmoPosts.status, "failed"), gte(schema.cmoPosts.updatedAt, since)));
  for (const p of failedPosts) issues.push({ what: `CMO post ${p.ref} "${p.title}"`, why: p.error ?? "Failed.", fix: "Open it on the AI CMO page; it was sent to you on WhatsApp to post by hand." });
  const failedMissions = await db.select().from(schema.cmoMissions).where(eq(schema.cmoMissions.status, "failed"));
  for (const m of failedMissions) issues.push({ what: `CMO mission "${m.goal.slice(0, 60)}"`, why: m.error ?? "Failed.", fix: 'Reply "resume" on WhatsApp or press Resume on the AI CMO page.' });
  const waiting = await db.select({ id: schema.cmoMissions.id }).from(schema.cmoMissions).where(eq(schema.cmoMissions.status, "awaiting_plan"));
  if (waiting.length) issues.push({ what: `${waiting.length} CMO plan${waiting.length > 1 ? "s" : ""} waiting for you`, why: "Nothing is produced until you approve.", fix: "Approve or change it on WhatsApp or the AI CMO page." });
  return issues;
}

/** The day in one table: leads found, emails sent, replies, bounces, posts, and everything stuck or waiting on the owner. */
export async function buildReport(now = new Date()) {
  const db = await getDb();
  const since = new Date(now.getTime() - 24 * 3600000);
  const newLeads = await db.select({ kind: schema.leads.kind, heat: schema.leads.heat, status: schema.leads.status }).from(schema.leads).where(gte(schema.leads.createdAt, since));
  const real = newLeads.filter((l) => l.status !== "skipped" || l.kind !== "social");
  const msgs = await db.select({ direction: schema.outreachMessages.direction, status: schema.outreachMessages.status }).from(schema.outreachMessages).where(gte(schema.outreachMessages.createdAt, since));
  const posts = await db.select({ status: schema.cmoPosts.status }).from(schema.cmoPosts).where(gte(schema.cmoPosts.updatedAt, since));
  const waitingApproval = await db.select({ id: schema.leads.id }).from(schema.leads).where(eq(schema.leads.status, "ready"));
  const repliesWaiting = await db.select({ id: schema.leads.id, name: schema.leads.name, company: schema.leads.company }).from(schema.leads).where(eq(schema.leads.status, "replied"));
  const hotOpen = await db.select({ id: schema.leads.id }).from(schema.leads).where(and(eq(schema.leads.heat, "hot"), inArray(schema.leads.status, ["ready", "replied"])));
  const issues = await findIssues(now);
  const n = (f: (x: (typeof real)[number]) => boolean) => real.filter(f).length;
  const rows: [string, number | string][] = [
    ["New leads", real.length],
    ["  from social posts", n((l) => l.kind === "social")],
    ["  founders", n((l) => l.kind === "founder")],
    ["  local businesses", n((l) => l.kind === "local")],
    ["  brands", n((l) => l.kind === "brand")],
    ["  hot", n((l) => l.heat === "hot")],
    ["Emails sent", msgs.filter((m) => m.direction === "out").length],
    ["Replies received", msgs.filter((m) => m.direction === "in" && m.status === "received").length],
    ["Bounces", msgs.filter((m) => m.status === "bounce").length],
    ["Posts published", posts.filter((p) => p.status === "published").length],
    ["Posts sent to you to upload", posts.filter((p) => p.status === "sent_manual").length],
    ["Drafts waiting for your approval", waitingApproval.length],
    ["Replies waiting for you", repliesWaiting.length],
    ["Hot leads open", hotOpen.length],
    ["Stuck or failed items", issues.length],
  ];
  const table = rows.map(([k, v]) => `${k.padEnd(34, ".")} ${v}`).join("\n");
  const todo = [
    hotOpen.length ? `Answer the ${hotOpen.length} hot lead${hotOpen.length > 1 ? "s" : ""} first.` : "",
    repliesWaiting.length ? `Reply to: ${repliesWaiting.slice(0, 5).map((r) => r.name || r.company).join(", ")}.` : "",
    waitingApproval.length ? `Approve or skip ${waitingApproval.length} drafted message${waitingApproval.length > 1 ? "s" : ""}.` : "",
  ].filter(Boolean);
  const issueText = issues.map((i) => `• ${i.what}: ${i.why} → ${i.fix}`).join("\n");
  const text = `📋 *Daily report, ${now.toISOString().slice(0, 10)}*\n\`\`\`\n${table}\n\`\`\`${todo.length ? `\n*Your 5 minutes today:*\n${todo.map((t, i) => `${i + 1}. ${t}`).join("\n")}` : ""}${issueText ? `\n\n*Stuck or failed:*\n${issueText}` : ""}\n\nTell me one thing to improve tomorrow, and I'll pass it to the team.`;
  return { text, issues, counts: Object.fromEntries(rows.map(([k, v]) => [k.trim(), Number(v) || 0])) };
}

async function dailyReport(now: Date): Promise<Result> {
  const r = await buildReport(now);
  await notify(() => sendText(r.text.slice(0, 4000)));
  return { summary: `Daily report: ${r.issues.length} stuck or failed items.`, counts: r.counts, report: r.text };
}

// ---------- Running routines ----------

const store = globalThis as unknown as { __pmGrowthBusy?: Set<string>; __pmGrowthTicking?: boolean };
const busy = (store.__pmGrowthBusy ??= new Set());

/** Runs one routine now and records it. A failure reaches the owner in the same run, with what unblocks it. */
export async function runRoutine(routine: Routine, opts: { now?: Date; manual?: boolean } = {}) {
  if (!ROUTINES.includes(routine)) throw new ApiError(400, "Unknown routine.", "VALIDATION");
  if (busy.has(routine)) throw new ApiError(409, "This routine is already running.", "BUSY");
  busy.add(routine);
  const now = opts.now ?? new Date();
  const db = await getDb();
  const [run] = await db.insert(schema.growthRuns).values({ routine, status: "running", startedAt: now }).returning();
  const cfg = await getGrowthConfig();
  try {
    const r: Result =
      routine === "social" ? await socialScan(cfg)
      : routine === "founders" ? await peopleScan(cfg, "founder")
      : routine === "brands" ? await peopleScan(cfg, "brand")
      : routine === "local" ? await localScan(cfg)
      : routine === "send" ? await sendQueue(cfg, now)
      : routine === "followups" ? await followUps(cfg, now)
      : routine === "inbox" ? await inbox()
      : await dailyReport(now);
    const [done] = await db.update(schema.growthRuns).set({ status: "done", summary: r.summary, counts: r.counts, report: r.report ?? null, finishedAt: new Date() }).where(eq(schema.growthRuns.id, run.id)).returning();
    if (["social", "founders", "local", "brands"].includes(routine)) await afterScan(cfg);
    if (opts.manual) await logActivity({ action: `Growth routine: ${routine}`, detail: r.summary.slice(0, 200), actor: "user" });
    return done;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Something went wrong.";
    const [failed] = await db.update(schema.growthRuns).set({ status: "failed", error: message.slice(0, 500), finishedAt: new Date() }).where(eq(schema.growthRuns.id, run.id)).returning();
    // Stuck means tell the owner at once, not at midnight. The same failure is not repeated every few minutes.
    const prev = await db.select().from(schema.growthRuns).where(and(eq(schema.growthRuns.routine, routine), eq(schema.growthRuns.status, "failed"))).orderBy(desc(schema.growthRuns.startedAt)).limit(2);
    if (!(prev[1] && prev[1].error === failed.error)) await notify(() => sendText(`⚠️ *${routine}* stopped: ${message}\nIt tries again on schedule. Details are on the Leads and Outreach page.`));
    return failed;
  } finally {
    busy.delete(routine);
  }
}

/** After a scan: one WhatsApp message asking to approve the drafted emails, when the owner approves them. */
async function afterScan(cfg: GrowthConfig) {
  if (cfg.sendMode !== "approve") return;
  const db = await getDb();
  const ready = await db.select().from(schema.leads).where(and(eq(schema.leads.status, "ready"), eq(schema.leads.channel, "email"), sql`length(trim(${schema.leads.draft})) > 0`)).orderBy(desc(schema.leads.score)).limit(50);
  const asked = await getSetting<number>("growth.askedReady", 0);
  if (!ready.length || ready.length === asked) return;
  await setSetting("growth.askedReady", ready.length);
  const top = ready.slice(0, 4).map((l) => `• ${l.company || l.name} (${l.kind}): "${l.subject}"`).join("\n");
  await notify(() => sendButtons(`✉️ *${ready.length} first email${ready.length > 1 ? "s are" : " is"} drafted and waiting for you.*\n${top}\n\nSend them all, or read them first in the app.`, [{ id: "out_all:ready", title: "Send all" }, { id: "out_view:ready", title: "I'll check first" }]));
}

const INTERVAL: Record<Routine, (c: GrowthConfig) => number | null> = {
  social: (c) => (c.social.enabled && c.social.keywords.length ? c.social.everyHours * 3600000 : null),
  founders: (c) => (c.founders.enabled && c.founders.queries.length ? c.founders.everyHours * 3600000 : null),
  local: (c) => (c.local.enabled && c.local.places.length ? c.local.everyHours * 3600000 : null),
  brands: (c) => (c.brands.enabled && c.brands.queries.length ? c.brands.everyHours * 3600000 : null),
  send: () => 5 * 60000,
  followups: (c) => (c.followUps.enabled ? 3600000 : null),
  inbox: (c) => (c.inbox.enabled ? c.inbox.everyMinutes * 60000 : null),
  report: () => null,
};

/** Whether the daily report is due: past the set local time, and not yet sent today. */
async function reportDue(cfg: GrowthConfig, now: Date) {
  if (!cfg.report.enabled) return false;
  const offset = (await getCmoConfig()).utcOffsetMinutes;
  const local = new Date(now.getTime() + offset * 60000);
  const [h, m] = cfg.report.time.split(":").map(Number);
  if (local.getUTCHours() * 60 + local.getUTCMinutes() < h * 60 + m) return false;
  const today = local.toISOString().slice(0, 10);
  const db = await getDb();
  const [last] = await db.select().from(schema.growthRuns).where(eq(schema.growthRuns.routine, "report")).orderBy(desc(schema.growthRuns.startedAt)).limit(1);
  return !last || new Date(last.startedAt.getTime() + offset * 60000).toISOString().slice(0, 10) !== today;
}

/** Called by the scheduler. Runs whatever is due, one routine after another. */
export async function growthTick(now = new Date()) {
  if (store.__pmGrowthTicking) return;
  store.__pmGrowthTicking = true;
  try {
    const cfg = await getGrowthConfig();
    if (!cfg.enabled) return;
    const db = await getDb();
    for (const routine of ROUTINES) {
      if (busy.has(routine)) continue;
      let due = false;
      if (routine === "report") due = await reportDue(cfg, now);
      else {
        const every = INTERVAL[routine](cfg);
        if (every === null) continue;
        if (routine === "send") {
          const waiting = await db.select({ id: schema.leads.id }).from(schema.leads).where(inArray(schema.leads.status, ["approved", "reply_approved"])).limit(1);
          if (!waiting.length) continue;
        }
        const [last] = await db.select().from(schema.growthRuns).where(eq(schema.growthRuns.routine, routine)).orderBy(desc(schema.growthRuns.startedAt)).limit(1);
        due = !last || now.getTime() - last.startedAt.getTime() >= every;
      }
      if (due) await runRoutine(routine, { now });
    }
  } finally {
    store.__pmGrowthTicking = false;
  }
}

// ---------- Owner actions ----------

export async function getLead(id: string) {
  const db = await getDb();
  const [lead] = await db.select().from(schema.leads).where(eq(schema.leads.id, id));
  if (!lead) throw new ApiError(404, "Lead not found.", "NOT_FOUND");
  return lead;
}

export type LeadAction = "approve" | "send" | "skip" | "done" | "won" | "lost" | "reply_ok" | "reply_mine" | "reopen";

/** What the owner decides about one lead, from the app or WhatsApp. */
export async function leadAction(id: string, action: LeadAction, now = new Date()) {
  const lead = await getLead(id);
  const cfg = await getGrowthConfig();
  switch (action) {
    case "approve":
    case "send": {
      if (lead.channel !== "email" || !lead.email) throw new ApiError(400, lead.channel === "social" ? "Social replies are posted by you: open the post, paste the reply, then press Done." : "This lead has no email address. Add one first.", "VALIDATION");
      if (!["ready", "failed", "approved", "no_contact"].includes(lead.status)) throw new ApiError(400, "This lead was already contacted.", "VALIDATION");
      if (!lead.draft.trim()) {
        const again = await draftFirst(lead, cfg);
        if (!again.draft.trim()) throw new ApiError(502, again.error ?? "The writer could not draft this email. Write it with Edit first.", "DRAFT_FAILED");
      }
      await setLead(id, { status: "approved", error: null });
      await leadLog(id, "You", "Approved the email.");
      if (action === "send") {
        const r = await sendFirst((await getLead(id))!, cfg, now);
        if (r === "held") throw new ApiError(429, `Today's limit of ${cfg.dailyEmailCap} emails is reached. It goes out tomorrow.`, "CAP");
        if (r === "blocked") throw new ApiError(400, (await getLead(id)).notes || "This address cannot be contacted.", "BLOCKED");
      }
      break;
    }
    case "reply_ok": {
      if (lead.status !== "replied") throw new ApiError(400, "There is no reply waiting for this lead.", "VALIDATION");
      await setLead(id, { status: "reply_approved" });
      await leadLog(id, "You", "Approved the answer.");
      await sendReply((await getLead(id))!, now);
      break;
    }
    case "reply_mine":
      await setLead(id, { status: "conversation" });
      await leadLog(id, "You", "You're answering this one yourself.");
      break;
    case "skip":
      await setLead(id, { status: "skipped", followUpAt: null });
      await leadLog(id, "You", "Skipped.");
      break;
    case "done":
      await setLead(id, { status: lead.kind === "social" ? "done" : "conversation", lastContactAt: now, followUpAt: null });
      await leadLog(id, "You", lead.kind === "social" ? "You replied on the post." : "You contacted them yourself.");
      break;
    case "won":
    case "lost":
      await setLead(id, { status: action, followUpAt: null });
      await leadLog(id, "You", action === "won" ? "Marked as won. 🎉" : "Marked as lost.");
      break;
    case "reopen":
      await setLead(id, { status: lead.draft ? "ready" : "new", error: null });
      break;
    default:
      throw new ApiError(400, "Unknown action.", "VALIDATION");
  }
  return getLead(id);
}

/** Approves every drafted first email at once (the WhatsApp "Send all" button). */
export async function approveAllReady() {
  const db = await getDb();
  const rows = await db.update(schema.leads).set({ status: "approved", updatedAt: new Date() }).where(and(eq(schema.leads.status, "ready"), eq(schema.leads.channel, "email"), isNotNull(schema.leads.email), sql`length(trim(${schema.leads.draft})) > 0`)).returning({ id: schema.leads.id });
  await setSetting("growth.askedReady", 0);
  return rows.length;
}

export async function updateLead(id: string, fields: { subject?: string; draft?: string; shortDraft?: string; email?: string | null; phone?: string | null; notes?: string; name?: string }) {
  await getLead(id);
  const clean: Partial<Lead> = { ...fields };
  if (fields.email !== undefined) clean.email = fields.email ? fields.email.trim().toLowerCase() : null;
  if (fields.email) clean.channel = "email";
  return setLead(id, clean);
}

/** A lead the owner adds by hand, such as a brand to pitch or a founder they met. */
export async function addManualLead(input: { kind: "founder" | "brand" | "local"; name: string; company: string; email?: string | null; website?: string | null; phone?: string | null; notes?: string }) {
  const cfg = await getGrowthConfig();
  const email = input.email?.trim().toLowerCase() || null;
  const key = email ? `email:${email}` : `${input.kind}:${domainOf(input.website) || slug(input.company || input.name)}`;
  const lead = await addLead({ kind: input.kind, source: "manual", dedupeKey: key, name: input.name, company: input.company, email, website: input.website || null, phone: input.phone || null, notes: input.notes ?? "", reason: input.notes ?? "", heat: "warm", score: 60 });
  if (!lead) throw new ApiError(409, "This lead is already in the list.", "DUPLICATE");
  if (input.website && input.kind === "local") await setLead(lead.id, { gaps: (await auditWebsite(input.website).catch(() => ({ gaps: [] }))).gaps });
  return draftFirst((await getLead(lead.id))!, cfg);
}

export function waLink(phone: string | null, text: string) {
  if (!phone) return null;
  let digits = phone.replace(/\D/g, "");
  if (digits.length === 10) digits = `91${digits}`;
  if (digits.startsWith("0")) digits = `91${digits.slice(1)}`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

