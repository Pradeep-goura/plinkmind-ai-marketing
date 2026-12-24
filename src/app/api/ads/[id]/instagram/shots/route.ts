import { ApiError, route } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { addShots, MAX_SHOTS } from "@/instagram/accounts";

export const POST = route<{ id: string }>(async (req, { id }) => {
  rateLimit("upload", 60, 60000);
  if (Number(req.headers.get("content-length") ?? 0) > 60 * 1024 * 1024) throw new ApiError(400, "These screenshots are too large together. Add fewer at a time.", "FILE_TOO_LARGE");
  const form = await req.formData();
  const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length > MAX_SHOTS) throw new ApiError(400, `Add at most ${MAX_SHOTS} screenshots at a time.`, "VALIDATION");
  return addShots(id, String(form.get("handle") ?? ""), await Promise.all(files.map(async (f) => Buffer.from(await f.arrayBuffer()))));
});
