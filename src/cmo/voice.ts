// The owner's voice and rules. Every agent that writes or plans reads this, so the work sounds like the owner.
import { getSetting } from "@/lib/settings";

export type VoiceProfile = {
  /** What the business sells, who it serves, and anything a new team member should know. */
  business: string;
  /** The main offer, in one or two sentences. */
  offer: string;
  prices: string;
  /** A few real posts and messages by the owner, pasted as they are. */
  samples: string;
  neverSay: string;
  rules: string;
};

export const EMPTY_VOICE: VoiceProfile = { business: "", offer: "", prices: "", samples: "", neverSay: "", rules: "" };

export async function getVoice(): Promise<VoiceProfile> {
  const saved = await getSetting<Partial<VoiceProfile>>("voice", {});
  return Object.fromEntries(Object.keys(EMPTY_VOICE).map((k) => [k, saved[k as keyof VoiceProfile] ?? ""])) as VoiceProfile;
}

/** The voice and rules, written for an agent's instructions. Empty fields are left out. */
export function voiceBlock(v: VoiceProfile) {
  const parts = [
    v.business && `About the business (from the owner): ${v.business}`,
    v.offer && `The offer: ${v.offer}`,
    v.prices && `Prices (only quote these, never invent others): ${v.prices}`,
    v.samples && `How the owner writes. Match this voice, length and warmth, without copying sentences:\n${v.samples.slice(0, 4000)}`,
    v.neverSay && `Never say or do: ${v.neverSay}`,
    v.rules && `The owner's rules: ${v.rules}`,
  ].filter(Boolean);
  return parts.length ? `The owner's voice and rules:\n${parts.join("\n")}` : "";
}
