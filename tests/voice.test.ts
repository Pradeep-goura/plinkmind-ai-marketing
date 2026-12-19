import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { getDb, schema } from "@/db";
import { captionChunks, captionsToSrt, captionStrip, timeChunks } from "@/media/captions";
import { findFfmpeg, renderVideoFile } from "@/media/video";
import { defaultVoice, setDefaultVoice, speakable, voiceById, voiceForProject, voiceForText, voiceInstalled, voiceoverBrief, voiceTrack, wavData } from "@/media/voice";

const installed = await voiceInstalled();

describe("captions", () => {
  it("splits a line into short groups that end at punctuation and lose no word", () => {
    const text = "Your busiest machine is also your only classroom. What if trainees could practise, without stopping?";
    const chunks = captionChunks(text);
    expect(chunks.join(" ")).toBe(text);
    expect(chunks).toContain("also your only classroom.");
    for (const c of chunks) expect(c.split(" ").length).toBeLessThanOrEqual(5);
    expect(captionChunks("आपकी मशीन ही क्लासरूम है। सोचिए")).toEqual(["आपकी मशीन ही क्लासरूम है।", "सोचिए"]);
    expect(captionChunks("One — two")).toEqual(["One — two"]);
    expect(captionChunks("")).toEqual([]);
  });

  it("gives longer words more time and fills the whole line", () => {
    const timed = timeChunks(["a", "b", "c"], [1, 2, 1], 4);
    expect(timed.map((t) => [t.start, t.end])).toEqual([[0, 1], [1, 3], [3, 4]]);
    expect(captionsToSrt(timed)).toContain("2\n00:00:01,000 --> 00:00:03,000\nb\n");
  });

  it("draws a strip as wide as the video, also for one very long word", async () => {
    for (const text of ["Hello", "x".repeat(60), "आपकी मशीन", ""]) {
      const meta = await sharp(await captionStrip(text, 1080, 1920)).metadata();
      expect([meta.width, meta.height, meta.hasAlpha]).toEqual([1080, 162, true]);
    }
  });
});

describe("voice choice", () => {
  it("cleans text, and reads Hindi script with a Hindi voice", () => {
    expect(speakable("Try it *now* 🚀 #training")).toBe("Try it now training");
    expect(voiceForText(voiceById("af_heart")!, "नमस्ते").lang).toBe("hi");
    expect(voiceForText(voiceById("am_michael")!, "Hello").id).toBe("am_michael");
  });

  it("puts lines at their times on one track", () => {
    const track = wavData(voiceTrack([{ start: 1, pcm: Buffer.from([1, 2, 3, 4]) }], 2));
    expect(track.length).toBe(2 * 24000 * 2);
    expect([...track.subarray(48000, 48004)]).toEqual([1, 2, 3, 4]);
    expect(track[47999]).toBe(0);
  });

  it("uses the default voice unless the video says otherwise", async () => {
    // English is the default until something else is saved.
    expect((await defaultVoice())?.id).toBe(installed ? "af_heart" : undefined);
    await setDefaultVoice("hf_alpha");
    const id = installed ? "hf_alpha" : undefined;
    expect((await defaultVoice())?.id).toBe(id);
    expect((await voiceForProject({ voice: null, audioResourceId: null }))?.id).toBe(id);
    expect(await voiceForProject({ voice: "none", audioResourceId: null })).toBeNull();
    expect(await voiceForProject({ voice: null, audioResourceId: "x" })).toBeNull();
    if (installed) expect(await voiceoverBrief()).toContain("Devanagari");
    await setDefaultVoice("");
    expect(await defaultVoice()).toBeNull();
    expect(await voiceoverBrief()).toBeNull();
    const db = await getDb();
    const [row] = await db.insert(schema.videoProjects).values({ title: "V", voice: "af_heart", captions: [{ start: 0, end: 1, text: "Hi" }] }).returning();
    expect((await db.select().from(schema.videoProjects).where(eq(schema.videoProjects.id, row.id)))[0].captions).toEqual([{ start: 0, end: 1, text: "Hi" }]);
  });
});

// Needs the 142 MB voice files, so it is skipped on a computer that does not have them.
describe.skipIf(!installed)("a spoken video", () => {
  it("makes the scene long enough for its line and adds sound and captions", async () => {
    const captions: { start: number; end: number; text: string }[] = [];
    const data = await renderVideoFile({
      format: "square",
      voice: voiceById("af_heart"),
      onCaptions: (c) => captions.push(...c),
      scenes: [{ durationSec: 1, onScreenText: "One", voiceover: "This line takes longer than one second to say." }, { durationSec: 1, onScreenText: "Two", voiceover: "" }],
    });
    const dir = await mkdtemp(path.join(os.tmpdir(), "pm-voice-test-"));
    try {
      const file = path.join(dir, "v.mp4");
      await writeFile(file, data);
      const info = await promisify(execFile)((await findFfmpeg())!, ["-i", file, "-af", "volumedetect", "-f", "null", "-"]);
      const [, s] = /Duration: 00:00:([\d.]+)/.exec(info.stderr)!;
      expect(Number(s)).toBeGreaterThan(captions.at(-1)!.end + 1);
      expect(Number(/max_volume: (-?[\d.]+)/.exec(info.stderr)![1])).toBeGreaterThan(-12);
      expect(captions.map((c) => c.text).join(" ")).toBe("This line takes longer than one second to say.");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 180000);
});
