// Voice-over made on this computer with Kokoro, an open model. No account, no key and no limit.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { logActivity } from "@/lib/activity";
import { getSetting, setSetting } from "@/lib/settings";
import { currentWorkspace, workspaceDir } from "@/workspace/context";
import { captionChunks, timeChunks, type Caption } from "./captions";

export type Voice = { id: string; label: string; lang: "en-us" | "en-gb" | "hi"; sid: number };
/** The best-rated voices of the model for each language. "sid" is the voice's place in voices.bin. */
export const VOICES: Voice[] = [
  { id: "af_heart", label: "Heart, woman, American English", lang: "en-us", sid: 3 },
  { id: "am_michael", label: "Michael, man, American English", lang: "en-us", sid: 16 },
  { id: "bf_emma", label: "Emma, woman, British English", lang: "en-gb", sid: 21 },
  { id: "hf_alpha", label: "Alpha, woman, Hindi", lang: "hi", sid: 31 },
  { id: "hf_beta", label: "Beta, woman, Hindi", lang: "hi", sid: 32 },
  { id: "hm_omega", label: "Omega, man, Hindi", lang: "hi", sid: 33 },
  { id: "hm_psi", label: "Psi, man, Hindi", lang: "hi", sid: 34 },
];
export const voiceById = (id: string | null | undefined) => VOICES.find((v) => v.id === id) ?? null;

export const SAMPLE_TEXT = {
  en: "Your busiest machine is also your only classroom. What if every trainee could practise on it, without stopping the line?",
  hi: "आपकी सबसे व्यस्त मशीन ही आपकी क्लासरूम है। सोचिए, अगर हर ट्रेनी बिना काम रोके उस पर अभ्यास कर सके?",
};

const SOURCE = "https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_0/resolve/main";
const FILES = [
  { name: "tokens.txt", size: 687, sha256: "6ebb6bb288f20f3ae8d004d3c2ca27697da27c037d75e81a60e2a6a663f95425" },
  { name: "voices.bin", size: 28200960, sha256: "1c5a5b983d3d50d8586d437a51f3faa2da7919ce76a013c081e65671a3447c29" },
  { name: "model.int8.onnx", size: 114202993, sha256: "75635ea3b85a32d00094dcdd61a258aba87c160f7c264c304a7b3ae9d734195e" },
];
export const VOICE_DOWNLOAD_MB = Math.round(FILES.reduce((n, f) => n + f.size, 0) / 1e6);

/** The voice files and samples: VOICE_DIR (or data/voice) for the owner, `<workspace folder>/voice` for others. */
export const voiceDir = () => {
  const ws = currentWorkspace();
  if (ws.owner) return path.resolve(/*turbopackIgnore: true*/ process.env.VOICE_DIR || "./data/voice");
  return path.join(/*turbopackIgnore: true*/ workspaceDir(ws), "voice");
};

export async function voiceInstalled() {
  const sizes = await Promise.all(FILES.map((f) => stat(path.join(/*turbopackIgnore: true*/ voiceDir(), f.name)).then((s) => s.size === f.size, () => false)));
  return sizes.every(Boolean);
}

type InstallState = { running: boolean; error: string | null };
/** One download state per voice folder, so one workspace's download never stands in for another's. */
const installs = new Map<string, InstallState>();
const installFor = (dir: string) => {
  let state = installs.get(dir);
  if (!state) installs.set(dir, (state = { running: false, error: null }));
  return state;
};
export const installState = () => ({ ...installFor(voiceDir()) });

/** Downloads the voice files once. A file counts only when its checksum is right. */
export async function installVoice() {
  const dir = voiceDir();
  const install = installFor(dir);
  if (install.running) return;
  install.running = true;
  install.error = null;
  try {
    await mkdir(dir, { recursive: true });
    for (const f of FILES) {
      const target = path.join(/*turbopackIgnore: true*/ dir, f.name);
      if (await stat(target).then((s) => s.size === f.size, () => false)) continue;
      const part = `${target}.part`;
      const res = await fetch(`${SOURCE}/${f.name}`, { signal: AbortSignal.timeout(30 * 60000) });
      if (!res.ok || !res.body) throw new Error(`The voice files could not be downloaded (${res.status}).`);
      await pipeline(Readable.fromWeb(res.body as never), createWriteStream(part));
      const hash = createHash("sha256");
      await pipeline(createReadStream(part), hash);
      if (hash.digest("hex") !== f.sha256) {
        await rm(part, { force: true });
        throw new Error("A voice file arrived damaged. Try again.");
      }
      await rename(part, target);
    }
    await logActivity({ action: "Voice-over files downloaded", detail: `${VOICE_DOWNLOAD_MB} MB`, actor: "video" });
  } catch (err) {
    install.error = err instanceof Error ? err.message : "The download failed.";
    await logActivity({ level: "error", action: "Voice-over download failed", detail: install.error, actor: "video" });
  } finally {
    install.running = false;
  }
}

/** The saved choice: a voice id, or "" when voice-over is off. English (Heart) until something else is saved. */
export const chosenVoice = async () => (await getSetting<{ voice?: string }>("speech", {})).voice ?? "af_heart";

/** The voice new videos use. Null when none is chosen or the files are not on this computer. */
export async function defaultVoice(): Promise<Voice | null> {
  const voice = voiceById(await chosenVoice());
  return voice && (await voiceInstalled()) ? voice : null;
}
export const setDefaultVoice = (id: string) => setSetting("speech", { voice: voiceById(id)?.id ?? "" });

/**
 * The voice for one video. "none" is silent. With nothing chosen, the default voice is used, unless
 * the owner picked their own audio, which may already be a recorded voice.
 */
export async function voiceForProject(p: { voice: string | null; audioResourceId: string | null }): Promise<Voice | null> {
  if (p.voice === "none") return null;
  if (!p.voice) return p.audioResourceId ? null : defaultVoice();
  const voice = voiceById(p.voice);
  return voice && (await voiceInstalled()) ? voice : null;
}

/** What a script writer must know to write lines for this voice. Null means no voice-over is made. */
export async function voiceoverBrief(): Promise<string | null> {
  const voice = await defaultVoice();
  if (!voice) return null;
  return `Each scene also has "voiceover": the line spoken in that scene, in ${voice.lang === "hi" ? "everyday spoken Hindi, written in Devanagari script (English product names may stay in Latin letters)" : "plain spoken English"}. At most 2 words per second of the scene, one or two short sentences, no emojis, hashtags or web addresses. Together the lines tell one story. They add to the on-screen text instead of repeating it.`;
}

const DEVANAGARI = /[ऀ-ॿ]/;
/** Hindi text needs a Hindi voice. An English voice would read it as noise. */
export const voiceForText = (voice: Voice, text: string): Voice => (voice.lang !== "hi" && DEVANAGARI.test(text) ? voiceById("hf_alpha")! : voice);

/** Removes what cannot be said: emojis, markup and hashtag signs. */
export const speakable = (text: string) => text.replace(/[\p{Extended_Pictographic}️‍]/gu, "").replace(/[*_`~#<>[\]{}|]/g, " ").replace(/\s+/g, " ").trim();

function runSpeaker(job: object): Promise<{ seconds: number; weights: number[] }[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(/*turbopackIgnore: true*/ process.cwd(), "scripts", "speak.mjs")], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let out = "";
    let err = "";
    const timer = setTimeout(() => child.kill(), 10 * 60000);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err = (err + d).slice(-2000)));
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    child.on("close", () => {
      clearTimeout(timer);
      const line = out.split("\n").find((l) => l.startsWith("@@"));
      if (line) resolve(JSON.parse(line.slice(2)));
      else reject(new Error(`The voice-over could not be made. ${err.trim().split("\n").pop() ?? ""}`.trim()));
    });
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify(job));
  });
}

// One job at a time: each needs about 300 MB of memory and most of the processor.
let queue: Promise<unknown> = Promise.resolve();
const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
  const next = queue.then(work, work);
  queue = next.catch(() => {});
  return next;
};

export type SpokenLine = { seconds: number; pcm: Buffer; captions: Caption[] } | null;
export const SAMPLE_RATE = 24000;

/** The sound itself from a 16-bit mono WAV file, without its header. */
export function wavData(wav: Buffer) {
  let at = 12;
  while (at + 8 <= wav.length) {
    const size = wav.readUInt32LE(at + 4);
    if (wav.toString("latin1", at, at + 4) === "data") return wav.subarray(at + 8, at + 8 + size);
    at += 8 + size + (size % 2);
  }
  throw new Error("The voice file is not a WAV file.");
}

/** Speaks each text. An empty text gives null. Caption times start at 0 for each line. */
export async function speak(texts: string[], voice: Voice): Promise<SpokenLine[]> {
  const result: SpokenLine[] = texts.map(() => null);
  const dir = await mkdtemp(path.join(os.tmpdir(), "pm-voice-"));
  try {
    const lines = texts.map((t, i) => ({ i, text: speakable(t), file: path.join(dir, `${i}.wav`) })).filter((l) => /[\p{L}\p{N}]/u.test(l.text)).map((l) => ({ ...l, voice: voiceForText(voice, l.text), chunks: captionChunks(l.text) }));
    for (const v of new Set(lines.map((l) => l.voice))) {
      const mine = lines.filter((l) => l.voice === v);
      const spoken = await inTurn(() => runSpeaker({ dir: voiceDir(), sid: v.sid, lang: v.lang, speed: 1, lines: mine.map((l) => ({ file: l.file, chunks: l.chunks })) }));
      for (const [k, l] of mine.entries()) {
        const { seconds, weights } = spoken[k];
        if (seconds) result[l.i] = { seconds, pcm: wavData(await readFile(l.file)), captions: timeChunks(l.chunks, weights, seconds) };
      }
    }
    return result;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Puts spoken lines at their start times on one silent track. */
export function voiceTrack(lines: { start: number; pcm: Buffer }[], totalSec: number) {
  const data = Buffer.alloc(Math.ceil(totalSec * SAMPLE_RATE) * 2);
  for (const l of lines) l.pcm.copy(data, Math.round(l.start * SAMPLE_RATE) * 2);
  const head = Buffer.alloc(44);
  head.write("RIFF", 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(SAMPLE_RATE, 24);
  head.writeUInt32LE(SAMPLE_RATE * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36);
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

/** A short sample of a voice, made once and then kept. */
export async function voiceSample(voice: Voice) {
  const file = path.join(/*turbopackIgnore: true*/ voiceDir(), `sample-${voice.id}.wav`);
  const saved = await readFile(file).catch(() => null);
  if (saved) return saved;
  const [line] = await speak([SAMPLE_TEXT[voice.lang === "hi" ? "hi" : "en"]], voice);
  if (!line) throw new Error("The sample could not be made.");
  const wav = voiceTrack([{ start: 0.1, pcm: line.pcm }], line.seconds + 0.3);
  await writeFile(file, wav);
  return wav;
}
