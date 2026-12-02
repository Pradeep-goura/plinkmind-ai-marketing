// Publishes finished posts to Instagram (through the Meta Graph API) and LinkedIn (Posts API), and reads Instagram results.
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { getLinkedInConfig, getMetaConfig } from "@/lib/settings";
import { getStorage } from "@/lib/storage";
import { publicMediaUrl } from "./media-link";

export class PublishError extends Error {}

const pollMs = () => Number(process.env.SOCIAL_POLL_MS) || 10000;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function graph<T>(method: "GET" | "POST", path: string, params: Record<string, string>) {
  const cfg = await getMetaConfig();
  if (!cfg.accessToken) throw new PublishError("Add a Meta access token in Settings, under Meta Ads, to post on Instagram.");
  const q = new URLSearchParams({ ...params, access_token: cfg.accessToken });
  const url = `${cfg.graphUrl}/${cfg.apiVersion}/${path}`;
  let res: Response;
  try {
    res = method === "GET" ? await fetch(`${url}?${q}`, { signal: AbortSignal.timeout(60000) }) : await fetch(url, { method, body: q, signal: AbortSignal.timeout(120000) });
  } catch {
    throw new PublishError("Could not reach Instagram.");
  }
  const json = (await res.json().catch(() => ({}))) as { error?: { message?: string; code?: number; error_user_msg?: string } } & T;
  if (!res.ok) {
    const e = json.error ?? {};
    if (e.code === 190) throw new PublishError("Meta rejected the access token. Create a new one and save it in Settings.");
    if (e.code === 10 || e.code === 200) throw new PublishError(`The Meta token lacks Instagram publishing permission (instagram_content_publish). ${e.message ?? ""}`.trim());
    throw new PublishError(`Instagram: ${e.error_user_msg || e.message || `error ${res.status}`}`);
  }
  return json;
}

export async function instagramReady() {
  const cfg = await getMetaConfig();
  if (!cfg.accessToken) return "Add a Meta access token in Settings, under Meta Ads.";
  if (!cfg.instagramUserId) return "Add the Instagram account ID in Settings, under Meta Ads.";
  return null;
}

/** Waits until Instagram has downloaded and processed a container. */
async function waitForContainer(id: string, isVideo: boolean) {
  const tries = isVideo ? 30 : 10;
  for (let i = 0; i < tries; i++) {
    const st = await graph<{ status_code?: string }>("GET", id, { fields: "status_code" });
    if (st.status_code === "FINISHED") return;
    if (st.status_code === "ERROR" || st.status_code === "EXPIRED") throw new PublishError(`Instagram could not process the ${isVideo ? "video" : "picture"} (${st.status_code}). Check that the public address in Settings is reachable.`);
    if (i === tries - 1) throw new PublishError("Instagram is still processing the file. It will be tried again.");
    await wait(pollMs());
  }
}

async function publishContainer(containerId: string) {
  const { instagramUserId } = await getMetaConfig();
  const published = await graph<{ id: string }>("POST", `${instagramUserId}/media_publish`, { creation_id: containerId });
  const info = await graph<{ permalink?: string }>("GET", published.id, { fields: "permalink" }).catch(() => ({ permalink: undefined }));
  return { mediaId: published.id, permalink: info.permalink };
}

async function mediaUrl(resourceId: string, isVideo: boolean) {
  const url = await publicMediaUrl(resourceId, isVideo ? "original" : "jpg");
  if (!url) throw new PublishError("Instagram needs a public address for this app. Enter it in Settings, under AI CMO (for example your Cloudflare tunnel link).");
  return url;
}

/** Instagram downloads the file itself from a public link, then the container is published once ready. A story has no caption. */
export async function publishInstagram(resourceId: string, mimeType: string, caption: string, opts: { story?: boolean } = {}) {
  const problem = await instagramReady();
  if (problem) throw new PublishError(problem);
  const { instagramUserId } = await getMetaConfig();
  const isVideo = mimeType.startsWith("video/");
  const url = await mediaUrl(resourceId, isVideo);
  const params: Record<string, string> = opts.story
    ? { media_type: "STORIES", ...(isVideo ? { video_url: url } : { image_url: url }) }
    : isVideo ? { media_type: "REELS", video_url: url, caption, share_to_feed: "true" } : { image_url: url, caption };
  const container = await graph<{ id: string }>("POST", `${instagramUserId}/media`, params);
  // Videos take Instagram a while to process. Pictures are usually ready at once.
  await waitForContainer(container.id, isVideo);
  return publishContainer(container.id);
}

/** A carousel: one container per slide, then the carousel container that holds them, then publishing. */
export async function publishInstagramCarousel(resourceIds: string[], caption: string) {
  const problem = await instagramReady();
  if (problem) throw new PublishError(problem);
  if (resourceIds.length < 2) throw new PublishError("A carousel needs at least two slides.");
  const { instagramUserId } = await getMetaConfig();
  const children: string[] = [];
  for (const id of resourceIds.slice(0, 10)) {
    const child = await graph<{ id: string }>("POST", `${instagramUserId}/media`, { image_url: await mediaUrl(id, false), is_carousel_item: "true" });
    children.push(child.id);
  }
  for (const c of children) await waitForContainer(c, false);
  const parent = await graph<{ id: string }>("POST", `${instagramUserId}/media`, { media_type: "CAROUSEL", children: children.join(","), caption });
  await waitForContainer(parent.id, false);
  return publishContainer(parent.id);
}

/** Reach and engagement for one Instagram post. Missing numbers stay empty rather than guessed. */
export async function instagramInsights(mediaId: string, isVideo: boolean) {
  const metrics = isVideo ? "reach,likes,comments,saved,shares,views" : "reach,likes,comments,saved,shares";
  const res = await graph<{ data?: { name: string; values?: { value: number }[]; total_value?: { value: number } }[] }>("GET", `${mediaId}/insights`, { metric: metrics });
  const out: Record<string, number> = {};
  for (const m of res.data ?? []) out[m.name] = m.total_value?.value ?? m.values?.[0]?.value ?? 0;
  return out;
}

async function linkedin<T>(method: string, path: string, body?: unknown): Promise<{ json: T; headers: Headers }> {
  const cfg = await getLinkedInConfig();
  if (cfg.problem) throw new PublishError(cfg.problem);
  let res: Response;
  try {
    res = await fetch(`${cfg.baseUrl}${path}`, {
      method,
      headers: { authorization: `Bearer ${cfg.token}`, "LinkedIn-Version": cfg.version, "X-Restli-Protocol-Version": "2.0.0", "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(60000),
    });
  } catch {
    throw new PublishError("Could not reach LinkedIn.");
  }
  const text = await res.text();
  if (!res.ok) {
    if (res.status === 401) throw new PublishError("LinkedIn rejected the access token. LinkedIn tokens last 60 days; create a new one and save it in Settings.");
    if (res.status === 403) throw new PublishError("LinkedIn refused permission. Posting as a company page needs LinkedIn's Community Management API approval; posting as yourself needs w_member_social.");
    if (res.status === 426 || /version/i.test(text)) throw new PublishError(`LinkedIn did not accept API version ${cfg.version}. Enter a newer one (YYYYMM) in Settings.`);
    throw new PublishError(`LinkedIn: ${text.slice(0, 200) || `error ${res.status}`}`);
  }
  return { json: (text ? JSON.parse(text) : {}) as T, headers: res.headers };
}

async function putBytes(url: string, data: Buffer, type: string) {
  const cfg = await getLinkedInConfig();
  const res = await fetch(url, { method: "PUT", headers: { authorization: `Bearer ${cfg.token}`, "content-type": type }, body: new Uint8Array(data), signal: AbortSignal.timeout(600000) });
  if (!res.ok) throw new PublishError(`LinkedIn did not accept the upload (${res.status}).`);
  return res.headers.get("etag") ?? "";
}

async function uploadLinkedInImage(resourceId: string) {
  const cfg = await getLinkedInConfig();
  const db = await getDb();
  const [file] = await db.select().from(schema.resources).where(eq(schema.resources.id, resourceId));
  if (!file?.storageKey || !file.mimeType) throw new PublishError("The post's file is missing from the library.");
  const init = await linkedin<{ value: { uploadUrl: string; image: string } }>("POST", "/rest/images?action=initializeUpload", { initializeUploadRequest: { owner: cfg.author } });
  await putBytes(init.json.value.uploadUrl, await getStorage().read(file.storageKey), file.mimeType);
  return { urn: init.json.value.image, title: file.title };
}

/** Several pictures in one LinkedIn post (LinkedIn's version of a carousel). */
export async function publishLinkedInImages(resourceIds: string[], text: string) {
  const cfg = await getLinkedInConfig();
  if (cfg.problem) throw new PublishError(cfg.problem);
  const images = [];
  for (const id of resourceIds.slice(0, 9)) images.push(await uploadLinkedInImage(id));
  const post = await linkedin<unknown>("POST", "/rest/posts", {
    author: cfg.author,
    commentary: text.slice(0, 3000),
    visibility: "PUBLIC",
    distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
    content: { multiImage: { images: images.map((i) => ({ id: i.urn, altText: i.title.slice(0, 120) })) } },
    lifecycleState: "PUBLISHED",
    isReshareDisabledByAuthor: false,
  });
  return { postUrn: post.headers.get("x-restli-id") ?? post.headers.get("x-linkedin-id") ?? "" };
}

/** Uploads the picture or video to LinkedIn, then creates the post with it. */
export async function publishLinkedIn(resourceId: string, text: string) {
  const cfg = await getLinkedInConfig();
  if (cfg.problem) throw new PublishError(cfg.problem);
  const db = await getDb();
  const [file] = await db.select().from(schema.resources).where(eq(schema.resources.id, resourceId));
  if (!file?.storageKey || !file.mimeType) throw new PublishError("The post's file is missing from the library.");
  const data = await getStorage().read(file.storageKey);
  let mediaUrn: string;
  if (file.mimeType.startsWith("video/")) {
    const init = await linkedin<{ value: { video: string; uploadToken: string; uploadInstructions: { uploadUrl: string; firstByte: number; lastByte: number }[] } }>("POST", "/rest/videos?action=initializeUpload", {
      initializeUploadRequest: { owner: cfg.author, fileSizeBytes: data.length, uploadCaptions: false, uploadThumbnail: false },
    });
    const etags: string[] = [];
    for (const part of init.json.value.uploadInstructions) etags.push(await putBytes(part.uploadUrl, data.subarray(part.firstByte, part.lastByte + 1), "application/octet-stream"));
    await linkedin("POST", "/rest/videos?action=finalizeUpload", { finalizeUploadRequest: { video: init.json.value.video, uploadToken: init.json.value.uploadToken ?? "", uploadedPartIds: etags } });
    mediaUrn = init.json.value.video;
  } else {
    const init = await linkedin<{ value: { uploadUrl: string; image: string } }>("POST", "/rest/images?action=initializeUpload", { initializeUploadRequest: { owner: cfg.author } });
    await putBytes(init.json.value.uploadUrl, data, file.mimeType);
    mediaUrn = init.json.value.image;
  }
  const post = await linkedin<unknown>("POST", "/rest/posts", {
    author: cfg.author,
    commentary: text.slice(0, 3000),
    visibility: "PUBLIC",
    distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
    content: { media: { id: mediaUrn, title: file.title.slice(0, 200) } },
    lifecycleState: "PUBLISHED",
    isReshareDisabledByAuthor: false,
  });
  const urn = post.headers.get("x-restli-id") ?? post.headers.get("x-linkedin-id") ?? "";
  return { postUrn: urn };
}
