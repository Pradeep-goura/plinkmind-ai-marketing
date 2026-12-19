import { ApiError, route } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { voiceById, voiceInstalled, voiceSample } from "@/media/voice";

export const GET = route(async (req) => {
  rateLimit("voice-sample", 20, 60000);
  const voice = voiceById(new URL(req.url).searchParams.get("voice"));
  if (!voice) throw new ApiError(400, "Choose a voice from the list.", "UNKNOWN_VOICE");
  if (!(await voiceInstalled())) throw new ApiError(400, "Download the voice files first.", "NOT_INSTALLED");
  return new Response(new Uint8Array(await voiceSample(voice)), { headers: { "Content-Type": "audio/wav", "Cache-Control": "private, max-age=86400" } });
});
