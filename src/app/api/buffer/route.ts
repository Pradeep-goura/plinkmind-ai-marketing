import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import type { BufferChannelChoice } from "@/db/schema";
import { hostOf, isOwnBrand } from "@/ads/brand";
import { BufferError, bufferKey, listChannels } from "@/buffer/client";
import { BUFFER_NETWORKS } from "@/buffer/queue";
import { ApiError, parseBody, route } from "@/lib/api";
import { logActivity } from "@/lib/activity";
import { getAuthSecret } from "@/lib/crypto";
import { rateLimit } from "@/lib/rate-limit";
import { getSecret, saveSecret } from "@/lib/settings";

const readable = (err: unknown): never => {
  if (err instanceof BufferError) throw new ApiError(err.kind === "refused" ? 400 : 502, err.message, "BUFFER");
  throw err;
};

export const GET = route(async () => {
  const db = await getDb();
  const projects = await db.select().from(schema.adProjects);
  const companies = projects.map((p) => ({ id: p.id, name: p.brand?.name ?? p.name, site: hostOf(p.url), own: isOwnBrand(p), channels: p.bufferChannels }));
  const key = await bufferKey();
  const base = { hasKey: Boolean(key), keySavedHere: Boolean(await getSecret("buffer.apiKey")), networks: BUFFER_NETWORKS, companies };
  if (!key) return { ...base, channels: [], problem: null };
  try {
    return { ...base, channels: await listChannels(), problem: null };
  } catch (err) {
    return { ...base, channels: [], problem: err instanceof BufferError ? err.message : "Buffer could not be reached." };
  }
});

const inputSchema = z.union([
  z.object({ apiKey: z.string().trim().min(10, "Paste the whole API key.").max(2000) }),
  z.object({ clearKey: z.literal(true) }),
  z.object({ companyId: z.string().uuid(), network: z.enum(BUFFER_NETWORKS as [string, ...string[]]), channelId: z.string().max(100) }),
]);

export const POST = route(async (req) => {
  rateLimit("buffer", 30, 60000);
  const input = await parseBody(req, inputSchema);
  const db = await getDb();
  if ("apiKey" in input) {
    if (!getAuthSecret()) throw new ApiError(400, "AUTH_SECRET is missing, so keys cannot be stored safely. Run npm run setup.", "NO_ENCRYPTION");
    // Checked before it is saved, so a wrong key is noticed now and not on posting day.
    const channels = await listChannels(input.apiKey).catch(readable);
    await saveSecret("buffer.apiKey", input.apiKey);
    await logActivity({ action: "Buffer connected", detail: `${channels!.length} channels`, actor: "user" });
    return { channels: channels!.length };
  }
  if ("clearKey" in input) {
    const held = (await db.select({ posts: schema.cmoPosts.bufferPosts }).from(schema.cmoPosts)).filter((p) => Object.values(p.posts).some((b) => ["sending", "scheduled", "unknown"].includes(b.status))).length;
    if (held) throw new ApiError(400, `${held} post${held === 1 ? " is" : "s are"} still in Buffer's schedule. Take them back first, or they go out without the app knowing.`, "LOCKED");
    await saveSecret("buffer.apiKey", null);
    await logActivity({ action: "Buffer key removed", actor: "user" });
    return { ok: true };
  }
  const projects = await db.select().from(schema.adProjects);
  const company = projects.find((p) => p.id === input.companyId);
  if (!company) throw new ApiError(404, "Company not found.", "NOT_FOUND");
  const next: Record<string, BufferChannelChoice> = { ...company.bufferChannels };
  delete next[input.network];
  if (input.channelId) {
    const channel = (await listChannels().catch(readable))!.find((c) => c.id === input.channelId);
    if (!channel || channel.service !== input.network) throw new ApiError(400, "Choose a channel from the list.", "UNKNOWN_CHANNEL");
    if (channel.disconnected || channel.locked) throw new ApiError(400, `${channel.name} is ${channel.locked ? "locked" : "disconnected"} in Buffer. Fix that in Buffer first.`, "NOT_READY");
    const taken = projects.find((p) => p.id !== company.id && Object.values(p.bufferChannels).some((c) => c.id === channel.id) && hostOf(p.url) !== hostOf(company.url) && !(isOwnBrand(p) && isOwnBrand(company)));
    if (taken) throw new ApiError(409, `${channel.name} already belongs to ${taken.brand?.name ?? taken.name}. One company's posts never go on another's channel.`, "TAKEN");
    next[input.network] = { id: channel.id, name: channel.name, type: channel.type, organizationId: channel.organizationId };
  }
  await db.update(schema.adProjects).set({ bufferChannels: next }).where(eq(schema.adProjects.id, company.id));
  await logActivity({ action: `Buffer channel for ${company.brand?.name ?? company.name}`, detail: `${input.network}: ${next[input.network]?.name ?? "none"}`, actor: "user" });
  return { ok: true };
});
