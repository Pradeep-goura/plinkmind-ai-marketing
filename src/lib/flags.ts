// Feature flags and kill switches, for the whole server. The admin turns one off on the Admin page and it counts
// within seconds, without a new build. FLAG_<NAME>=on|off in the environment wins over the Admin page.
import { eq } from "drizzle-orm";
import { getMainDb } from "@/db/main";
import { adminSettings } from "@/db/main-schema";
import { ApiError } from "./api-error";
import { appEnv } from "./app-env";

export const FLAGS = {
  autopilot: { label: "Work by itself", description: "The AI CMO works on goals in the background. Off: nothing moves until it is on again.", staging: true },
  publishing: { label: "Post to social accounts", description: "Posts go out to Instagram, LinkedIn, Buffer and the blog. Off: due posts wait.", staging: false },
  adLaunch: { label: "Launch ads on Meta", description: "New ads can be created in Meta and turned on. Off: pausing and results still work.", staging: false },
  aiVideo: { label: "AI video clips", description: "New AI video clips can be started. Off: other footage is used.", staging: true },
} as const;

export type Flag = keyof typeof FLAGS;
type Saved = Partial<Record<Flag, boolean>>;

const KEY = "flags";
const FRESH_MS = 5000;
const store = globalThis as unknown as { __pmFlags?: { at: number; value: Saved } };

const envName = (flag: Flag) => `FLAG_${flag.replace(/[A-Z]/g, (c) => `_${c}`).toUpperCase()}`;

function fromEnv(flag: Flag): boolean | null {
  const v = process.env[envName(flag)]?.trim().toLowerCase();
  if (v === "on" || v === "true" || v === "1") return true;
  if (v === "off" || v === "false" || v === "0") return false;
  return null;
}

async function saved(): Promise<Saved> {
  if (store.__pmFlags && Date.now() - store.__pmFlags.at < FRESH_MS) return store.__pmFlags.value;
  const db = await getMainDb();
  const [row] = await db.select().from(adminSettings).where(eq(adminSettings.key, KEY));
  const value = (row?.value ?? {}) as Saved;
  store.__pmFlags = { at: Date.now(), value };
  return value;
}

// On a staging copy nothing reaches real people or spends money unless it is turned on there.
const fallback = (flag: Flag) => (appEnv() === "staging" ? FLAGS[flag].staging : true);

export async function isOn(flag: Flag): Promise<boolean> {
  return fromEnv(flag) ?? (await saved())[flag] ?? fallback(flag);
}

/** Throws a clear message when the switch is off. For things a person asked for. */
export async function requireFlag(flag: Flag): Promise<void> {
  if (!(await isOn(flag))) throw new ApiError(503, `"${FLAGS[flag].label}" is turned off on this server right now. The admin can turn it on again on the Admin page.`, "TURNED_OFF");
}

export async function listFlags() {
  const now = await saved();
  return (Object.keys(FLAGS) as Flag[]).map((id) => ({ id, label: FLAGS[id].label, description: FLAGS[id].description, on: fromEnv(id) ?? now[id] ?? fallback(id), fixedBy: fromEnv(id) === null ? null : envName(id) }));
}

export async function setFlag(flag: Flag, on: boolean): Promise<void> {
  const db = await getMainDb();
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(adminSettings).where(eq(adminSettings.key, KEY));
    const value = { ...((row?.value ?? {}) as Saved), [flag]: on };
    await tx.insert(adminSettings).values({ key: KEY, value }).onConflictDoUpdate({ target: adminSettings.key, set: { value } });
  });
  store.__pmFlags = undefined;
}

/** Forgets the values read a moment ago (tests). */
export const forgetFlags = () => {
  store.__pmFlags = undefined;
};
