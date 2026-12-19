import { z } from "zod";
import { ApiError, parseBody, route } from "@/lib/api";
import { logActivity } from "@/lib/activity";
import { inBackground } from "@/workspace/context";
import { chosenVoice, installState, installVoice, setDefaultVoice, VOICE_DOWNLOAD_MB, voiceById, voiceInstalled, VOICES } from "@/media/voice";

export const GET = route(async () => {
  const state = installState();
  return {
    installed: await voiceInstalled(),
    installing: state.running,
    error: state.error,
    downloadMb: VOICE_DOWNLOAD_MB,
    voice: await chosenVoice(),
    voices: VOICES.map(({ id, label, lang }) => ({ id, label, lang })),
  };
});

const inputSchema = z.union([z.object({ action: z.literal("install") }), z.object({ voice: z.string().max(40) })]);

export const POST = route(async (req) => {
  const input = await parseBody(req, inputSchema);
  if ("action" in input) {
    // The download outlives this request, so it holds the workspace until it ends.
    void inBackground(() => installVoice());
    return { ok: true };
  }
  const voice = voiceById(input.voice);
  if (input.voice && !voice) throw new ApiError(400, "Choose a voice from the list.", "UNKNOWN_VOICE");
  if (voice && !(await voiceInstalled())) throw new ApiError(400, "Download the voice files first.", "NOT_INSTALLED");
  await setDefaultVoice(input.voice);
  await logActivity({ action: voice ? `Voice for new videos: ${voice.label}` : "Voice-over turned off", actor: "user" });
  return { ok: true };
});
