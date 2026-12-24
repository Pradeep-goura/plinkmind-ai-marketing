import { getProject } from "@/ads/generate";
import { notFound, route } from "@/lib/api";
import { getStorage } from "@/lib/storage";
import { removeShot } from "@/instagram/accounts";

export const GET = route<{ id: string; shotId: string }>(async (_req, { id, shotId }) => {
  const shot = (await getProject(id)).instagram?.shots.find((s) => s.id === shotId);
  if (!shot) throw notFound("Screenshot");
  return new Response(new Uint8Array(await getStorage().read(shot.key)), { headers: { "content-type": "image/jpeg", "x-content-type-options": "nosniff", "cache-control": "private, max-age=3600" } });
});

export const DELETE = route<{ id: string; shotId: string }>(async (_req, { id, shotId }) => removeShot(id, shotId));
