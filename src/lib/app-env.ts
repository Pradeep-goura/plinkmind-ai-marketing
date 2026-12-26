// Which copy of the app this is. APP_ENV separates staging from production even though both run a production build.
import pkg from "../../package.json";

export type AppEnv = "development" | "staging" | "production";

export function appEnv(): AppEnv {
  const set = process.env.APP_ENV?.trim().toLowerCase();
  if (set === "development" || set === "staging" || set === "production") return set;
  // Unknown values count as production: nothing then treats a live server as a test copy by mistake.
  return process.env.NODE_ENV === "production" || set ? "production" : "development";
}

/** The version shown with each error: APP_RELEASE (for example a commit), or the version in package.json. */
export const release = () => process.env.APP_RELEASE?.trim() || `plinkmind@${pkg.version}`;
