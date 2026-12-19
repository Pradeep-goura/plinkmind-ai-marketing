"use client";

import { useRef, useState } from "react";
import { Download, ExternalLink, Pencil, Upload } from "lucide-react";
import { api } from "@/lib/client";
import { Button, ErrorBanner } from "@/components/ui";

/** Changing a post's pictures: in Canva when it is connected, or with a file in any program. */
export function PostDesign({ post, canva, done }: { post: any; canva: boolean; done: (text: string) => Promise<void> }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [link, setLink] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const url = `/api/cmo/posts/${post.id}/canva`;
  const many = post.format === "carousel";

  async function run(key: string, work: () => Promise<void>) {
    setBusy(key);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  }
  const open = () => {
    // The tab opens on the click itself, because browsers block one that opens after a wait.
    const tab = window.open("", "_blank");
    if (tab) {
      tab.opener = null;
      tab.document.title = "Opening Canva";
      tab.document.body.textContent = "Making the design in Canva. This can take a minute.";
    }
    return run("open", async () => {
      try {
        const { url: address } = await api(url, { body: { action: "open" } });
        if (tab && !tab.closed) tab.location.href = address;
        else setLink(address);
        await done("");
      } catch (err) {
        tab?.close();
        throw err;
      }
    });
  };

  return (
    <div>
      <dt className="text-ink-3 text-[13px]">{many ? "Change the slides" : "Change the picture"}</dt>
      <dd className="mt-1 space-y-2">
        {error != null && <ErrorBanner error={error} />}
        <div className="flex flex-wrap gap-2">
          {canva ? (
            <>
              <Button small variant="secondary" busy={busy === "open"} disabled={busy !== null} onClick={open}><Pencil size={13} aria-hidden /> Edit in Canva</Button>
              {post.canva?.id && <Button small variant="secondary" busy={busy === "back"} disabled={busy !== null} onClick={() => run("back", async () => { await api(url, { body: { action: "bring-back" } }); await done("Brought back from Canva. Check it, then approve."); })}><Download size={13} aria-hidden /> Bring back from Canva</Button>}
            </>
          ) : (
            <a href={url} download className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[13px] font-semibold text-ink-2 hover:bg-plane-2"><Download size={13} aria-hidden /> Download to edit</a>
          )}
          <Button small variant="ghost" busy={busy === "upload"} disabled={busy !== null} onClick={() => file.current?.click()}><Upload size={13} aria-hidden /> Upload edited</Button>
          <input ref={file} type="file" hidden multiple={many} accept="image/png,image/jpeg" aria-label={`Edited pictures for ${post.ref}`} onChange={(e) => {
            const form = new FormData();
            for (const f of e.target.files ?? []) form.append("files", f);
            e.target.value = "";
            if (form.has("files")) run("upload", async () => { await api(url, { method: "PUT", form }); await done("Picture replaced. Check it, then approve."); });
          }} />
        </div>
        {link && <a href={link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-[13px] underline"><ExternalLink size={13} aria-hidden /> Open the design</a>}
        <p className="text-[12px] text-ink-3">{canva ? "Keep the same size in Canva, then bring it back." : `A PowerPoint file. Upload it to Canva to edit it there, then save ${many ? "all slides as PNG and upload them together" : "it as PNG and upload it"}.`}</p>
      </dd>
    </div>
  );
}
