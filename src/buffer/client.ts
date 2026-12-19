// Buffer's official GraphQL API: channels, media uploads, scheduling and the state of a post.
// Docs: https://developers.buffer.com. Buffer publishes from its own servers, so this computer can be off.
import { getSecret, ownerEnv } from "@/lib/settings";

/**
 * "temporary": nothing was created, and it can be tried again later.
 * "unknown": the answer to a scheduling request was lost, so the post may exist in Buffer.
 */
export class BufferError extends Error {
  constructor(message: string, readonly kind: "refused" | "temporary" | "unknown" | "full" = "refused") {
    super(message);
  }
}

export const bufferKey = async () => ownerEnv("BUFFER_API_KEY")?.trim() || (await getSecret("buffer.apiKey"));
const apiUrl = () => (process.env.BUFFER_API_URL?.trim() || "https://api.buffer.com").replace(/\/+$/, "");
const uploadUrl = () => (process.env.BUFFER_UPLOAD_URL?.trim() || "https://uploads.buffer.com").replace(/\/+$/, "");

const NO_KEY = "Add your Buffer API key in Settings, under AI CMO and WhatsApp.";
const BAD_KEY = "Buffer rejected the API key. Create a new one at publish.buffer.com/settings/api and save it in Settings.";
const BUSY = "Buffer's request limit is reached. It is tried again later.";

async function gql<T>(query: string, variables: Record<string, unknown>, opts: { key?: string; creates?: boolean } = {}): Promise<T> {
  const key = opts.key ?? (await bufferKey());
  if (!key) throw new BufferError(NO_KEY);
  const lost = opts.creates ? "unknown" : "temporary";
  let res: Response;
  try {
    res = await fetch(apiUrl(), { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` }, body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(60000) });
  } catch {
    throw new BufferError("Could not reach Buffer.", lost);
  }
  if (res.status === 401) throw new BufferError(BAD_KEY);
  if (res.status === 429) throw new BufferError(BUSY, "temporary");
  if (res.status >= 500) throw new BufferError(`Buffer has a problem (${res.status}).`, lost);
  const json = (await res.json().catch(() => null)) as { data?: T; errors?: { message?: string; extensions?: { code?: string } }[] } | null;
  if (json?.errors?.length) {
    const e = json.errors[0];
    if (e.extensions?.code === "RATE_LIMIT_EXCEEDED") throw new BufferError(BUSY, "temporary");
    if (e.extensions?.code === "UNAUTHORIZED") throw new BufferError(BAD_KEY);
    throw new BufferError(`Buffer: ${e.message ?? "unknown error"}`);
  }
  if (!json?.data) throw new BufferError("Buffer sent an answer the app cannot read.", lost);
  return json.data;
}

export type BufferChannel = { id: string; name: string; service: string; type: string; organizationId: string; disconnected: boolean; locked: boolean; paused: boolean };

/** Every channel the key can see. Passing a key checks that key before it is saved. */
export async function listChannels(key?: string): Promise<BufferChannel[]> {
  const { account } = await gql<{ account: { organizations: { id: string }[] } }>("query { account { organizations { id } } }", {}, { key });
  const channels: BufferChannel[] = [];
  for (const org of account.organizations) {
    const r = await gql<{ channels: { id: string; name: string; displayName: string | null; service: string; type: string; isDisconnected: boolean; isLocked: boolean; isQueuePaused: boolean }[] }>(
      "query($o: OrganizationId!) { channels(input: { organizationId: $o }) { id name displayName service type isDisconnected isLocked isQueuePaused } }", { o: org.id }, { key });
    channels.push(...r.channels.map((c) => ({ id: c.id, name: c.displayName || c.name, service: c.service, type: c.type, organizationId: org.id, disconnected: c.isDisconnected, locked: c.isLocked, paused: c.isQueuePaused })));
  }
  return channels;
}

const MAX_ONE_REQUEST = 100 * 1024 * 1024;
const b64 = (s: string) => Buffer.from(s).toString("base64");

/** Sends a file to Buffer and returns its id. No public address is needed. */
export async function uploadMedia(data: Buffer, fileName: string, organizationId: string): Promise<string> {
  const key = await bufferKey();
  if (!key) throw new BufferError(NO_KEY);
  if (data.length > MAX_ONE_REQUEST) throw new BufferError(`The file is ${Math.round(data.length / 1048576)} MB. The app can send Buffer up to 100 MB.`);
  let res: Response;
  try {
    res = await fetch(`${uploadUrl()}/uploads`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Tus-Resumable": "1.0.0", "Content-Type": "application/offset+octet-stream", "Upload-Length": String(data.length), "Upload-Metadata": `filename ${b64(fileName)},organizationId ${b64(organizationId)}` },
      body: new Uint8Array(data),
      signal: AbortSignal.timeout(10 * 60000),
    });
  } catch {
    throw new BufferError("The file could not be sent to Buffer.", "temporary");
  }
  if (res.status === 401) throw new BufferError(BAD_KEY);
  if (res.status === 403) throw new BufferError("The Buffer key may not upload files. Create a key with access to posts, account and assets.");
  if (res.status === 429 || res.status >= 500) throw new BufferError(res.status === 429 ? BUSY : `Buffer could not take the file (${res.status}).`, "temporary");
  const json = (await res.json().catch(() => null)) as { id?: string; message?: string } | null;
  if (!res.ok || !json?.id) throw new BufferError(`Buffer did not accept the file (${res.status}).${json?.message ? ` ${json.message}` : ""}`);
  return json.id;
}

export type NewPost = { channel: { id: string; service: string; type: string }; text: string; dueAt: Date; assets: { id: string; kind: "image" | "video"; alt?: string }[]; format: string; aiGenerated: boolean };

export async function createPost(p: NewPost): Promise<string> {
  const instagram = p.channel.service === "instagram";
  const input = {
    channelId: p.channel.id,
    text: p.text,
    mode: "customScheduled",
    dueAt: p.dueAt.toISOString(),
    // Instagram does not let other apps post on a personal profile, so Buffer sends a reminder instead.
    schedulingType: remindsOnly(p.channel) ? "notification" : "automatic",
    aiAssisted: true,
    assets: p.assets.map((a) => (a.kind === "video" ? { video: { id: a.id } } : { image: { id: a.id, ...(a.alt ? { metadata: { altText: a.alt.slice(0, 400) } } : {}) } })),
    ...(instagram ? { metadata: { instagram: { type: p.format === "reel" ? "reel" : p.format === "story" ? "story" : "post", shouldShareToFeed: p.format !== "story", isAiGenerated: p.aiGenerated } } } : {}),
  };
  const r = await gql<{ createPost: { __typename: string; post?: { id: string }; message?: string } }>(
    "mutation($input: CreatePostInput!) { createPost(input: $input) { __typename ... on PostActionSuccess { post { id } } ... on MutationError { message } } }", { input }, { creates: true });
  if (r.createPost.post?.id) return r.createPost.post.id;
  const message = r.createPost.message ?? "Buffer did not schedule the post.";
  throw new BufferError(message, r.createPost.__typename === "LimitReachedError" ? "full" : r.createPost.__typename === "UnexpectedError" ? "unknown" : "refused");
}

export const remindsOnly = (c: { service: string; type: string }) => c.service === "instagram" && c.type === "profile";

export type BufferPostState = { id: string; status: string; sentAt: string | null; externalLink: string | null; dueAt: string | null; notificationStatus: string | null; error: { message: string } | null };

/** Null when the post no longer exists in Buffer. */
export async function readPost(id: string): Promise<BufferPostState | null> {
  try {
    return (await gql<{ post: BufferPostState | null }>("query($id: PostId!) { post(input: { id: $id }) { id status dueAt sentAt externalLink notificationStatus error { message } } }", { id })).post;
  } catch (err) {
    if (err instanceof BufferError && /not found/i.test(err.message)) return null;
    throw err;
  }
}

/** Looks for a post whose "created" answer was lost, by its channel, time and text. */
export async function findPost(channel: { id: string; organizationId: string }, dueAt: Date, text: string): Promise<string | null> {
  const squash = (s: string) => s.replace(/\s+/g, " ").trim();
  let after: string | null = null;
  for (let page = 0; page < 5; page++) {
    const r: { posts: { edges: { node: { id: string; text: string | null; dueAt: string | null } }[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } } = await gql(
      "query($o: OrganizationId!, $c: [ChannelId!], $after: String) { posts(first: 50, after: $after, input: { organizationId: $o, filter: { channelIds: $c, status: [scheduled, sending, sent, error] } }) { edges { node { id text dueAt } } pageInfo { hasNextPage endCursor } } }",
      { o: channel.organizationId, c: [channel.id], after });
    const hit = r.posts.edges.find((e) => e.node.dueAt && Math.abs(new Date(e.node.dueAt).getTime() - dueAt.getTime()) < 60000 && squash(e.node.text ?? "") === squash(text));
    if (hit) return hit.node.id;
    if (!r.posts.pageInfo.hasNextPage) return null;
    after = r.posts.pageInfo.endCursor;
  }
  return null;
}

/** Takes a post out of Buffer's schedule. A post that is already gone there counts as done. */
export async function deletePost(id: string): Promise<void> {
  const r = await gql<{ deletePost: { __typename: string; id?: string; message?: string } }>("mutation($id: PostId!) { deletePost(input: { id: $id }) { __typename ... on DeletePostSuccess { id } ... on MutationError { message } } }", { id });
  if (r.deletePost.id || /not found/i.test(r.deletePost.message ?? "")) return;
  throw new BufferError(r.deletePost.message ?? "Buffer did not remove the post.");
}
