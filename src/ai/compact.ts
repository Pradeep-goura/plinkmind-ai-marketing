// Makes a request smaller for an AI provider whose plan refuses big ones (Groq's free plan takes 8,000 tokens
// a minute). The craft guides are swapped for short versions first, then background is left out.
// The task itself, the rules and the answer format are never cut.
import type { ChatRequest } from "./llm";
import { BRAND_PLAYBOOK, CAROUSEL_PLAYBOOK, COPY_PLAYBOOK, DESIGN_PLAYBOOK, HOOK_PLAYBOOK, REEL_PLAYBOOK, SEARCH_PLAYBOOK, STRATEGY_PLAYBOOK, XR_CREATIVE_PLAYBOOK } from "./playbook";
import { IMAGE_PROMPT_GUIDE, VIDEO_PROMPT_GUIDE } from "@/media/visual-prompts";

/** Biggest savings first, so as few guides as possible are shortened. */
const SHORT: [full: string, short: string][] = [
  [DESIGN_PLAYBOOK, `Design craft: one focal point per frame, on a rule-of-thirds line; leading lines and a foreground for depth; about half the frame stays empty, with clean space for the headline; crop the product boldly. Colour about 60/30/10 with one accent, taken from the brand, on the key word only. At most three text levels, one or two typefaces, a headline of up to 8 words with strong contrast, away from the edges.`],
  [XR_CREATIVE_PLAYBOOK, `Plinkmind's creative direction (it overrides general advice about visuals): an Indian AR, VR, MR, XR and digital-twin studio. Realistic futurism: the near future already working in a real place.
- Words: start from the moment the buyer cannot afford to get wrong, then show XR rehearsing or revealing it. One industry and one buyer per piece. Name the exact format (AR on a phone, standalone VR headset, 1:1 digital twin). Real work to name when it fits: VR heavy-machinery training with JCB, holographic displays with IITM Pravartak, AR guest experiences at Park Inn by Radisson, Museum 2.0, the reconstruction of ancient Dwarka, training systems at an Indian Army base. Never add percentages, savings or ratings. Calm, precise, no hype words. Next step: book a demo at plinkmind.tech/book. Never give an email address.
- Pictures: photoreal and cinematic, real professionals in real Indian places, one glowing cyan holographic layer showing what XR adds, deep navy surroundings, one warm accent, current slim hardware, no readable text in holograms, no cartoon, robots or abstract tech. Reels open on a transformation in the first second and end on the person and the result.`],
  [COPY_PLAYBOOK, `Copy craft: one reader, one idea, one action. Concrete beats clever. Hook, problem, shift, how it works, one call to action. Short spoken sentences, facts instead of adjectives, no jargon, no exclamation marks. Headline formulas: a contrast pair, an action and its result, or the number first; never invent a number. A claim needs support from the company information, with its conditions kept. Must read as written by a person: no "It's not X, it's Y", no "No X, no Y, no Z", no "The result?", no dashes as pauses, no "Thoughts?".`],
  [BRAND_PLAYBOOK, `Brand craft: every piece must feel like the same company and could not carry a competitor's logo. Keep colours, logo and tone of voice fixed and vary the content. Promise only what the company delivers. Never redraw, stretch or crowd the logo.`],
  [VIDEO_PROMPT_GUIDE, `"aiPrompt" for each scene: 40 to 70 words, one continuous 9:16 shot with no cuts: subject and movement, real setting, camera move and lens, lighting, colours. Subject in the upper two thirds, calm lower third. Show the benefit in a real situation, never abstract technology. No text, logos or identifiable people. The first scene moves in the first second.`],
  [STRATEGY_PLAYBOOK, `Strategy craft: name the one barrier to action, one primary audience in a specific situation, and the real alternative (often doing nothing). One big idea no competitor could use. Cover reach, trust and action, strongest hook first. KPIs with how they are measured, or "set the baseline". Two or three experiments that change one thing each and can lose. Strengthen the offer (proof, a faster first result, less effort) before the words; never invent scarcity.`],
  [IMAGE_PROMPT_GUIDE, `"imagePrompt": 40 to 70 words like a photographer's brief: subject and action, real setting, camera angle and lens, lighting, colours, mood. One focal point, clean space at the top or bottom for a headline. No text, logos or identifiable people.`],
  [HOOK_PLAYBOOK, `Hooks, a different type for each piece: the costly mistake, the unexpected comparison, the open loop, the direct callout, the contrarian truth, the satisfying demo, the real choice. One person, one worry, in their words; the next line continues the hook. Never "In today's fast-paced world", "Unlock the power of", "Game-changer", "Did you know" or a line any company could use.`],
  [REEL_PLAYBOOK, `Reels: scene 1 is movement plus a line that raises a question, never a logo. Every scene changes something. One small story: problem, product in hand, visible change, next step. Seven words on screen at most. The last scene shows result and action and loops into the first. Picture, spoken line and on-screen text never repeat each other. Same person, place and light throughout.`],
  [CAROUSEL_PLAYBOOK, `Carousel: pick one structure (an exact-count list, a result with its proof, named techniques, a fair opinion, or a walkthrough that shows the result first). Slide 1 works on its own, one idea per slide, one action at the end.`],
  [SEARCH_PLAYBOOK, `Search: answer the question in the first two sentences, headings as the questions buyers type, each section starts with its answer, steps or a small table where they fit, exact names, a source for outside facts.`],
];

const OPEN = "<background>";
const CLOSE = "</background>";
/** Marks helpful but optional context, which may be left out for a provider with a small plan. */
export function background(title: string, text: string) {
  return `${OPEN}\n${title}:\n${text.replaceAll(OPEN, "").replaceAll(CLOSE, "")}\n${CLOSE}`;
}

const CHARS_PER_TOKEN = 4.4;
/** Share of the limit the request itself may fill, so there is room for the answer. */
const PROMPT_SHARE = 0.65;
const MIN_ANSWER = 1000;
/** Left out last of all the background: it is the owner's own words. */
export const OWNER_REST = "The rest of the owner's strategy";

/** The request made to fit the provider's limit, or null when nothing more can be taken out. */
export function fitRequest(req: ChatRequest, size: { limit: number; requested: number }): ChatRequest | null {
  const tokens = (text: string) => text.length / CHARS_PER_TOKEN;
  const answer = req.maxTokens ?? 4096;
  // Pictures cannot be shortened, but they count: about 2,000 tokens each.
  const pictures = req.messages.reduce((n, m) => n + (m.role === "user" ? (m.images?.length ?? 0) : 0), 0) * 2048;
  const guess = pictures + tokens(req.system + req.messages.map((m) => m.content).join("") + JSON.stringify(req.tools ?? []));
  // Some providers count the longest possible answer as part of the request, others only what is sent, and some a part of it.
  const countsAnswer = size.requested >= answer + guess * 0.5;
  const countsPart = !countsAnswer && size.requested > guess * 1.2;
  // When only a part of the answer is counted, how much is unknown. The next round measures the smaller version.
  let prompt = countsAnswer ? size.requested - answer : countsPart ? guess * 1.1 : size.requested;
  const target = size.limit * PROMPT_SHARE;

  let system = req.system;
  let messages = req.messages;
  const swap = (from: string, to: string) => {
    const count = [system, ...messages.map((m) => m.content)].reduce((n, t) => n + t.split(from).length - 1, 0);
    if (!count) return;
    system = system.split(from).join(to);
    messages = messages.map((m) => (m.content.includes(from) ? { ...m, content: m.content.split(from).join(to) } : m));
    prompt -= count * tokens(from.slice(to.length));
  };
  for (const [full, short] of SHORT) if (prompt > target) swap(full, short);
  const blocks = [system, ...messages.map((m) => m.content)].flatMap((t) => t.match(/<background>[\s\S]*?<\/background>/g) ?? [])
    .sort((a, b) => Number(a.includes(OWNER_REST)) - Number(b.includes(OWNER_REST)) || b.length - a.length);
  for (const block of blocks) if (prompt > target) swap(block, "");

  // The sizes here are estimates, so a smaller version is always worth sending: the provider measures it, and refusing it costs nothing.
  const room = Math.floor(size.limit - prompt - 100);
  const maxTokens = countsAnswer || countsPart ? Math.min(answer, Math.max(room, MIN_ANSWER)) : answer;
  const changed = system !== req.system || messages !== req.messages || maxTokens !== answer;
  return changed ? { ...req, system, messages, maxTokens } : null;
}
