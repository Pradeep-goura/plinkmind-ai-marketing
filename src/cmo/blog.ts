// Publishes the CMO's SEO articles: to dev.to through its API, and to a GitHub Pages (Jekyll) blog
// by committing the Markdown post and its cover picture to the repository.
import sharp from "sharp";
import type { CmoArticle } from "@/db/schema";
import { getBlogConfig, getDevtoConfig } from "@/lib/settings";
import { PublishError } from "./social";

/** dev.to allows at most four tags, lowercase letters and digits only. */
export const devtoTags = (tags: string[]) => [...new Set(tags.map((t) => t.toLowerCase().replace(/[^a-z0-9]/g, "")).filter(Boolean))].slice(0, 4);

export async function publishDevto(article: CmoArticle, coverUrl: string | null, canonicalUrl?: string | null) {
  const cfg = await getDevtoConfig();
  if (cfg.problem) throw new PublishError(cfg.problem);
  let res: Response;
  try {
    res = await fetch(`${cfg.baseUrl}/articles`, {
      method: "POST",
      headers: { "content-type": "application/json", "api-key": cfg.apiKey!, accept: "application/vnd.forem.api-v1+json" },
      body: JSON.stringify({ article: { title: article.title.slice(0, 128), body_markdown: article.body, published: cfg.publish, tags: devtoTags(article.tags), description: article.description.slice(0, 160), ...(coverUrl ? { main_image: coverUrl } : {}), ...(canonicalUrl ? { canonical_url: canonicalUrl } : {}) } }),
      signal: AbortSignal.timeout(60000),
    });
  } catch {
    throw new PublishError("Could not reach dev.to.");
  }
  const json = (await res.json().catch(() => ({}))) as { id?: number; url?: string; error?: string };
  if (res.status === 401) throw new PublishError("dev.to rejected the API key. Make a new one at dev.to, Settings, Extensions.");
  if (res.status === 429) throw new PublishError("dev.to's posting limit was reached. It will be tried again later.");
  if (!res.ok || !json.id) throw new PublishError(`dev.to: ${json.error ?? `error ${res.status}`}`);
  return { id: json.id, url: json.url ?? "" };
}

async function github<T>(method: string, path: string, body?: unknown): Promise<{ status: number; json: T }> {
  const cfg = await getBlogConfig();
  let res: Response;
  try {
    res = await fetch(`${cfg.apiUrl}${path}`, { method, headers: { authorization: `Bearer ${cfg.token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60000) });
  } catch {
    throw new PublishError("Could not reach GitHub.");
  }
  const json = (await res.json().catch(() => ({}))) as T & { message?: string };
  if (res.status === 401) throw new PublishError("GitHub rejected the token. Make a new one with access to the blog repository (Contents: read and write).");
  if (res.status === 403) throw new PublishError(`GitHub refused: ${json.message ?? "the token cannot write to this repository"}.`);
  if (!res.ok && res.status !== 404) throw new PublishError(`GitHub: ${json.message ?? `error ${res.status}`}`);
  return { status: res.status, json };
}

/** Creates or replaces one file in the repository. */
async function putFile(path: string, content: Buffer, message: string) {
  const cfg = await getBlogConfig();
  const enc = path.split("/").map(encodeURIComponent).join("/");
  const existing = await github<{ sha?: string }>("GET", `/repos/${cfg.repo}/contents/${enc}?ref=${encodeURIComponent(cfg.branch)}`);
  const { status } = await github("PUT", `/repos/${cfg.repo}/contents/${enc}`, { message, content: content.toString("base64"), branch: cfg.branch, ...(existing.status === 200 && existing.json.sha ? { sha: existing.json.sha } : {}) });
  if (status === 404) throw new PublishError(`GitHub could not find the repository ${cfg.repo} or branch ${cfg.branch}.`);
}

const yaml = (s: string) => JSON.stringify(s);

/** The Jekyll post: front matter, then the article. The cover sits in assets/img so the blog serves it itself. */
export async function publishBlog(article: CmoArticle, cover: Buffer | null, date = new Date()) {
  const cfg = await getBlogConfig();
  if (cfg.problem) throw new PublishError(cfg.problem);
  const day = date.toISOString().slice(0, 10);
  const imagePath = cover ? `assets/img/${day}-${article.slug}.jpg` : null;
  if (cover && imagePath) await putFile(imagePath, await sharp(cover).flatten({ background: "#ffffff" }).jpeg({ quality: 86 }).toBuffer(), `Cover for "${article.title}"`);
  const front = ["---", "layout: post", `title: ${yaml(article.title)}`, `description: ${yaml(article.description)}`, `date: ${date.toISOString().replace("T", " ").slice(0, 19)} +0000`, `tags: [${article.tags.map(yaml).join(", ")}]`, ...(imagePath ? [`image: /${imagePath}`] : []), "---", ""].join("\n");
  const body = imagePath ? `![${article.title.replace(/[[\]]/g, "")}](${cfg.siteUrl}/${imagePath})\n\n${article.body}` : article.body;
  const path = `${cfg.folder}/${day}-${article.slug}.md`;
  await putFile(path, Buffer.from(front + body), `Add "${article.title}"`);
  const [y, m, d] = day.split("-");
  return { path, url: `${cfg.siteUrl}/${y}/${m}/${d}/${article.slug}.html`, imageUrl: imagePath ? `${cfg.siteUrl}/${imagePath}` : null };
}
