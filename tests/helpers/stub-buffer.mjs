// TEST ONLY. Imitates Buffer's GraphQL API and its upload server.
import { createServer } from "node:http";

export const BUFFER_KEY = "buffer-test-key";

export async function startStubBuffer(port = 0) {
  const state = {
    posts: new Map(), uploads: [], created: 0, deleted: [], next: 1,
    /** "lose": the post is made but the answer never arrives. "lose-before": it is not made either. "full", "refuse", "busy". */
    create: "ok", down: false,
    channels: [
      { id: "ig1", name: "acme", displayName: "Acme IG", service: "instagram", type: "business", isDisconnected: false, isLocked: false, isQueuePaused: false },
      { id: "li1", name: "acme", displayName: "Acme LI", service: "linkedin", type: "page", isDisconnected: false, isLocked: false, isQueuePaused: false },
      { id: "ig2", name: "me", displayName: "Personal IG", service: "instagram", type: "profile", isDisconnected: false, isLocked: false, isQueuePaused: false },
      { id: "li2", name: "old", displayName: "Old LI", service: "linkedin", type: "page", isDisconnected: true, isLocked: false, isQueuePaused: false },
    ],
  };
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks);
    if (req.url === "/__health") return res.end("ok");
    if (req.url === "/__posts") return res.end(JSON.stringify([...state.posts.values()]));
    const send = (status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
    const data = (d) => send(200, { data: d });
    if (req.headers.authorization !== `Bearer ${BUFFER_KEY}`) return send(401, { errors: [{ message: "Unauthorized" }] });
    if (state.down) return send(503, {});
    if (req.url === "/uploads") {
      const id = `asset${state.next++}`;
      state.uploads.push({ id, size: raw.length, jpeg: raw[0] === 0xff && raw[1] === 0xd8, meta: req.headers["upload-metadata"] });
      return send(201, { id, status: "ready" });
    }
    const { query, variables } = JSON.parse(raw.toString());
    if (query.includes("account {")) return data({ account: { organizations: [{ id: "org1" }] } });
    if (query.includes("channels(")) return data({ channels: state.channels });
    if (query.includes("createPost(")) {
      if (state.create === "busy") return send(429, {});
      if (state.create === "full") return data({ createPost: { __typename: "LimitReachedError", message: "Scheduled post limit reached." } });
      if (state.create === "refuse") return data({ createPost: { __typename: "InvalidInputError", message: "Picture ratio is not allowed." } });
      if (state.create === "lose-before") return req.socket.destroy();
      const id = `post${state.next++}`;
      state.created++;
      state.posts.set(id, { id, ...variables.input, status: "scheduled", sentAt: null, externalLink: null, notificationStatus: null, error: null });
      if (state.create === "lose") return req.socket.destroy();
      return data({ createPost: { __typename: "PostActionSuccess", post: { id } } });
    }
    if (query.includes("deletePost(")) {
      state.deleted.push(variables.id);
      state.posts.delete(variables.id);
      return data({ deletePost: { __typename: "DeletePostSuccess", id: variables.id } });
    }
    if (query.includes("posts(")) return data({ posts: { edges: [...state.posts.values()].filter((p) => variables.c.includes(p.channelId)).map((node) => ({ node })), pageInfo: { hasNextPage: false, endCursor: null } } });
    if (query.includes("post(")) {
      const post = state.posts.get(variables.id);
      return post ? data({ post }) : send(200, { data: null, errors: [{ message: "Post not found" }] });
    }
    send(400, { errors: [{ message: "unknown query" }] });
  });
  await new Promise((r) => server.listen(port, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}`;
  return { url, state, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}

// `node tests/helpers/stub-buffer.mjs 4011` runs it on its own for browser tests.
if (process.argv[1]?.endsWith("stub-buffer.mjs")) {
  startStubBuffer(Number(process.argv[2] || 4011)).then((s) => console.log(`Stub Buffer on ${s.url}`));
}
