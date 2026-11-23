// Actions agents can actually perform. Each agent only receives the tools listed in its settings.
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { ToolDef } from "./llm";
import { getTavilyKey } from "@/lib/settings";
import { readResourceForAgent, searchResources } from "@/services/resources";

export type ToolContext = {
  agentId: string;
  categories: string[];
  requestInfo?: (toAgentId: string, question: string) => Promise<string>;
  usedResourceIds: Set<string>;
};

const DEFS: Record<string, ToolDef> = {
  search_resources: {
    name: "search_resources",
    description: "Search the shared marketing library. Results show each resource's trust level. Use it before relying on company or brand facts.",
    parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
  },
  read_resource: {
    name: "read_resource",
    description: "Read the text of a library resource using an id from search_resources.",
    parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  },
  request_info: {
    name: "request_info",
    description: "Ask another specialist agent for specific information you are missing. Limited use: ask only when you cannot continue well without the answer.",
    parameters: { type: "object", properties: { agent_id: { type: "string", description: "The id of the agent to ask" }, question: { type: "string" } }, required: ["agent_id", "question"] },
  },
  web_search: {
    name: "web_search",
    description: "Search the public web. Returns titles, URLs and snippets.",
    parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
  },
  fetch_url: {
    name: "fetch_url",
    description: "Read the text of a public web page.",
    parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
  },
};

export async function toolsForAgent(toolNames: string[], ctx: ToolContext): Promise<ToolDef[]> {
  const tavily = toolNames.includes("web_search") ? await getTavilyKey() : null;
  return toolNames.filter((n) => DEFS[n] && (n !== "request_info" || ctx.requestInfo) && (n !== "web_search" || tavily)).map((n) => DEFS[n]);
}

export const ALL_TOOL_NAMES = Object.keys(DEFS);

/** Blocks agents from reaching private networks through fetch_url. */
export function isPrivateAddress(ip: string): boolean {
  if (ip === "::1" || ip === "::" || /^f[cd]/i.test(ip) || /^fe[89ab]/i.test(ip)) return true;
  const v4 = ip.startsWith("::ffff:") ? ip.slice(7) : ip;
  if (isIP(v4) !== 4) return false;
  const [a, b] = v4.split(".").map(Number);
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

export async function assertPublicUrl(raw: string): Promise<URL> {
  const url = new URL(raw);
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("Only http and https links can be read.");
  // Tests serve fake sites from this machine. This switch has no effect outside the test runner.
  if (process.env.NODE_ENV === "test" && process.env.PM_TEST_ALLOW_LOCAL_FETCH === "1") return url;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) throw new Error("Private addresses cannot be read.");
  const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  if (addresses.some((a) => isPrivateAddress(a.address))) throw new Error("Private addresses cannot be read.");
  return url;
}

export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(p|div|li|h[1-6]|tr|section)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

async function fetchPublicPage(raw: string, signal?: AbortSignal): Promise<string> {
  let current = raw;
  for (let hop = 0; hop < 4; hop++) {
    const url = await assertPublicUrl(current);
    const res = await fetch(url, { redirect: "manual", signal, headers: { "user-agent": "PlinkmindMarketingResearch/1.0" } });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      current = new URL(res.headers.get("location")!, url).toString();
      continue;
    }
    if (!res.ok) return `Could not read the page: HTTP ${res.status}`;
    const type = res.headers.get("content-type") ?? "";
    if (!/text|html|json|xml/.test(type)) return `This link is not a text page (${type}).`;
    const text = await res.text();
    const clean = type.includes("html") ? htmlToText(text) : text;
    return `Content of ${current}:\n${clean.slice(0, 12000)}`;
  }
  return "Too many redirects.";
}

export async function runTool(name: string, args: Record<string, unknown>, ctx: ToolContext, signal?: AbortSignal): Promise<string> {
  try {
    switch (name) {
      case "search_resources": {
        const rows = await searchResources({ query: String(args.query ?? ""), categories: ctx.categories, limit: 6 });
        rows.forEach((r) => ctx.usedResourceIds.add(r.id));
        if (!rows.length) return "No matching resources found.";
        return rows.map((r) => `id: ${r.id}\ntitle: ${r.title}\ncategory: ${r.category}\ntrust: ${r.trustLevel}\nexcerpt: ${r.snippet}`).join("\n---\n");
      }
      case "read_resource": {
        const resource = await readResourceForAgent(String(args.id ?? ""), ctx.categories);
        ctx.usedResourceIds.add(resource.id);
        return `title: ${resource.title}\ntrust: ${resource.trustLevel}\nversion: ${resource.version}\n\n${resource.text}`;
      }
      case "request_info":
        if (!ctx.requestInfo) return "Asking other agents is not available in this context.";
        return await ctx.requestInfo(String(args.agent_id ?? ""), String(args.question ?? ""));
      case "web_search": {
        const key = await getTavilyKey();
        if (!key) return "Web search is not set up.";
        const res = await fetch("https://api.tavily.com/search", {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
          body: JSON.stringify({ query: String(args.query ?? ""), max_results: 6 }),
          signal,
        });
        if (!res.ok) return `Web search failed: HTTP ${res.status}`;
        const json = (await res.json()) as { results?: { title: string; url: string; content: string }[] };
        return (json.results ?? []).map((r) => `${r.title}\n${r.url}\n${r.content}`).join("\n---\n") || "No results.";
      }
      case "fetch_url":
        return await fetchPublicPage(String(args.url ?? ""), signal);
      default:
        return `Unknown tool: ${name}`;
    }
  } catch (err) {
    if (signal?.aborted) throw err;
    return `The tool failed: ${err instanceof Error ? err.message : "unknown error"}`;
  }
}
