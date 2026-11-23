"use client";

// Puter.js runs AI video models in the browser on the viewer's own Puter account ("user pays").
// The script is only loaded when someone selects the Puter button, and it asks them to sign in to Puter.
type Puter = { ai: { txt2vid: (prompt: string, options?: Record<string, unknown>) => Promise<HTMLVideoElement | { src?: string }> } };

let loading: Promise<Puter> | null = null;

function loadPuter(): Promise<Puter> {
  const w = window as unknown as { puter?: Puter };
  if (w.puter) return Promise.resolve(w.puter);
  loading ??= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://js.puter.com/v2/";
    s.async = true;
    s.onload = () => (w.puter ? resolve(w.puter) : reject(new Error("Puter did not load.")));
    s.onerror = () => {
      loading = null;
      reject(new Error("Could not load Puter. Check the internet connection, or whether an ad blocker blocks js.puter.com."));
    };
    document.head.appendChild(s);
  });
  return loading;
}

/** Makes a video with Puter and returns it as a file, ready to upload to the library. */
export async function puterVideo(prompt: string, model?: string): Promise<File> {
  const puter = await loadPuter();
  const out = await puter.ai.txt2vid(prompt, model ? { model } : undefined).catch((err: unknown) => {
    const message = err instanceof Error ? err.message : typeof err === "object" && err && "message" in err ? String((err as { message: unknown }).message) : String(err);
    throw new Error(`Puter could not make the video: ${message}`);
  });
  const src = (out as HTMLVideoElement).currentSrc || (out as { src?: string }).src;
  if (!src) throw new Error("Puter finished without a video.");
  let blob: Blob;
  try {
    blob = await (await fetch(src)).blob();
  } catch {
    throw new Error("The video was made, but the browser could not save it. Open it from your Puter account, download it, and use Upload clip.");
  }
  return new File([blob], "puter-clip.mp4", { type: blob.type || "video/mp4" });
}
