"use client";

import { useState } from "react";
import { api, useApi } from "@/lib/client";
import { Button, ErrorBanner, Field, Input, Notice, Panel } from "@/components/ui";

/** Connects the owner's own Canva app, so a post's picture can be edited in Canva. */
export function CanvaSettings({ toast }: { toast: (text: string) => void }) {
  const { data, reload } = useApi<any>("/api/canva");
  const [clientId, setClientId] = useState<string | null>(null);
  const [clientSecret, setClientSecret] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  if (!data) return null;
  async function send(key: string, body: object, done?: string) {
    setBusy(key);
    setError(null);
    try {
      const result = await api("/api/canva", { body });
      if (result.url) return window.location.assign(result.url);
      await reload();
      setClientSecret("");
      if (done) toast(done);
    } catch (err) {
      setError(err);
    }
    setBusy(null);
  }
  const id = clientId ?? data.clientId;
  return (
    <Panel title="Canva">
      <div className="space-y-3">
        <Notice>Optional. Edit a post&apos;s picture or slides in Canva and bring them back with one click. Without this, you can still download the design, open it in Canva yourself and upload the result.</Notice>
        {error != null && <ErrorBanner error={error} />}
        {data.problem && !data.connected && <ErrorBanner error={data.problem} />}
        {data.connected ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm"><strong>Connected</strong>{data.account ? ` as ${data.account}` : ""}</p>
            <Button type="button" small variant="ghost" busy={busy === "disconnect"} onClick={() => confirm("Disconnect Canva? Your designs stay in Canva.") && send("disconnect", { disconnect: true }, "Canva disconnected")}>Disconnect</Button>
          </div>
        ) : (
          <details open={!data.hasSecret} className="text-sm">
            <summary className="cursor-pointer font-semibold">How to get the client ID and secret</summary>
            <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-ink-2">
              <li>Open <a className="underline" href="https://www.canva.com/developers" target="_blank" rel="noreferrer">canva.com/developers</a> and create an app that anyone on Canva can use.</li>
              <li>In the app, open Outside Canva and choose Start integrating.</li>
              <li>Under Configuration, copy the client ID and create a client secret.</li>
              <li>There, switch on these permissions: design:content read and write, design:meta read, profile read.</li>
              <li>Under Redirect URLs, add this address exactly: <code className="break-all rounded bg-plane-2 px-1.5 py-0.5 text-ink">{data.redirectUrl}</code></li>
            </ol>
          </details>
        )}
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); send("save", { clientId: id, clientSecret: clientSecret || undefined }, "Canva app saved. Now connect."); }}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Canva client ID"><Input autoComplete="off" value={id} onChange={(e) => setClientId(e.target.value)} /></Field>
            <Field label="Canva client secret" hint={data.hasSecret ? "A secret is saved. Paste a new one to replace it." : undefined}><Input type="password" autoComplete="off" value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} /></Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant={data.hasSecret ? "secondary" : "primary"} busy={busy === "save"} disabled={id.trim().length < 5 || (!data.hasSecret && !clientSecret.trim())}>Save Canva app</Button>
            {data.hasSecret && data.clientId && !data.connected && <Button type="button" busy={busy === "connect"} onClick={() => send("connect", { connect: true })}>Connect Canva</Button>}
          </div>
        </form>
      </div>
    </Panel>
  );
}
