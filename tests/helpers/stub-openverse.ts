// A stand-in for Openverse in every test file, so a post always finds a free photo without the internet.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import sharp from "sharp";
import { afterAll, beforeAll } from "vitest";

let server: ReturnType<typeof createServer> | null = null;

beforeAll(async () => {
  const photo = await sharp({ create: { width: 900, height: 1200, channels: 3, background: { r: 20, g: 60, b: 110 } } }).jpeg().toBuffer();
  server = createServer((req, res) => {
    const base = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
    if (req.url?.startsWith("/images/")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ results: [1, 2, 3].map((n) => ({ url: `${base}/photo${n}.jpg`, width: 900, height: 1200, license: "cc0", source: "test", foreign_landing_url: `${base}/p${n}` })) }));
    } else if (req.url?.startsWith("/photo")) {
      res.writeHead(200, { "content-type": "image/jpeg" });
      res.end(photo);
    } else res.writeHead(404).end();
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  // A test that wants to see what happens without any picture sets OPENVERSE_URL itself.
  if (process.env.OPENVERSE_URL === "http://127.0.0.1:9") process.env.OPENVERSE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())));
