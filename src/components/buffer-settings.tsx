"use client";

import { useState } from "react";
import { api, useApi } from "@/lib/client";
import { Button, ErrorBanner, Field, Input, Notice, Panel, Select } from "@/components/ui";

const NETWORK: Record<string, string> = { instagram: "Instagram", linkedin: "LinkedIn" };

/** Connects Buffer and chooses which channel each company posts on. */
export function BufferSettings({ toast }: { toast: (text: string) => void }) {
  const { data, reload } = useApi<any>("/api/buffer");
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  if (!data) return null;
  async function send(key: string, body: object, done: string) {
    setBusy(key);
    setError(null);
    try {
      await api("/api/buffer", { body });
      await reload();
      setApiKey("");
      toast(done);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  }
  return (
    <Panel title="Buffer">
      <div className="space-y-3">
        <Notice>Buffer posts for you at the planned time, also when this computer is off. Only posts you approve go there, and each company has its own channels. Without Buffer, your publishing setting above is used.</Notice>
        {error != null && <ErrorBanner error={error} />}
        {data.problem && <ErrorBanner error={data.problem} />}
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); send("key", { apiKey }, "Buffer connected"); }}>
          <Field label="Buffer API key" hint={data.hasKey ? (data.keySavedHere ? "A key is saved. Paste a new one to replace it." : "A key is set in the server environment.") : <>Connect your channels in Buffer, then create a key at <a className="underline" href="https://publish.buffer.com/settings/api" target="_blank" rel="noreferrer">publish.buffer.com/settings/api</a>. If it asks, allow posts, account and assets.</>}>
            <Input type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" busy={busy === "key"} disabled={apiKey.trim().length < 10}>Check and save</Button>
            {data.keySavedHere && <Button type="button" variant="ghost" busy={busy === "clear"} onClick={() => confirm("Remove the Buffer key?") && send("clear", { clearKey: true }, "Buffer key removed")}>Remove saved key</Button>}
          </div>
        </form>
        {data.hasKey && !data.problem && (
          <div className="space-y-3 border-t border-line pt-3">
            <p className="text-sm font-semibold">Which channel does each company post on?</p>
            {!data.companies.length && <p className="text-sm text-ink-3">Add a company under AI CMO and Ads first.</p>}
            {data.companies.map((c: any) => (
              <fieldset key={c.id} className="rounded-xl border border-line p-3">
                <legend className="px-1 text-[13px] font-semibold">{c.name} ({c.site})</legend>
                <div className="grid sm:grid-cols-2 gap-3">
                  {data.networks.map((n: string) => {
                    const list = data.channels.filter((x: any) => x.service === n);
                    return (
                      <Field key={n} label={NETWORK[n] ?? n} hint={list.length ? undefined : `No ${NETWORK[n] ?? n} channel in Buffer yet.`}>
                        <Select value={c.channels[n]?.id ?? ""} disabled={busy === `${c.id}-${n}` || (!list.length && !c.channels[n])} onChange={(e) => send(`${c.id}-${n}`, { companyId: c.id, network: n, channelId: e.target.value }, "Channel saved")}>
                          <option value="">Not through Buffer</option>
                          {c.channels[n] && !list.some((x: any) => x.id === c.channels[n].id) && <option value={c.channels[n].id}>{c.channels[n].name} (no longer in Buffer)</option>}
                          {list.map((x: any) => <option key={x.id} value={x.id} disabled={x.disconnected || x.locked}>{x.name}{x.disconnected ? " (disconnected)" : x.locked ? " (locked)" : x.type === "profile" && n === "instagram" ? " (reminder only)" : ""}</option>)}
                        </Select>
                      </Field>
                    );
                  })}
                </div>
              </fieldset>
            ))}
          </div>
        )}
      </div>
    </Panel>
  );
}
