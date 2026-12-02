import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { getSetting, setSetting } from "@/lib/settings";
import { companyContext } from "@/cmo/agents";
import { handleInbound } from "@/cmo/concierge";
import { auditWebsite, emailsIn } from "@/growth/audit";
import { DEFAULT_GROWTH, getGrowthConfig, voiceBlock } from "@/growth/config";
import { addManualLead, buildReport, growthTick, leadAction, processInbound, runRoutine, waLink } from "@/growth/engine";
import { bouncedAddress, newPart, UNSUBSCRIBE_LINE } from "@/growth/mail";
import { findPlaces, searchWeb } from "@/growth/sources";
import { createFileResource } from "@/services/resources";
import { setupStub } from "./helpers/setup";
import { startStubGrowth, TAVILY_KEY } from "./helpers/stub-growth.mjs";
import { startStubSocial, WA_TOKEN } from "./helpers/stub-social.mjs";

let llm: Awaited<ReturnType<typeof setupStub>>;
let web: Awaited<ReturnType<typeof startStubGrowth>>;
let social: Awaited<ReturnType<typeof startStubSocial>>;
const prompts: { system: string; user: string }[] = [];
let inboxReply: Record<string, unknown> = { intent: "interested", needsOwner: false, why: "Wants a call", reply: "Happy to. Does Thursday at 11 work?", hot: true };

function brain(req: { messages: { role: string; content: string }[] }) {
  const system = req.messages[0].content;
  const user = req.messages.at(-1)!.content;
  prompts.push({ system, user });
  const reply = (v: unknown) => ({ content: JSON.stringify(v) });
  if (system.includes("You are the Lead scout")) {
    return reply({ leads: [
      { index: 0, isLead: true, heat: "HOT", score: 88, name: "Riya", need: "3D product viewer for a furniture store", reply: "Hi Riya, a web AR viewer works on any phone without an app. Happy to share examples, send me a DM." },
      { index: 1, isLead: false, heat: "cold", score: 5, name: "", need: "", reply: "" },
    ] });
  }
  if (system.includes("You are the Researcher")) {
    if (system.includes("startup founders")) return reply({ people: [{ name: "Arjun Mehta", company: "SkillNest", role: "Founder", website: `${web.url}/site/skillnest`, email: "", why: "AI tutoring for colleges could use VR labs", source: "https://news.example/skillnest" }] });
    return reply({ people: [{ name: "", company: "BrandX", role: "", website: "https://brandx.example", email: "partners@brandx.example", why: "Runs a creator program for XR headsets", source: "https://brandx.example/creators" }] });
  }
  if (system.includes("You are the Outreach writer")) {
    if (system.includes("follow-up number")) return reply({ subject: "", body: `Quick follow-up ${/number (\d)/.exec(system)?.[1]}: one more idea for you.`, short: "Following up" });
    return reply({ subject: "An idea for your website", body: "Hi there,\n\nI looked at your site and found a few quick wins.", short: "Hi! I looked at your website and found a few quick wins. Can I share them?" });
  }
  if (system.includes("You are the Inbox manager")) return reply(inboxReply);
  if (system.includes("WhatsApp concierge")) return reply({ action: "report", reply: "" });
  return reply({});
}

const waSent = () => social.requests.filter((r) => r.path.endsWith("/123456/messages")).map((r) => r.body);
const allLeads = async () => (await getDb()).select().from(schema.leads);
const leadBy = async (f: (l: Awaited<ReturnType<typeof allLeads>>[number]) => boolean) => (await allLeads()).find(f)!;

beforeAll(async () => {
  llm = await setupStub();
  llm.state.brain = brain;
  web = await startStubGrowth();
  social = await startStubSocial();
  Object.assign(process.env, {
    PM_TEST_ALLOW_LOCAL_FETCH: "1",
    TAVILY_API_KEY: TAVILY_KEY,
    TAVILY_BASE_URL: `${web.url}/tavily`,
    NOMINATIM_URL: `${web.url}/nominatim`,
    OVERPASS_URL: `${web.url}/overpass`,
    MAIL_USER: "owner@plinkmind.example",
    MAIL_PASSWORD: "app-password",
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: String(web.smtpPort),
    SMTP_SECURE: "false",
    WHATSAPP_TOKEN: WA_TOKEN,
    WHATSAPP_PHONE_NUMBER_ID: "123456",
    WHATSAPP_OWNER_PHONE: "+91 98765 43210",
    WHATSAPP_APP_SECRET: "app-secret",
    WHATSAPP_GRAPH_URL: social.url,
  });
  await setSetting("voice", { business: "Plinkmind builds AR, VR and 3D experiences.", offer: "Web AR product viewers and VR training.", prices: "", samples: "Hey! Thanks for reaching out 🙂", neverSay: "guaranteed results", rules: "", askFirst: "Prices and deadlines.", senderName: "Pradeep", emailFooter: "Pradeep Goura\nPlinkmind · plinkmind.world" });
});

beforeEach(async () => {
  inboxReply = { intent: "interested", needsOwner: false, why: "Wants a call", reply: "Happy to. Does Thursday at 11 work?", hot: true };
});

afterAll(async () => {
  await llm.close();
  await web.close();
  await social.close();
});

describe("the owner's voice and rules", () => {
  it("reach every agent through the company context", async () => {
    const ctx = await companyContext();
    expect(ctx).toContain("Plinkmind builds AR, VR and 3D experiences.");
    expect(ctx).toContain("Never say or do: guaranteed results");
    expect(voiceBlock({ ...(await import("@/growth/config")).EMPTY_VOICE, askFirst: "" })).toBe("");
  });
});

describe("sources", () => {
  it("searches the web with Tavily and reports a used-up plan clearly", async () => {
    const hits = await searchWeb("AI startup founder India", { timeRange: "month" });
    expect(hits[0].url).toBe("https://news.example/skillnest");
    expect(web.requests.findLast((r) => r.path === "/tavily/search")!.body).toMatchObject({ query: "AI startup founder India", time_range: "month" });
    web.state.tavilyFail = 1;
    await expect(searchWeb("x")).rejects.toThrow(/search limit for this month is used up/);
  });

  it("finds named businesses in a place from OpenStreetMap", async () => {
    const places = await findPlaces("Raipur, Chhattisgarh", "real_estate");
    expect(places.map((p) => p.name)).toEqual(["Sharma Realty", "Verma Builders", "Nameless Office Co"]);
    expect(places[1]).toMatchObject({ phone: "+91 98260 00000", website: null, osmId: "node/12" });
    await expect(findPlaces("Nowhere Land", "real_estate")).rejects.toThrow(/does not know "Nowhere Land"/);
  });

  it("audits a website: exact gaps, and the email from its contact page", async () => {
    const a = await auditWebsite(`${web.url}/site/sharma`);
    expect(a.gaps.map((g) => g.key)).toEqual(expect.arrayContaining(["no_https", "not_mobile", "no_description", "no_whatsapp", "no_social"]));
    expect(a.emails).toEqual(["info@sharmarealty.example"]);
    const good = await auditWebsite(`${web.url}/site/skillnest`);
    expect(good.gaps.map((g) => g.key)).toEqual(["no_https"]);
    expect((await auditWebsite(null)).gaps[0].key).toBe("no_website");
    expect((await auditWebsite(`${web.url}/site/missing`)).gaps[0].key).toBe("site_down");
    expect(emailsIn('<img src="logo@2x.png"> a@b.co')).toEqual(["a@b.co"]);
  });
});

describe("lead scans", () => {
  it("social: keeps real buyers only, drafts a public reply, alerts the owner about hot ones, never twice", async () => {
    await setSetting("growth", { ...DEFAULT_GROWTH, social: { ...DEFAULT_GROWTH.social, keywords: ["need an AR developer"] } });
    const before = waSent().length;
    const run = await runRoutine("social");
    expect(run.status).toBe("done");
    expect(run.summary).toMatch(/2 new public posts.*1 leads, 1 hot/);
    const lead = await leadBy((l) => l.kind === "social" && l.status === "ready");
    expect(lead).toMatchObject({ source: "threads", heat: "hot", channel: "social", name: "Riya" });
    expect(lead.draft).toMatch(/send me a DM/);
    expect(web.requests.findLast((r) => r.path === "/tavily/search")!.body.include_domains).toEqual(expect.arrayContaining(["threads.net", "x.com", "linkedin.com", "facebook.com"]));
    const alert = waSent().slice(before).find((m) => m.type === "interactive");
    expect(alert.interactive.body.text).toMatch(/Hot lead on threads[\s\S]*threads\.net/);
    expect(alert.interactive.action.buttons.map((b: { reply: { id: string } }) => b.reply.id)).toEqual([`lead_done:${lead.id}`, `lead_skip:${lead.id}`]);
    const again = await runRoutine("social");
    expect(again.summary).toMatch(/Read 0 new public posts/);
    expect((await allLeads()).filter((l) => l.kind === "social")).toHaveLength(2);
  });

  it("local: audits each business, drafts email or WhatsApp, and stays in the first place until it is covered", async () => {
    await setSetting("growth", { ...DEFAULT_GROWTH, local: { ...DEFAULT_GROWTH.local, places: ["Raipur, Chhattisgarh", "Bilaspur, Chhattisgarh"], categories: ["real_estate", "hotel"], perRun: 2 } });
    await setSetting("growth.localCursor", { place: 0, category: 0 });
    const run = await runRoutine("local");
    expect(run.summary).toMatch(/Real estate agents and builders in Raipur, Chhattisgarh: 3 listed, 2 new checked, 2 messages drafted/);
    const sharma = await leadBy((l) => l.company === "Sharma Realty");
    expect(sharma).toMatchObject({ email: "info@sharmarealty.example", channel: "email", status: "ready", city: "Raipur, Chhattisgarh", region: "Chhattisgarh" });
    expect(sharma.gaps.map((g) => g.key)).toContain("not_mobile");
    expect(prompts.find((p) => p.system.includes("Outreach writer") && p.user.includes("Sharma Realty"))!.user).toContain("not set up for phones");
    const verma = await leadBy((l) => l.company === "Verma Builders");
    expect(verma).toMatchObject({ channel: "whatsapp", status: "ready", email: null });
    expect(verma.gaps[0].key).toBe("no_website");
    expect(waLink(verma.phone, verma.shortDraft)).toMatch(/^https:\/\/wa\.me\/919826000000\?text=Hi!/);
    // One business is left in this category, so the cursor stays; the next run takes it and moves on.
    expect(await getSetting("growth.localCursor", {})).toEqual({ place: 0, category: 0 });
    const second = await runRoutine("local");
    expect(second.summary).toMatch(/1 new checked, 0 messages drafted, 1 without contact/);
    expect(await getSetting("growth.localCursor", {})).toEqual({ place: 0, category: 1 });
    await runRoutine("local");
    expect(await getSetting("growth.localCursor", {})).toEqual({ place: 1, category: 0 });
  });

  it("founders: finds the email on the company website, drafts, and asks the owner on WhatsApp to send all", async () => {
    const profile = await createFileResource({ title: "Plinkmind company profile", description: "", category: "company", trustLevel: "verified_company", fileName: "profile.pdf", data: Buffer.from("%PDF-1.4 test profile"), createdBy: "user" });
    await setSetting("growth", { ...DEFAULT_GROWTH, attachmentId: profile.id });
    await setSetting("growth.askedReady", 0);
    const before = waSent().length;
    const run = await runRoutine("founders");
    expect(run.summary).toMatch(/1 new founders, 1 with an email/);
    const arjun = await leadBy((l) => l.name === "Arjun Mehta");
    expect(arjun).toMatchObject({ email: "hello@skillnest.example", status: "ready", attachmentId: profile.id, kind: "founder" });
    const ask = waSent().slice(before).find((m) => m.type === "interactive" && /drafted and waiting/.test(m.interactive.body.text));
    expect(ask.interactive.action.buttons.map((b: { reply: { id: string } }) => b.reply.id)).toEqual(["out_all:ready", "out_view:ready"]);
  });
});

describe("sending, follow-ups and the inbox", () => {
  it("sends approved emails from the owner's mailbox with footer, opt-out and the profile, within the daily cap", async () => {
    await setSetting("growth", { ...DEFAULT_GROWTH, dailyEmailCap: 1, attachmentId: (await leadBy((l) => l.name === "Arjun Mehta")).attachmentId });
    // Approve on WhatsApp, like the owner would.
    await handleInbound({ type: "button", from: "919876543210", id: "wamid.btn1", buttonId: "out_all:ready", title: "Send all" } as never);
    await new Promise((r) => setTimeout(r, 300));
    const queued = (await allLeads()).filter((l) => ["approved", "sent"].includes(l.status));
    expect(queued.length).toBe(2);
    await runRoutine("send");
    expect(web.mails).toHaveLength(1);
    const mail = web.mails[0];
    expect(mail.raw).toContain("Pradeep Goura");
    expect(mail.raw).toContain(UNSUBSCRIBE_LINE.slice(0, 30));
    const sent = await leadBy((l) => l.status === "sent");
    if (sent.kind === "founder") expect(mail.raw).toMatch(/filename=profile\.pdf/);
    expect(sent.followUpAt!.getTime()).toBeGreaterThan(Date.now() + 3 * 86400000);
    const capped = await runRoutine("send");
    expect(capped.summary).toMatch(/daily cap of 1 is reached/);
    expect(web.mails).toHaveLength(1);
  });

  it("contacts each company once and never writes to blocked addresses", async () => {
    await setSetting("growth", { ...DEFAULT_GROWTH, dailyEmailCap: 50 });
    await runRoutine("send");
    const a = await addManualLead({ kind: "founder", name: "Neha", company: "SkillNest", email: "neha@skillnest.example" });
    await expect(leadAction(a.id, "send")).rejects.toThrow(/already contacted/);
    const db = await getDb();
    await db.insert(schema.suppressions).values({ value: "blocked.example", reason: "owner" });
    const b = await addManualLead({ kind: "brand", name: "", company: "Blocked Co", email: "x@blocked.example" });
    await expect(leadAction(b.id, "send")).rejects.toThrow(/do-not-contact/);
    await expect(addManualLead({ kind: "brand", name: "", company: "Blocked Co", email: "x@blocked.example" })).rejects.toThrow(/already in the list/);
  });

  it("follows up in the same thread, then closes the lead after the last one", async () => {
    await setSetting("growth", { ...DEFAULT_GROWTH, followUps: { enabled: true, afterDays: 4, max: 1 } });
    const lead = await leadBy((l) => l.company === "Sharma Realty");
    expect(lead.status).toBe("sent");
    const first = web.mails.find((m) => m.to.includes("info@sharmarealty.example"))!;
    const firstId = /Message-ID: (<[^>]+>)/i.exec(first.raw)![1];
    const later = new Date(Date.now() + 5 * 86400000);
    const r = await runRoutine("followups", { now: later });
    // Both emails sent earlier are due: Sharma's and the founder's.
    expect(r.summary).toMatch(/Sent 2 follow-ups/);
    const follow = web.mails.findLast((m) => m.to.includes("info@sharmarealty.example"))!;
    expect(follow.raw).toContain(`In-Reply-To: ${firstId}`);
    expect(follow.raw).toMatch(/Subject: Re: An idea for your website/);
    expect(follow.raw).toContain("Quick follow-up 1");
    await runRoutine("followups", { now: new Date(later.getTime() + 5 * 86400000) });
    expect((await leadBy((l) => l.id === lead.id)).status).toBe("no_reply");
  });

  it("reads replies: drafts the answer, asks the owner, and sends it in the thread on approval", async () => {
    const lead = await leadBy((l) => l.name === "Arjun Mehta");
    const before = waSent().length;
    const r = await processInbound([{ from: "hello@skillnest.example", subject: "Re: An idea for your website", text: "Sounds good, can we talk this week?\n\nOn Mon, Pradeep wrote:\n> Hi there", messageId: "<in1@skillnest.example>", inReplyTo: null, references: [], date: new Date(), bounceFor: null }]);
    expect(r.counts.replies).toBe(1);
    const updated = await leadBy((l) => l.id === lead.id);
    expect(updated).toMatchObject({ status: "replied", heat: "hot", draft: "Happy to. Does Thursday at 11 work?" });
    expect(prompts.findLast((p) => p.system.includes("Inbox manager"))!.user).toContain("Sounds good, can we talk this week?");
    expect(prompts.findLast((p) => p.system.includes("Inbox manager"))!.user).not.toContain("> Hi there");
    const ask = waSent().slice(before).find((m) => m.type === "interactive")!;
    expect(ask.interactive.body.text).toMatch(/Reply from Arjun Mehta/);
    await handleInbound({ type: "button", from: "919876543210", id: "wamid.btn2", buttonId: `reply_ok:${lead.id}`, title: "Send this answer" } as never);
    const answer = web.mails.at(-1)!;
    expect(answer.to).toEqual(["hello@skillnest.example"]);
    expect(answer.raw).toContain("In-Reply-To: <in1@skillnest.example>");
    expect(answer.raw).toContain("Thursday at 11");
    expect((await leadBy((l) => l.id === lead.id)).status).toBe("conversation");
    // The same email read twice is handled once.
    expect((await processInbound([{ from: "hello@skillnest.example", subject: "x", text: "x", messageId: "<in1@skillnest.example>", inReplyTo: null, references: [], date: new Date(), bounceFor: null }])).counts.replies).toBe(0);
  });

  it("honours unsubscribe requests and bounces for good", async () => {
    const db = await getDb();
    const a = await addManualLead({ kind: "brand", name: "Sam", company: "Optout Ltd", email: "sam@optout.example" });
    inboxReply = { intent: "unsubscribe", needsOwner: false, why: "", reply: "", hot: false };
    await processInbound([{ from: "sam@optout.example", subject: "stop", text: "Please remove me", messageId: "<u1@x>", inReplyTo: null, references: [], date: new Date(), bounceFor: null }]);
    expect((await leadBy((l) => l.id === a.id)).status).toBe("unsubscribed");
    await expect(leadAction(a.id, "send")).rejects.toThrow();
    const brand = await leadBy((l) => l.company === "BrandX" || l.company === "Blocked Co");
    const b = await addManualLead({ kind: "brand", name: "", company: "Gone Inc", email: "nobody@gone.example" });
    await db.update(schema.leads).set({ status: "sent" }).where(eq(schema.leads.id, b.id));
    const bounce = bouncedAddress("MAILER-DAEMON@mx.google.com", "Delivery Status Notification (Failure)", "Final-Recipient: rfc822; nobody@gone.example\nAction: failed");
    expect(bounce).toBe("nobody@gone.example");
    await processInbound([{ from: "mailer-daemon@mx.google.com", subject: "Undeliverable", text: "x", messageId: "<b1@x>", inReplyTo: null, references: [], date: new Date(), bounceFor: bounce }]);
    expect((await leadBy((l) => l.id === b.id)).status).toBe("bounced");
    expect((await db.select().from(schema.suppressions).where(eq(schema.suppressions.value, "nobody@gone.example"))).length).toBe(1);
    expect(bouncedAddress("friend@x.com", "Hello", "hi a@b.com")).toBeNull();
    expect(newPart("Yes please\n\nOn Tue, A wrote:\n> old")).toBe("Yes please");
    expect(brand).toBeTruthy();
  });

  it("hands decisions on the owner's ask-first list to the owner even in automatic mode", async () => {
    await setSetting("growth", { ...DEFAULT_GROWTH, sendMode: "auto" });
    const lead = await addManualLead({ kind: "founder", name: "Kabir", company: "PriceAsk", email: "kabir@priceask.example" });
    inboxReply = { intent: "question", needsOwner: true, why: "Asks for a price", reply: "Thanks! Let me check and come back to you.", hot: true };
    const mailsBefore = web.mails.length;
    await processInbound([{ from: "kabir@priceask.example", subject: "Re: hi", text: "What would this cost?", messageId: "<p1@x>", inReplyTo: null, references: [], date: new Date(), bounceFor: null }]);
    expect((await leadBy((l) => l.id === lead.id)).status).toBe("replied");
    expect(web.mails.length).toBe(mailsBefore);
    await setSetting("growth", DEFAULT_GROWTH);
  });
});

describe("when the writer fails", () => {
  it("keeps the lead with the reason, and never sends an empty email", async () => {
    llm.state.brain = (req: { messages: { content: string }[] }) => (req.messages[0].content.includes("Outreach writer") ? { httpStatus: 400, message: "model overloaded" } : brain(req as never));
    try {
      const lead = await addManualLead({ kind: "brand", name: "", company: "Draftless", email: "a@draftless.example" });
      expect(lead).toMatchObject({ status: "ready", draft: "" });
      expect(lead.error).toMatch(/could not draft this message/);
      await expect(leadAction(lead.id, "send")).rejects.toThrow(/could not draft/);
      expect(web.mails.some((m) => m.to.includes("a@draftless.example"))).toBe(false);
    } finally {
      llm.state.brain = brain;
    }
  });
});

describe("the daily report and the stuck-work monitor", () => {
  it("puts the day in one table, lists what is waiting and what is stuck, and tells the owner once per failure", async () => {
    const db = await getDb();
    await db.insert(schema.growthRuns).values({ routine: "inbox", status: "running", startedAt: new Date(Date.now() - 2 * 3600000) });
    const report = await buildReport();
    expect(report.text).toMatch(/Daily report/);
    expect(report.text).toMatch(/New leads\.+ \d+/);
    expect(report.text).toMatch(/Emails sent\.+ [1-9]/);
    expect(report.text).toMatch(/Stuck or failed:[\s\S]*stopped answering/);
    expect(report.issues.length).toBeGreaterThan(0);
    // A failing routine reaches the owner at once, but the same error is not repeated every run.
    process.env.TAVILY_API_KEY = "wrong";
    const before = waSent().length;
    const f1 = await runRoutine("founders");
    const f2 = await runRoutine("founders");
    expect([f1.status, f2.status]).toEqual(["failed", "failed"]);
    expect(f1.error).toMatch(/Tavily rejected the key/);
    expect(waSent().slice(before).filter((m) => m.type === "text" && /founders\* stopped/.test(m.text.body))).toHaveLength(1);
    process.env.TAVILY_API_KEY = TAVILY_KEY;
  });

  it("the scheduler runs nothing until switched on, then runs what is due and the report after its time", async () => {
    await setSetting("growth", { ...DEFAULT_GROWTH, enabled: false });
    const db = await getDb();
    const count = async () => (await db.select().from(schema.growthRuns)).length;
    const n = await count();
    await growthTick();
    expect(await count()).toBe(n);
    await setSetting("growth", { ...DEFAULT_GROWTH, enabled: true, social: { ...DEFAULT_GROWTH.social, enabled: false }, founders: { ...DEFAULT_GROWTH.founders, enabled: false }, local: { ...DEFAULT_GROWTH.local, enabled: false }, inbox: { enabled: false, everyMinutes: 10 }, report: { enabled: true, time: "00:00" } });
    await db.delete(schema.growthRuns).where(eq(schema.growthRuns.routine, "report"));
    await growthTick();
    const routines = (await db.select().from(schema.growthRuns)).map((r) => r.routine);
    expect(routines).toContain("report");
    const reports = routines.filter((r) => r === "report").length;
    await growthTick();
    expect((await db.select().from(schema.growthRuns)).filter((r) => r.routine === "report")).toHaveLength(reports);
    expect((await getGrowthConfig()).enabled).toBe(true);
    await setSetting("growth", DEFAULT_GROWTH);
  });

  it("answers 'report' and saves the owner's improvement for the team, from WhatsApp", async () => {
    const before = waSent().length;
    await handleInbound({ type: "text", from: "919876543210", id: "wamid.t1", text: "aaj ki report bhejo" } as never);
    expect(waSent().slice(before).some((m) => m.type === "text" && /Daily report/.test(m.text.body))).toBe(true);
    llm.state.brain = (req: { messages: { content: string }[] }) => (req.messages[0].content.includes("WhatsApp concierge") ? { content: JSON.stringify({ action: "improve", feedback: "Use more Hindi in local messages", reply: "Got it" }) } : brain(req as never));
    await handleInbound({ type: "text", from: "919876543210", id: "wamid.t2", text: "local walo ko thoda hindi me likho" } as never);
    expect(await getSetting<string[]>("cmo.learnings", [])).toContain("From the owner: Use more Hindi in local messages");
    llm.state.brain = brain;
  });
});
