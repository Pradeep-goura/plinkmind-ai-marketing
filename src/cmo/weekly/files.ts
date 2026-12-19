// Writes the profile and the week's brief as plain JSON files, so they can be read without the app.
// The database stays the source of truth: a file that cannot be written never stops the work.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const root = () => process.env.OUTPUT_DIR || "./output";

export async function writeWeekFile(weekId: string, site: string, name: string, data: unknown): Promise<string | null> {
  const company = site.toLowerCase().replace(/[^a-z0-9.-]+/g, "-").replace(/^\.+/, "") || "company";
  const dir = path.join(/* turbopackIgnore: true */ root(), "campaigns", weekId, company);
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
