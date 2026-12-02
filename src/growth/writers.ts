// The growth team's writing agents. Each is one focused AI call with a checked JSON answer,
// written in the owner's voice and bound by the owner's rules.
import { z } from "zod";
import { aiJson, asList, asText } from "@/ads/ai";
import { companyContext } from "@/cmo/agents";
import type { SearchHit } from "./sources";

export const GROWTH_TEAM = {
  scout: "Lead scout",
  researcher: "Researcher",
  writer: "Outreach writer",
  inbox: "Inbox manager",
  reporter: "Reporter",
} as const;

const HONEST = `Rules for every message:
- Write as the owner, in first person, like a real person who looked at this specific lead. Short, warm and specific. No buzzwords, no hype.
- Mention only facts given here. Never invent clients, numbers, results, prices, awards or deadlines.
- One clear next step. Never pressure, never fake urgency.
- Do not claim to have met, called or worked with them.`;

const heat = z.unknown().transform((v) => (["hot", "warm"].includes(String(v).toLowerCase()) ? (String(v).toLowerCase() as "hot" | "warm") : "cold"));

const judgeSchema = z.object({
  leads: z.array(
    z.object({
      index: z.coerce.number().int(),
      isLead: z.unknown().transform((v) => v === true || v === "true"),
      heat,
      score: z.coerce.number().min(0).max(100).catch(0),
      name: z.unknown().transform(asText),
      need: z.unknown().transform(asText),
      reply: z.unknown().transform((v) => asText(v).slice(0, 600)),
    }),
  ),
});

/** Reads public posts and decides which are real buyers. Hot = asking for this kind of service now. */
export async function judgePosts(hits: SearchHit[]) {
  if (!hits.length) return [];
  const out = await aiJson({
    purpose: "Lead scout",
    temperature: 0.2,
    schema: judgeSchema,
    system: `You are the Lead scout on the owner's growth team. You read public social posts and find people who need what the business sells.
- "isLead" is true only when the author (a business owner, founder or manager) is looking for this kind of service or has a problem it solves. Job seekers, agencies advertising themselves, news and spam are not leads.
- "heat": "hot" when they are asking for help or quotes right now, "warm" when they show a clear need but no request, "cold" otherwise. "score" 0 to 100.
- "reply": a public reply for the owner to post under that post, in English, 1 to 3 sentences, helpful first, ending with an invitation to send a DM. Empty when isLead is false.
${HONEST}`,
    prompt: `${await companyContext()}

Posts (index, link, text):
${hits.map((h, i) => `[${i}] ${h.url}\n${h.title}\n${h.content.slice(0, 700)}`).join("\n\n")}

Return JSON: {"leads": [{"index", "isLead", "heat", "score", "name": the author's name if shown, "need": what they need in one line, "reply"}]} with one entry per post.`,
  });
  return out.leads.filter((l) => l.index >= 0 && l.index < hits.length);
}

const peopleSchema = z.object({
  people: z.array(
    z.object({
      name: z.unknown().transform(asText),
      company: z.unknown().transform(asText),
      role: z.unknown().transform(asText),
      website: z.unknown().transform(asText),
      email: z.unknown().transform(asText),
      why: z.unknown().transform(asText),
      source: z.unknown().transform(asText),
    }),
  ),
});

/** Picks founders (or brands) out of search results. Only what the results say; empty fields when unknown. */
export async function extractPeople(hits: SearchHit[], kind: "founder" | "brand") {
  if (!hits.length) return [];
  const out = await aiJson({
    purpose: kind === "founder" ? "Founder research" : "Brand research",
    temperature: 0.1,
    schema: peopleSchema,
    system:
      kind === "founder"
        ? `You are the Researcher on the owner's growth team. From web search results, list real startup founders who could need what the business sells. Only people the results name as founder or co-founder. Never guess names, companies or emails: leave a field empty when the results do not show it. "website" is the company's own site, not a news site. "why" is one line on why they fit.`
        : `You are the Researcher on the owner's growth team. From web search results, list real brands (companies) that run creator, review or partnership programs that fit the business. "name" is the partnerships contact if the results name one, otherwise empty. Never guess emails. "website" is the brand's own site. "why" is one line on why they fit.`,
    prompt: `${await companyContext()}

Search results:
${hits.map((h, i) => `[${i}] ${h.url}\n${h.title}\n${h.content.slice(0, 700)}`).join("\n\n")}

Return JSON: {"people": [{"name", "company", "role", "website", "email", "why", "source": the result link it came from}]}`,
  });
  return out.people.filter((p) => p.company || p.name);
}

const messageSchema = z.object({
  subject: z.unknown().transform((v) => asText(v).slice(0, 120)),
  body: z.unknown().transform((v) => asText(v).slice(0, 3000)),
  short: z.unknown().transform((v) => asText(v).slice(0, 400)),
});
export type Message = z.infer<typeof messageSchema>;

type LeadFacts = { kind: string; name: string; company: string; role: string; website: string | null; city: string; category: string; reason: string; postText: string; gaps: { text: string }[] };

const KIND_BRIEF: Record<string, string> = {
  founder: "A first email to a startup founder. Show you looked at their company, connect one specific thing about it to what the business offers, and suggest a short call. The company profile may be attached; mention it in one line if so.",
  local: "A first message to a local business owner. Name one to three of the exact website gaps found, explain in plain words what each costs them, and offer to fix them. Friendly and local, never condescending.",
  brand: "A pitch to a brand for a real, honestly labelled review or partnership. Say what the business would create, for whom, and why it fits the brand. The profile may be attached.",
  social: "A direct message to someone who posted asking for help. Refer to their post, offer one useful idea, and suggest a quick chat.",
};

/** A first message: an email (subject and body) and a short version for WhatsApp or SMS. */
export async function writeFirstMessage(lead: LeadFacts, hasAttachment: boolean) {
  return aiJson({
    purpose: "Outreach writing",
    temperature: 0.7,
    schema: messageSchema,
    system: `You are the Outreach writer on the owner's growth team. ${KIND_BRIEF[lead.kind] ?? KIND_BRIEF.founder}
- "subject": under 8 words, specific to them, no clickbait.
- "body": the email, 70 to 150 words, plain text, greeting by first name when known. Do not add a signature or footer; they are added later.
- "short": the same idea in under 300 characters for WhatsApp or SMS.
${hasAttachment ? "- The company profile PDF is attached to the email." : "- Nothing is attached."}
${HONEST}`,
    prompt: `${await companyContext()}

The lead: ${JSON.stringify(lead)}

Return JSON: {"subject", "body", "short"}`,
  });
}

/** A short, polite follow-up in the same thread. */
export async function writeFollowUp(lead: LeadFacts, number: number, lastMessage: string) {
  return aiJson({
    purpose: "Outreach follow-up",
    temperature: 0.6,
    schema: messageSchema,
    system: `You are the Outreach writer on the owner's growth team. Write follow-up number ${number} to an email that got no answer. 40 to 80 words. Add one new useful point; do not repeat the first email. ${number >= 2 ? "This is the last follow-up: say so kindly and leave the door open." : ""} "subject" may be empty (the thread keeps its subject). "short" under 250 characters. No signature.
${HONEST}`,
    prompt: `${await companyContext()}

The lead: ${JSON.stringify(lead)}
The last email sent:
${lastMessage.slice(0, 2000)}

Return JSON: {"subject", "body", "short"}`,
  });
}

const replySchema = z.object({
  intent: z.unknown().transform((v) => {
    const s = String(v).toLowerCase();
    return (["interested", "question", "not_interested", "unsubscribe", "out_of_office", "other"].includes(s) ? s : "other") as "interested" | "question" | "not_interested" | "unsubscribe" | "out_of_office" | "other";
  }),
  needsOwner: z.unknown().transform((v) => v === true || v === "true"),
  why: z.unknown().transform(asText),
  reply: z.unknown().transform((v) => asText(v).slice(0, 3000)),
  hot: z.unknown().transform((v) => v === true || v === "true"),
});

/** Reads a reply from a lead and drafts the answer. Anything on the owner's ask-first list is handed to the owner. */
export async function readReply(lead: LeadFacts, thread: { direction: string; body: string }[], incoming: string) {
  return aiJson({
    purpose: "Inbox reply",
    temperature: 0.4,
    schema: replySchema,
    system: `You are the Inbox manager on the owner's growth team. A lead answered the owner's email.
- "intent": interested, question, not_interested, unsubscribe (they ask not to be contacted), out_of_office, or other.
- "needsOwner": true when answering needs the owner's decision: anything on the owner's hand-to-the-owner list, a meeting time, a custom request, or anything you are unsure about.
- "hot": true when they want to talk, buy, or get a quote.
- "reply": the answer in the owner's voice, plain text, no signature. Empty for unsubscribe and out_of_office. When needsOwner is true, still draft the best answer for the owner to edit, without making promises.
${HONEST}`,
    prompt: `${await companyContext()}

The lead: ${JSON.stringify(lead)}
Earlier messages:
${thread.map((m) => `${m.direction === "out" ? "Owner" : "Lead"}: ${m.body.slice(0, 800)}`).join("\n---\n")}

New reply from the lead:
${incoming.slice(0, 3000)}

Return JSON: {"intent", "needsOwner", "why", "reply", "hot"}`,
  });
}

