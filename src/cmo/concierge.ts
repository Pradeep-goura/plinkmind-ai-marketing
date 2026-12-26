// Handles what the owner sends on WhatsApp: goals, approvals, changes, files and questions.
import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { getCmoConfig, getSetting, getWhatsAppConfig, setSetting } from "@/lib/settings";
import { createFileResource } from "@/services/resources";
import { lessonsKey } from "@/ads/brand";
import { brandProject, conciergeRoute, TEAM } from "./agents";
import { ACTIVE, approvePlan, changePlan, createMission, decidePost, say, setMissionState, drive } from "./engine";
import { missionAds } from "./ember";
import { downloadMedia, recordInbound, resendWaiting, sendText, type Inbound } from "./whatsapp";
import { currentWorkspace } from "@/workspace/context";

const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "video/mp4": "mp4", "application/pdf": "pdf" };

async function latestMission(statuses?: string[]) {
  const db = await getDb();
  const rows = await db.select().from(schema.cmoMissions).orderBy(desc(schema.cmoMissions.createdAt)).limit(10);
  return rows.find((m) => !statuses || statuses.includes(m.status)) ?? null;
}

async function statusText() {
  const db = await getDb();
  const missions = await db.select().from(schema.cmoMissions).orderBy(desc(schema.cmoMissions.createdAt)).limit(3);
  if (!missions.length) return `No missions yet. Tell me a goal, for example: grow ${currentWorkspace().owner ? "Plinkmind's" : "our"} Instagram reach this week.`;
  const lines: string[] = [];
  for (const m of missions) {
    const posts = await db.select({ status: schema.cmoPosts.status }).from(schema.cmoPosts).where(eq(schema.cmoPosts.missionId, m.id));
    const count = (s: string[]) => posts.filter((p) => s.includes(p.status)).length;
    lines.push(`• ${m.goal}\n  ${m.status.replace("_", " ")} · ${count(["published", "sent_manual"])} posted, ${count(["scheduled", "in_buffer", "awaiting_approval"])} ready, ${count(["planned", "drafting"])} in production`);
  }
  return `Here's where things stand:\n\n${lines.join("\n")}`;
}

/** What the latest goal produced and how it did, from the saved numbers only. */
async function reportText() {
  const m = await latestMission();
  if (!m) return "Nothing to report yet. Send me a goal first.";
  const db = await getDb();
  const posts = await db.select().from(schema.cmoPosts).where(eq(schema.cmoPosts.missionId, m.id));
  const ads = await missionAds(m.id);
  const sum = (k: "reach" | "likes" | "comments" | "saved") => posts.reduce((n, p) => n + (p.metrics?.[k] ?? 0), 0);
  const measured = posts.filter((p) => p.metrics?.reach != null).length;
  const stuck = [...posts.filter((p) => p.status === "failed").map((p) => `${p.ref} ${p.title}: ${p.error ?? "failed"}`), ...ads.filter((a) => a.error && !a.resourceId).map((a) => `Ad "${a.hook}": ${a.error}`)];
  return [
    `📊 *${m.goal}* (${m.status.replace("_", " ")})`,
    `Posts: ${posts.filter((p) => ["published", "sent_manual"].includes(p.status)).length} out, ${posts.filter((p) => ["scheduled", "in_buffer"].includes(p.status)).length} scheduled, ${posts.length} in all.`,
    ads.length ? `Ads: ${ads.filter((a) => a.resourceId).length} of ${ads.length} finished, ${ads.filter((a) => a.metaAdId).length} in Meta.` : "",
    measured ? `Results from ${measured} posts: ${sum("reach")} reached, ${sum("likes")} likes, ${sum("comments")} comments, ${sum("saved")} saves.` : "No results have been read yet.",
    stuck.length ? `Needs attention:\n${stuck.map((s) => `• ${s}`).join("\n")}` : "",
    m.report ?? "",
  ].filter(Boolean).join("\n\n");
}

/** Starts the work at once, so the owner sees progress without waiting for the scheduler. */
const kick = (missionId: string) => {
  void drive(missionId).catch(() => {});
};

// Messages being handled now, so the same call arriving twice at once is not acted on twice.
const handling = new Set<string>();

export async function handleInbound(msg: Inbound) {
  const key = `${currentWorkspace().id}:${msg.id}`;
  if (handling.has(key)) return;
  handling.add(key);
  try {
    await handle(msg);
  } finally {
    handling.delete(key);
  }
}

async function handle(msg: Inbound) {
  const cfg = await getWhatsAppConfig();
  // The bot only talks to its owner. Anyone else is ignored.
  if (msg.from.replace(/\D/g, "") !== cfg.ownerPhone) return;
  const db = await getDb();
  const seen = await db.select({ id: schema.waMessages.id }).from(schema.waMessages).where(eq(schema.waMessages.waId, msg.id));
  if (seen.length) return;
  await recordInbound(msg.type, msg.type === "text" ? msg.text : msg.type === "button" ? `[tapped] ${msg.title}` : `[file] ${msg.caption}`, msg.id);
  await resendWaiting();

  if (msg.type === "button") {
    const [action, id] = msg.buttonId.split(":");
    try {
      if (action === "plan_ok") {
        await approvePlan(id);
        await sendText("Great, the team is producing it now. I'll message you as posts are ready.");
        kick(id);
      } else if (action === "plan_change") {
        await setSetting("cmo.awaitingChange", id);
        await sendText("What should change? Tell me in your own words, for example: more reels, less LinkedIn, focus on medical training.");
      } else if (action === "post_ok" || action === "post_skip") {
        await decidePost(id, action === "post_ok");
        await sendText(action === "post_ok" ? "Approved. It goes out at its scheduled time." : "Skipped.");
      }
    } catch (err) {
      await sendText(err instanceof Error ? err.message : "That did not work.");
    }
    return;
  }

  if (msg.type === "media") {
    try {
      const file = await downloadMedia(msg.mediaId);
      const resource = await createFileResource({ title: msg.fileName || msg.caption || "File from WhatsApp", description: `Sent by the owner on WhatsApp.${msg.caption ? ` Caption: ${msg.caption}` : ""}`, category: "company", trustLevel: "verified_company", fileName: msg.fileName || `whatsapp.${EXT[file.mimeType] ?? "bin"}`, data: file.data, createdBy: "whatsapp" });
      const [request] = await db.select().from(schema.cmoRequests).where(eq(schema.cmoRequests.status, "open")).orderBy(desc(schema.cmoRequests.createdAt)).limit(1);
      const mission = request?.missionId ? (await db.select().from(schema.cmoMissions).where(eq(schema.cmoMissions.id, request.missionId)))[0] : await latestMission(ACTIVE);
      if (request) await db.update(schema.cmoRequests).set({ resourceIds: [...request.resourceIds, resource.id], status: "answered", updatedAt: new Date() }).where(eq(schema.cmoRequests.id, request.id));
      else if (mission) await db.insert(schema.cmoRequests).values({ missionId: mission.id, kind: "file", question: "Files sent without being asked", status: "answered", resourceIds: [resource.id] });
      if (mission) await say(mission.id, TEAM.concierge, `You sent "${resource.title}". The Designer will use it.`, { kind: "human" });
      await sendText(mission ? `Got it, saved to the library. ${file.mimeType.startsWith("image/") ? "The team will use your photos in the next posts." : ""}` : "Got it, saved to the library.");
    } catch (err) {
      await sendText(`I couldn't save that file: ${err instanceof Error ? err.message : "unknown error"}`);
    }
    return;
  }

  // Text. A pending "change it" turns the next message into the change request.
  const awaitingChange = await getSetting<string>("cmo.awaitingChange", "");
  if (awaitingChange) {
    await setSetting("cmo.awaitingChange", "");
    await changePlan(awaitingChange, msg.text);
    await sendText("Thanks. The Strategist is reworking the plan; I'll send the new one shortly.");
    kick(awaitingChange);
    return;
  }

  const missions = await db.select().from(schema.cmoMissions).where(inArray(schema.cmoMissions.status, [...ACTIVE, "awaiting_plan", "paused"])).orderBy(desc(schema.cmoMissions.createdAt)).limit(3);
  const cmo = await getCmoConfig();
  const decision = await conciergeRoute(msg.text, { missions: missions.map((m) => ({ goal: m.goal, status: m.status })), autonomy: cmo.autonomy, publishMode: cmo.publishMode });
  const current = missions[0] ?? null;
  try {
    switch (decision.action) {
      case "new_goal": {
        const m = await createMission(decision.goal || msg.text, "whatsapp");
        await sendText(`${decision.reply}\n\nThe Strategist is drafting a plan now.`);
        kick(m.id);
        return;
      }
      case "status":
        await sendText(await statusText());
        return;
      case "report":
        await sendText((await reportText()).slice(0, 4000));
        return;
      case "improve": {
        // A lesson belongs to the company of the latest goal.
        const plan = (await latestMission())?.plan;
        const key = lessonsKey(plan?.adProjectId ? await brandProject(plan.adProjectId) : null);
        const learnings = await getSetting<string[]>(key, []);
        await setSetting(key, [...learnings, `From the owner: ${decision.feedback || msg.text}`].slice(-30));
        await sendText(decision.reply || "Thanks, the whole team will use that from now on.");
        return;
      }
      case "approve_plan": {
        const waiting = missions.find((m) => m.status === "awaiting_plan");
        if (!waiting) return void (await sendText("There's no plan waiting for approval right now."));
        await approvePlan(waiting.id);
        await sendText(decision.reply || "Approved. The team is producing it now.");
        kick(waiting.id);
        return;
      }
      case "change_plan": {
        const target = missions.find((m) => m.status === "awaiting_plan") ?? current;
        if (!target) return void (await sendText("There's no plan to change. Send me a goal first."));
        await changePlan(target.id, decision.feedback || msg.text);
        await sendText(decision.reply || "Reworking the plan now.");
        kick(target.id);
        return;
      }
      case "pause":
      case "resume":
      case "stop": {
        const target = decision.action === "resume" ? (await latestMission(["paused", "failed"])) : current;
        if (!target) return void (await sendText("There's no mission to change right now."));
        await setMissionState(target.id, decision.action);
        await sendText(decision.reply || `Done: ${decision.action}.`);
        return;
      }
      case "set_mode": {
        const saved = await getSetting<Record<string, unknown>>("cmo", {});
        await setSetting("cmo", { ...saved, ...(decision.autonomy ? { autonomy: decision.autonomy } : {}), ...(decision.publishMode ? { publishMode: decision.publishMode } : {}) });
        await sendText(decision.reply || "Settings updated.");
        return;
      }
      default:
        await sendText(decision.reply || "I'm here. Send me a goal, ask for the status, or send photos for the posts.");
    }
  } catch (err) {
    await sendText(err instanceof Error ? err.message : "That did not work.");
  }
}

export async function openRequests() {
  const db = await getDb();
  return db.select().from(schema.cmoRequests).where(and(eq(schema.cmoRequests.status, "open")));
}
