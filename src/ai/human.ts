// Phrases that make a post read as machine-written. The list is short on purpose: only ones people rarely use.
const TELLS: RegExp[] = [
  /\bin today['’]s (?:fast[- ]paced|digital|ever[- ]\w+)[^.\n]{0,30}/i,
  /\b(?:delve|delving) into\b/i,
  /\bunlock (?:the )?(?:full )?(?:power|potential)\b/i,
  /\bgame[- ]chang(?:er|ing)\b/i,
  /\b(?:take|taking) (?:your|it) [^.\n]{0,40}to the next level\b/i,
  /\bit['’]s not (?:just )?[^.,\n]{2,50}[,.;—-]+\s*it['’]s\b/i,
  /\bthe future of [^.\n]{2,30} is here\b/i,
  /\b(?:ever-evolving|cutting-edge|revolutioni[sz]e)\b/i,
  /\bas an ai\b/i,
];

/** The robotic phrases in a text, as they are written there. */
export const roboticPhrases = (text: string) => TELLS.flatMap((re) => re.exec(text)?.[0].trim() ?? []);
