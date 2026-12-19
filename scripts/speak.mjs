// Turns text into speech on this computer with the Kokoro voice model. Started by src/media/voice.ts
// as its own process, so its memory is freed when it ends and a crash cannot take the app down.
// Reads a job from stdin: { dir, sid, lang, speed, lines: [{ file, chunks: ["words", ...] }] }
// Writes one WAV per line, and prints [{ seconds, weights }], where weights is the spoken length of each chunk.
import { readFileSync } from "node:fs";
import path from "node:path";
import ESpeakNg from "espeak-ng";
import sherpa from "sherpa-onnx-node";

const job = JSON.parse(readFileSync(0, "utf8"));
const known = new Set(readFileSync(path.join(job.dir, "tokens.txt"), "utf8").split("\n").map((l) => l.split(" ")[0]).filter(Boolean));
const english = job.lang !== "hi";

async function espeak(lines) {
  const engine = await ESpeakNg({
    preRun: [(m) => m.FS.writeFile("in.txt", lines.join("\n\n"))],
    arguments: ["-q", "--ipa", "--tie=^", "--phonout", "out.txt", "-v", job.lang, "-f", "in.txt"],
  });
  return engine.FS.readFile("out.txt", { encoding: "utf8" }).split("\n").map((l) => l.trim()).filter(Boolean);
}

// The model was trained on its own spelling of these sounds, not on plain IPA.
const PAIRS = { "a^ɪ": "I", "a^ʊ": "W", "e^ɪ": "A", "o^ʊ": "O", "ə^ʊ": "Q", "ɔ^ɪ": "Y", "d^ʒ": "ʤ", "t^ʃ": "ʧ", "d^z": "ʣ", "t^s": "ʦ" };
function toModel(ipa) {
  let s = ipa.replace(/\([a-z-]+\)/g, "");
  for (const [from, to] of Object.entries(PAIRS)) s = s.replaceAll(from, to);
  s = s.replaceAll("^", "");
  if (english) s = s.replaceAll("ɚ", "əɹ").replaceAll("ɜːɹ", "ɜɹ").replaceAll("ɜː", "ɜɹ").replaceAll("ɐ", "ə").replaceAll("ː", "");
  return [...s.normalize("NFD")].filter((c) => c === " " || known.has(c)).join("").replace(/\s+/g, " ").trim();
}

const all = job.lines.flatMap((l) => l.chunks);
let ipa = await espeak(all);
// Usually there is one line per chunk. If a chunk was split in two, each one is read on its own instead.
if (ipa.length !== all.length) {
  ipa = [];
  for (const chunk of all) ipa.push((await espeak([chunk])).join(" "));
}

const tts = await sherpa.OfflineTts.createAsync({
  model: { kokoro: { model: path.join(job.dir, "model.int8.onnx"), voices: path.join(job.dir, "voices.bin"), tokens: path.join(job.dir, "tokens.txt") }, numThreads: 2, provider: "cpu" },
  maxNumSentences: 1,
});

/** Cuts the silence the model leaves before and after the words, so captions start with the voice. */
function trim(samples, rate) {
  const loud = (i) => Math.abs(samples[i]) > 0.01;
  let a = 0;
  let b = samples.length - 1;
  while (a < b && !loud(a)) a++;
  while (b > a && !loud(b)) b--;
  return samples.slice(Math.max(0, a - Math.round(rate * 0.04)), Math.min(samples.length, b + Math.round(rate * 0.12)));
}

const out = [];
let n = 0;
for (const line of job.lines) {
  const weights = [];
  const sentences = [""];
  for (const chunk of line.chunks) {
    const sounds = toModel(ipa[n++] ?? "");
    const mark = /[।.!?…]["'”’)]*$/.test(chunk) ? (/[!?]/.exec(chunk.slice(-2))?.[0] ?? ".") : /[,;:]$/.test(chunk) ? chunk.slice(-1) : "";
    weights.push(sounds.replace(/[ ˈˌ]/g, "").length + (mark ? (mark === "," ? 3 : 6) : 0));
    const last = sentences.length - 1;
    sentences[last] = `${sentences[last]} ${sounds}${mark}`.trim();
    if (/[.!?]/.test(mark) || sentences[last].length > 320) sentences.push("");
  }
  const phonemes = sentences.filter((s) => /\p{L}/u.test(s)).map((s) => [...s].map((c) => c.codePointAt(0)));
  if (!phonemes.length) {
    out.push({ seconds: 0, weights });
    continue;
  }
  const audio = await tts.generateAsync({ text: "", generationConfig: new sherpa.GenerationConfig({ sid: job.sid, speed: job.speed ?? 1, phonemeCodepoints: phonemes }) });
  const samples = trim(audio.samples, audio.sampleRate);
  sherpa.writeWave(line.file, { samples, sampleRate: audio.sampleRate });
  out.push({ seconds: samples.length / audio.sampleRate, weights });
}
process.stdout.write(`\n@@${JSON.stringify(out)}\n`, () => process.exit(0));
