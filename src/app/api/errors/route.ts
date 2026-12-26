import { z } from "zod";
import { parseBody, route } from "@/lib/api";
import { captureError } from "@/lib/errors";
import { rateLimit } from "@/lib/rate-limit";
import { currentWorkspace } from "@/workspace/context";

/** A page that broke in the browser reports itself here, so it is seen with the server's own errors. */
export const POST = route(async (req) => {
  rateLimit("client-error", 20, 60000);
  const body = await parseBody(req, z.object({ message: z.string().max(1000), stack: z.string().max(4000).optional(), page: z.string().max(200).optional() }));
  const err = new Error(body.message);
  err.name = "BrowserError";
  err.stack = `${body.page?.split("?")[0] ?? ""}\n${body.stack ?? ""}`;
  captureError(err, "browser", currentWorkspace().id);
  return { ok: true };
});
