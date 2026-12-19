// Writes the profile and the week's brief as plain JSON files, so they can be read without the app.
// The database stays the source of truth: a file that cannot be written never stops the work.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { currentWorkspace, workspaceDir } from "@/workspace/context";

/** OUTPUT_DIR (or ./output) for the owner, `<workspace folder>/output` for other workspaces. */
const root = () => {
  const ws = currentWorkspace();
  return ws.owner ? process.env.OUTPUT_DIR || "./output" : path.join(/* turbopackIgnore: true */ workspaceDir(ws), "output");
};

/** The folder one week's files for one company go in. */
export function weekFolder(weekId: string, site: string) {
  const company = site.toLowerCase().replace(/[^a-z0-9.-]+/g, "-").replace(/^\.+/, "") || "company";
  return path.join(/* turbopackIgnore: true */ root(), "campaigns", weekId, company);
}

export async function writeWeekFile(weekId: string, site: string, name: string, data: unknown): Promise<string | null> {
  const dir = weekFolder(weekId, site);
  try {
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, name);
    await writeFile(file, `${JSON.stringify(data, null, 2)}\n`);
    return file;
  } catch (err) {
    console.error("[cmo] could not write", name, err instanceof Error ? err.message : err);
    return null;
  }
}
