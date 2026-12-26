import "./helpers/storage";
import { afterAll, beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { getLimits, saveSecret, setSetting } from "@/lib/settings";
import { startClip, waitForClip } from "@/media/ai-clips";
import { STUB_PASSCODE, startStubFreefield } from "./helpers/stub-freefield.mjs";

const VIDEO = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom0000isommp42"), Buffer.alloc(64)]);
let stub: Awaited<ReturnType<typeof startStubFreefield>>;

beforeAll(async () => {
  process.env.CLIP_POLL_MS = "10";
  stub = await startStubFreefield({ video: VIDEO, image: VIDEO });
  await setSetting("limits", { ...(await getLimits()), maxAiClipsPerDay: 200 });
  await setSetting("video", { provider: "freefield", model: "", baseUrl: stub.url });
  await saveSecret("video.apiKey", STUB_PASSCODE);
});
afterAll(() => stub.close());

it("keeps every clip when several finish at the same moment", async () => {
  const db = await getDb();
  const scenes = Array.from({ length: 6 }, (_, i) => ({ durationSec: 3, voiceover: "", onScreenText: "", visual: `Scene ${i}`, aiPrompt: `A slow shot of scene ${i}` }));
  for (let round = 0; round < 4; round++) {
    const [p] = await db.insert(schema.videoProjects).values({ title: "Race", brief: "b", format: "vertical", status: "planned", plan: { scenes } as never }).returning();
    const clips = await Promise.all(scenes.map((_, i) => startClip({ projectId: p.id, sceneIndex: i })));
    await Promise.all(clips.map((c) => waitForClip(c.id)));
    const [after] = await db.select().from(schema.videoProjects).where(eq(schema.videoProjects.id, p.id));
    expect(after.plan!.scenes.filter((s) => !s.clipResourceId)).toEqual([]);
  }
}, 60000);
