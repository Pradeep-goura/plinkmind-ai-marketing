import { z } from "zod";
import { loadDesign, openInCanva, pullFromCanva, uploadPictures } from "@/canva/post";
import { say } from "@/cmo/engine";
import { ApiError, parseBody, route } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";

type Params = { postId: string };

/** The design as a PowerPoint file, to open in Canva or anywhere else without a connection. */
export const GET = route<Params>(async (_req, { postId }) => {
  const { data, ref } = await loadDesign(postId);
  return new Response(new Uint8Array(data), { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.presentationml.presentation", "Content-Disposition": `attachment; filename="${ref.replace(/[^\w-]/g, "")}-design.pptx"`, "Cache-Control": "no-store" } });
});

export const POST = route<Params>(async (req, { postId }) => {
  rateLimit("canva-post", 20, 60000);
  const { action } = await parseBody(req, z.object({ action: z.enum(["open", "bring-back"]) }));
  if (action === "open") return openInCanva(postId);
  const { pictures, ref, missionId } = await pullFromCanva(postId);
  await say(missionId, "CMO", `You changed the ${pictures > 1 ? "slides" : "picture"} of ${ref} in Canva. It waits for your approval.`, { kind: "human" });
  return { pictures };
});

/** Pictures the owner edited somewhere else. */
export const PUT = route<Params>(async (req, { postId }) => {
  rateLimit("canva-post", 20, 60000);
  const files = (await req.formData()).getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (!files.length) throw new ApiError(400, "Choose the edited picture first.", "VALIDATION");
  if (files.length > 10 || files.some((f) => f.size > 20 * 1024 * 1024)) throw new ApiError(400, "Choose at most 10 pictures of up to 20 MB each.", "VALIDATION");
  // Canva names pages 1.png, 2.png, so the number in the name gives the order.
  files.sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
  const { pictures, ref, missionId } = await uploadPictures(postId, await Promise.all(files.map(async (f) => Buffer.from(await f.arrayBuffer()))));
  await say(missionId, "CMO", `You replaced the ${pictures > 1 ? "slides" : "picture"} of ${ref}. It waits for your approval.`, { kind: "human" });
  return { pictures };
});
