// A small client for Meta's Graph and Marketing APIs: ad account checks, the Ad Library,
// media uploads, campaign building, status changes and results.
import { getMetaConfig, type MetaConfig } from "@/lib/settings";

export class MetaError extends Error {
  constructor(message: string, public code: "AUTH" | "PERMISSION" | "RATE_LIMIT" | "INVALID" | "NETWORK" | "NOT_CONFIGURED" | "OTHER") {
    super(message);
  }
}

type Params = Record<string, string | number | boolean | object | undefined>;

function encode(params: Params) {
  const out = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined) continue;
    out.set(k, typeof v === "object" ? JSON.stringify(v) : String(v));
  }
  return out;
}

/** Turns Meta's error format into a message a person can act on. */
function explain(status: number, body: string): MetaError {
  let err: { message?: string; code?: number; error_subcode?: number; error_user_msg?: string; error_user_title?: string } = {};
  try {
    err = (JSON.parse(body) as { error?: typeof err }).error ?? {};
  } catch {
    /* not JSON */
  }
  const detail = err.error_user_msg || err.message || body.slice(0, 200);
  if (err.code === 190 || status === 401) return new MetaError("Meta rejected the access token. It may have expired. Create a new one and save it in Settings.", "AUTH");
  if ([10, 200, 294, 278].includes(err.code ?? -1) || (err.code ?? 0) >= 200 && (err.code ?? 0) < 300) return new MetaError(`The access token lacks a permission Meta needs for this step. ${detail}`, "PERMISSION");
  if ([4, 17, 32, 613, 80004].includes(err.code ?? -1) || status === 429) return new MetaError(`Meta's rate limit was reached. Wait a few minutes, then try again. ${detail}`, "RATE_LIMIT");
  if (err.code === 2635) return new MetaError("This Graph API version is no longer supported. Enter a newer version in Settings, under Meta Ads.", "INVALID");
  if (err.code === 100 || status === 400) return new MetaError(`Meta did not accept the request. ${err.error_user_title ? `${err.error_user_title}: ` : ""}${detail}`, "INVALID");
  return new MetaError(`Meta returned an error (${status}). ${detail}`, "OTHER");
}

export async function graph<T = any>(cfg: MetaConfig, method: "GET" | "POST", path: string, params: Params | FormData = {}): Promise<T> {
  if (!cfg.accessToken) throw new MetaError(cfg.problem ?? "Meta is not set up.", "NOT_CONFIGURED");
  const base = `${cfg.graphUrl}/${cfg.apiVersion}/${path.replace(/^\//, "")}`;
  let url = base;
  let init: RequestInit;
  if (method === "GET") {
    const q = encode(params as Params);
    q.set("access_token", cfg.accessToken);
    url = `${base}?${q}`;
    init = { method };
  } else if (params instanceof FormData) {
    params.set("access_token", cfg.accessToken);
    init = { method, body: params };
  } else {
    const body = encode(params);
    body.set("access_token", cfg.accessToken);
    init = { method, body, headers: { "content-type": "application/x-www-form-urlencoded" } };
  }
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(params instanceof FormData ? 600000 : 60000) });
  } catch {
    throw new MetaError("Could not reach Meta. Check the server's internet connection.", "NETWORK");
  }
  const text = await res.text();
  if (!res.ok) throw explain(res.status, text);
  return JSON.parse(text) as T;
}

export async function metaConfigOrThrow() {
  const cfg = await getMetaConfig();
  if (cfg.problem) throw new MetaError(cfg.problem, "NOT_CONFIGURED");
  return cfg;
}

export type AdAccount = { id: string; name: string; currency: string; account_status: number; timezone_name?: string };

/** Currencies whose budgets Meta counts in whole units. All others use cents, paise and so on. */
const WHOLE_UNIT_CURRENCIES = new Set(["JPY", "KRW", "CLP", "COP", "CRC", "HUF", "ISK", "IDR", "PYG", "TWD", "VND"]);
export const budgetOffset = (currency: string) => (WHOLE_UNIT_CURRENCIES.has(currency.toUpperCase()) ? 1 : 100);

export async function getAdAccount(cfg: MetaConfig) {
  const account = await graph<AdAccount>(cfg, "GET", cfg.adAccountId, { fields: "id,name,currency,account_status,timezone_name" });
  if (account.account_status !== 1) throw new MetaError(`The ad account "${account.name}" is not active (status ${account.account_status}). Fix it in Meta Ads Manager first.`, "INVALID");
  return account;
}

/** Read-only check used by the Test connection button. Spends nothing. */
export async function testMeta() {
  const cfg = await metaConfigOrThrow();
  const account = await getAdAccount(cfg);
  const page = await graph<{ id: string; name: string }>(cfg, "GET", cfg.pageId, { fields: "id,name" });
  return { ok: true, account: account.name, currency: account.currency, page: page.name };
}

export type LibraryAd = { page_name?: string; ad_creative_bodies?: string[]; ad_creative_link_titles?: string[]; ad_delivery_start_time?: string; publisher_platforms?: string[]; ad_snapshot_url?: string };

/** Searches Meta's public Ad Library. Ordinary ads only appear when they ran in the EU, so EU countries are searched. */
export async function searchAdLibrary(cfg: MetaConfig, term: string, limit = 12): Promise<LibraryAd[]> {
  const res = await graph<{ data?: LibraryAd[] }>(cfg, "GET", "ads_archive", {
    search_terms: term.slice(0, 100),
    ad_type: "ALL",
    ad_active_status: "ACTIVE",
    ad_reached_countries: cfg.adLibraryCountries,
    fields: "page_name,ad_creative_bodies,ad_creative_link_titles,ad_delivery_start_time,publisher_platforms,ad_snapshot_url",
    limit,
  });
  return res.data ?? [];
}

export async function uploadImage(cfg: MetaConfig, png: Buffer, name: string) {
  const res = await graph<{ images?: Record<string, { hash: string }> }>(cfg, "POST", `${cfg.adAccountId}/adimages`, { bytes: png.toString("base64"), name });
  const hash = Object.values(res.images ?? {})[0]?.hash;
  if (!hash) throw new MetaError("Meta did not return an image hash for the upload.", "OTHER");
  return hash;
}

export async function uploadVideo(cfg: MetaConfig, mp4: Buffer, name: string) {
  const form = new FormData();
  form.set("name", name);
  form.set("source", new Blob([new Uint8Array(mp4)], { type: "video/mp4" }), `${name}.mp4`);
  const res = await graph<{ id?: string }>(cfg, "POST", `${cfg.adAccountId}/advideos`, form);
  if (!res.id) throw new MetaError("Meta did not return a video id for the upload.", "OTHER");
  return res.id;
}

/** Meta processes an uploaded video before an ad can use it. */
export async function waitForVideo(cfg: MetaConfig, videoId: string, timeoutMs = 10 * 60000) {
  const pollMs = Number(process.env.META_POLL_MS) || 10000;
  const until = Date.now() + timeoutMs;
  for (;;) {
    const v = await graph<{ status?: { video_status?: string } }>(cfg, "GET", videoId, { fields: "status" });
    const state = v.status?.video_status;
    if (state === "ready") return;
    if (state === "error") throw new MetaError("Meta could not process the video. Try a shorter MP4, or launch it from Ads Manager.", "INVALID");
    if (Date.now() > until) throw new MetaError("Meta is still processing the video. Try launching it again in a few minutes.", "OTHER");
    await new Promise((r) => setTimeout(r, pollMs));
  }
}

export const CTA_TYPES = ["LEARN_MORE", "SHOP_NOW", "SIGN_UP", "CONTACT_US", "DOWNLOAD", "GET_QUOTE", "SUBSCRIBE", "BOOK_NOW", "GET_OFFER", "ORDER_NOW", "WATCH_MORE", "APPLY_NOW"] as const;

export async function createCampaign(cfg: MetaConfig, name: string) {
  // Paused at creation, so nothing can spend until a person selects Go live.
  const res = await graph<{ id: string }>(cfg, "POST", `${cfg.adAccountId}/campaigns`, {
    name,
    objective: "OUTCOME_TRAFFIC",
    status: "PAUSED",
    special_ad_categories: [],
    is_adset_budget_sharing_enabled: false,
  });
  return res.id;
}

export async function createAdSet(cfg: MetaConfig, opts: { campaignId: string; name: string; dailyBudgetMinor: number; countries: string[] }) {
  const res = await graph<{ id: string }>(cfg, "POST", `${cfg.adAccountId}/adsets`, {
    name: opts.name,
    campaign_id: opts.campaignId,
    daily_budget: opts.dailyBudgetMinor,
    billing_event: "IMPRESSIONS",
    optimization_goal: "LINK_CLICKS",
    bid_strategy: "LOWEST_COST_WITHOUT_CAP",
    destination_type: "WEBSITE",
    targeting: { geo_locations: { countries: opts.countries }, age_min: 18, age_max: 65, targeting_automation: { advantage_audience: 1 } },
    // Active inside a paused campaign. The campaign is the single switch for spending.
    status: "ACTIVE",
  });
  return res.id;
}

export async function createCreative(
  cfg: MetaConfig,
  opts: { name: string; link: string; message: string; headline: string; cta: string; imageHash?: string; videoId?: string; thumbHash?: string },
) {
  const callToAction = { type: opts.cta, value: { link: opts.link } };
  const story: Record<string, unknown> = { page_id: cfg.pageId };
  if (cfg.instagramUserId) story.instagram_user_id = cfg.instagramUserId;
  if (opts.videoId) story.video_data = { video_id: opts.videoId, image_hash: opts.thumbHash, message: opts.message, title: opts.headline, call_to_action: callToAction };
  else story.link_data = { image_hash: opts.imageHash, link: opts.link, message: opts.message, name: opts.headline, call_to_action: callToAction };
  const res = await graph<{ id: string }>(cfg, "POST", `${cfg.adAccountId}/adcreatives`, { name: opts.name, object_story_spec: story });
  return res.id;
}

export async function createAd(cfg: MetaConfig, opts: { name: string; adsetId: string; creativeId: string }) {
  const res = await graph<{ id: string }>(cfg, "POST", `${cfg.adAccountId}/ads`, { name: opts.name, adset_id: opts.adsetId, creative: { creative_id: opts.creativeId }, status: "ACTIVE" });
  return res.id;
}

export async function setStatus(cfg: MetaConfig, objectId: string, status: "ACTIVE" | "PAUSED") {
  await graph(cfg, "POST", objectId, { status });
}

export type InsightRow = {
  ad_id: string;
  impressions?: string;
  spend?: string;
  clicks?: string;
  inline_link_clicks?: string;
  actions?: { action_type: string; value: string }[];
  action_values?: { action_type: string; value: string }[];
  purchase_roas?: { action_type: string; value: string }[];
  video_thruplay_watched_actions?: { action_type: string; value: string }[];
};

/** Lifetime results for the given ads, one row per ad. */
export async function adInsights(cfg: MetaConfig, adIds: string[]): Promise<InsightRow[]> {
  if (!adIds.length) return [];
  const rows: InsightRow[] = [];
  let next: Record<string, unknown> | null = {
    level: "ad",
    date_preset: "maximum",
    fields: "ad_id,impressions,spend,clicks,inline_link_clicks,actions,action_values,purchase_roas,video_thruplay_watched_actions",
    filtering: [{ field: "ad.id", operator: "IN", value: adIds }],
    limit: 200,
  };
  for (let page = 0; next && page < 10; page++) {
    const res: { data?: InsightRow[]; paging?: { cursors?: { after?: string }; next?: string } } = await graph(cfg, "GET", `${cfg.adAccountId}/insights`, next as Params);
    rows.push(...(res.data ?? []));
    next = res.paging?.next && res.paging.cursors?.after ? { ...next, after: res.paging.cursors.after } : null;
  }
  return rows;
}
