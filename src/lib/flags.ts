// Kill switches for the whole server. FLAG_<NAME>=off in the server's settings (.env.local) stops one part of the app;
// it counts after a restart.
import { ApiError } from "./api-error";
import { appEnv } from "./app-env";

// On a staging copy nothing reaches real people or spends money unless it is turned on there.
export const FLAGS = {
  autopilot: { label: "Work by itself", staging: true },
  publishing: { label: "Post to social accounts", staging: false },
  adLaunch: { label: "Launch ads on Meta", staging: false },
  aiVideo: { label: "AI video clips", staging: true },
} as const;

export type Flag = keyof typeof FLAGS;

const envName = (flag: Flag) => `FLAG_${flag.replace(/[A-Z]/g, (c) => `_${c}`).toUpperCase()}`;

export function isOn(flag: Flag): boolean {
  const v = process.env[envName(flag)]?.trim().toLowerCase();
  if (v === "on" || v === "true" || v === "1") return true;
  if (v === "off" || v === "false" || v === "0") return false;
  return appEnv() === "staging" ? FLAGS[flag].staging : true;
}

/** Throws a clear message when the switch is off. For things a person asked for. */
export function requireFlag(flag: Flag): void {
  if (!isOn(flag)) throw new ApiError(503, `"${FLAGS[flag].label}" is turned off on this server right now. It is turned on again with ${envName(flag)} in the server's settings.`, "TURNED_OFF");
}
