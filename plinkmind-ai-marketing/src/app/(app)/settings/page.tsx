"use client";

import { useEffect, useState } from "react";
import { api, formatDate, useApi } from "@/lib/client";
import { Button, ErrorBanner, Field, Input, Loading, Notice, PageHeader, Panel, Select, Tabs, useToast } from "@/components/ui";

function KeyState({ has, env }: { has: boolean; env?: boolean }) {
  return <>{has ? (env ? "A key is set in the server's environment." : "A key is saved and encrypted. Leave blank to keep it.") : "No key saved yet."}</>;
}

export default function SettingsPage() {
  const { data, error, loading, reload } = useApi<any>("/api/settings");
  const [tab, setTab] = useState("ai");
  const [llm, setLlm] = useState({ provider: "gemini", model: "", baseUrl: "", useTools: true, apiKey: "" });
  const [image, setImage] = useState({ provider: "", model: "", baseUrl: "", apiKey: "" });
  const [tavily, setTavily] = useState("");
  const [webhook, setWebhook] = useState("");
  const [limits, setLimits] = useState<any>(null);
  const [brand, setBrand] = useState({ primary: "", ink: "" });
  const [busy, setBusy] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<unknown>(null);
  const { toast, toastNode } = useToast();

  useEffect(() => {
    if (!data) return;
    const e = data.llm.effective;
    setLlm({ provider: e.provider ?? "gemini", model: e.model || data.presets[e.provider ?? "gemini"].model, baseUrl: e.baseUrl || data.presets[e.provider ?? "gemini"].baseUrl, useTools: e.useTools, apiKey: "" });
    setImage({ provider: data.image.effective.provider ?? "", model: data.image.effective.model, baseUrl: data.image.effective.baseUrl, apiKey: "" });
    setLimits(data.limits);
    setBrand({ primary: data.brand.primary ?? "", ink: data.brand.ink ?? "" });
    // Refill only on first load, so that saving one section does not clear another.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(data)]);

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  if (!limits) return <Loading />;
  const preset = data.presets[llm.provider];

  async function save(key: string, body: object, done = "Settings saved") {
    setBusy(key);
    setSaveError(null);
    try {
      await api("/api/settings", { method: "PUT", body });
      await reload();
      toast(done);
    } catch (err) {
      setSaveError(err);
    } finally {
      setBusy(null);
    }
  }
  const limitField = (key: string, label: string, hint?: string) => (
    <Field label={label} hint={hint}><Input type="number" value={limits[key]} onChange={(e) => setLimits({ ...limits, [key]: e.target.value })} /></Field>
  );

  return (
    <>
      {toastNode}
      <PageHeader title="Settings" description="API keys stay on the server. They are encrypted when saved, and never sent back to your browser." />
      <Tabs value={tab} onChange={setTab} tabs={[{ id: "ai", label: "AI provider" }, { id: "media", label: "Images, search and publishing" }, { id: "limits", label: "Usage and approval" }, { id: "brand", label: "Brand" }, { id: "audit", label: "Audit log" }]} />
      <div className="mb-3"><ErrorBanner error={saveError} /></div>

      {tab === "ai" && (
        <Panel title="AI text provider" className="max-w-2xl">
          {data.llm.effective.fromEnv && <div className="mb-3"><Notice tone="warn">LLM_PROVIDER is set in the server environment, and environment values override this form.</Notice></div>}
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save("llm", { llm: { ...llm, apiKey: llm.apiKey || undefined } }, "AI provider saved"); setLlm({ ...llm, apiKey: "" }); }}>
            <Field label="Provider">
              <Select value={llm.provider} onChange={(e) => { const p = data.presets[e.target.value]; setLlm({ ...llm, provider: e.target.value, model: p.model, baseUrl: p.baseUrl }); }}>
                {Object.entries<any>(data.presets).map(([k, p]) => <option key={k} value={k}>{p.label}</option>)}
              </Select>
            </Field>
            <Notice><strong>Cost:</strong> {preset.cost}{preset.keyUrl && <> <a className="underline font-semibold" href={preset.keyUrl} target="_blank" rel="noreferrer">Get a key</a></>}</Notice>
            {(preset.needsKey || llm.provider === "custom") && (
              <Field label="API key" hint={<KeyState has={data.llm.hasKey} env={data.llm.hasKey && !data.llm.keySavedHere} />}>
                <Input type="password" autoComplete="off" value={llm.apiKey} onChange={(e) => setLlm({ ...llm, apiKey: e.target.value })} />
              </Field>
            )}
            <Field label="Model" hint="Providers rename models over time. If the connection test reports an unknown model, enter a current one from the provider's list."><Input value={llm.model} onChange={(e) => setLlm({ ...llm, model: e.target.value })} /></Field>
            <Field label="Service address (base URL)"><Input value={llm.baseUrl} onChange={(e) => setLlm({ ...llm, baseUrl: e.target.value })} /></Field>
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={llm.useTools} onChange={() => setLlm({ ...llm, useTools: !llm.useTools })} /> Let agents use tools such as library search and asking other agents. Turn this off for models that do not support tools.</label>
            <div className="flex gap-2 flex-wrap">
              <Button type="submit" busy={busy === "llm"}>Save AI provider</Button>
              {data.llm.keySavedHere && <Button variant="ghost" onClick={() => save("llm", { llm: { ...llm, apiKey: undefined, clearKey: true } }, "Key removed")}>Remove saved key</Button>}
            </div>
            <p className="text-[13px] text-ink-3">After saving, use Test connection on the Integrations page.</p>
          </form>
        </Panel>
      )}

      {tab === "media" && (
        <div className="grid lg:grid-cols-2 gap-4 items-start">
          <Panel title="AI image provider">
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save("image", { image: { ...image, apiKey: image.apiKey || undefined } }, "Image provider saved"); setImage({ ...image, apiKey: "" }); }}>
              <Notice>Optional. Branded templates work without this. Most AI image services charge per image, so check the provider&apos;s pricing.</Notice>
              <Field label="Provider">
                <Select value={image.provider} onChange={(e) => setImage({ ...image, provider: e.target.value })}>
                  <option value="">None</option>
                  <option value="openai-compatible">OpenAI-compatible images API</option>
                  <option value="huggingface">Hugging Face Inference</option>
                </Select>
              </Field>
              {image.provider && (
                <>
                  <Field label="API key" hint={<KeyState has={data.image.hasKey} env={data.image.hasKey && !data.image.keySavedHere} />}><Input type="password" autoComplete="off" value={image.apiKey} onChange={(e) => setImage({ ...image, apiKey: e.target.value })} /></Field>
                  <Field label="Model"><Input value={image.model} onChange={(e) => setImage({ ...image, model: e.target.value })} placeholder={image.provider === "huggingface" ? "black-forest-labs/FLUX.1-schnell" : "Model name from your provider"} /></Field>
                  {image.provider === "openai-compatible" && <Field label="Service address (base URL)"><Input value={image.baseUrl} onChange={(e) => setImage({ ...image, baseUrl: e.target.value })} placeholder="https://api.openai.com/v1" /></Field>}
                </>
              )}
              <Button type="submit" busy={busy === "image"}>Save image provider</Button>
            </form>
          </Panel>
          <div className="space-y-4">
            <Panel title="Web search for research">
              <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save("search", { tavilyKey: tavily }, tavily ? "Search key saved" : "Search key removed"); setTavily(""); }}>
                <Field label="Tavily API key" hint={data.hasTavilyKey ? "A key is set. Save an empty value to remove it." : "Optional. Tavily has a free monthly allowance."}><Input type="password" autoComplete="off" value={tavily} onChange={(e) => setTavily(e.target.value)} /></Field>
                <Button type="submit" variant="secondary" busy={busy === "search"}>Save search key</Button>
              </form>
            </Panel>
            <Panel title="Publishing webhook">
              <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save("hook", { webhookUrl: webhook }, webhook ? "Webhook saved" : "Webhook removed"); setWebhook(""); }}>
                <Field label="Webhook link" hint={data.hasWebhook ? "A webhook is set. Save an empty value to remove it." : "Optional. Sends only the approved items you choose to n8n, Make or Zapier."}><Input type="url" autoComplete="off" value={webhook} onChange={(e) => setWebhook(e.target.value)} placeholder="https://" /></Field>
                <Button type="submit" variant="secondary" busy={busy === "hook"}>Save webhook</Button>
              </form>
            </Panel>
          </div>
        </div>
      )}

      {tab === "limits" && (
        <div className="grid lg:grid-cols-[1.2fr_1fr] gap-4 items-start">
          <Panel title="Limits that protect your usage">
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save("limits", { limits }, "Limits saved"); }}>
              <div className="grid sm:grid-cols-2 gap-3">
                {limitField("dailyTokenLimit", "Daily token limit")}
                {limitField("tokenBudgetPerWorkflow", "Token limit per workflow")}
                {limitField("maxTasksPerWorkflow", "Maximum tasks per workflow")}
                {limitField("maxConcurrentTasks", "Tasks running at once", "Use 1 on free plans")}
                {limitField("maxOutputTokens", "Longest answer per AI call, in tokens")}
                {limitField("taskTimeoutSec", "Task time limit in seconds")}
                {limitField("maxToolIterations", "Tool rounds per task")}
                {limitField("maxRevisions", "Revision rounds per task")}
                {limitField("maxInfoRequests", "Agent questions per workflow")}
              </div>
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={limits.automaticReview} onChange={() => setLimits({ ...limits, automaticReview: !limits.automaticReview })} /> The Commander reviews publishable work automatically. Turning this off uses fewer tokens.</label>
              <Button type="submit" busy={busy === "limits"}>Save limits</Button>
            </form>
          </Panel>
          <div className="space-y-4">
            <Panel title="Approval rules">
              <ul className="list-disc pl-5 text-sm space-y-1.5 text-ink-2">
                <li>Internal research, drafting and review run without asking you.</li>
                <li>Content must be approved by you before it can be scheduled, recorded as published or sent to a webhook.</li>
                <li>Nothing is posted and no money is spent automatically. These rules cannot be turned off in this version.</li>
              </ul>
            </Panel>
            <Panel title="Usage in the last 7 days" flush>
              {data.usage.length === 0 ? <p className="px-5 pb-4 text-sm text-ink-2">No AI calls yet.</p> : (
                <div className="overflow-x-auto"><table className="w-full text-sm">
                  <thead><tr className="text-left border-y border-line"><th className="px-4 py-1.5 font-semibold">Day</th><th className="py-1.5 font-semibold">Purpose</th><th className="py-1.5 pr-4 font-semibold text-right">Tokens</th></tr></thead>
                  <tbody>{data.usage.map((u: any, i: number) => <tr key={i} className="border-b border-line/60"><td className="px-4 py-1.5 whitespace-nowrap">{u.day}</td><td>{u.purpose}</td><td className="pr-4 text-right">{u.tokens.toLocaleString("en-IN")}</td></tr>)}</tbody>
                </table></div>
              )}
            </Panel>
          </div>
        </div>
      )}

      {tab === "brand" && (
        <Panel title="Brand colors" className="max-w-xl">
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save("brand", { brand }, "Brand colors saved"); }}>
            <Notice>Used in branded images and videos. The current defaults are placeholders, so enter Plinkmind&apos;s real colors. Upload logos and guidelines to the Shared Resource Library.</Notice>
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label="Main color" hint="Example: #3A2BE0"><Input value={brand.primary} onChange={(e) => setBrand({ ...brand, primary: e.target.value })} /></Field>
              <Field label="Dark background color" hint="Example: #14123F"><Input value={brand.ink} onChange={(e) => setBrand({ ...brand, ink: e.target.value })} /></Field>
            </div>
            <Button type="submit" busy={busy === "brand"}>Save brand colors</Button>
          </form>
        </Panel>
      )}

      {tab === "audit" && (
        <Panel title="Your recent actions" flush>
          {data.audit.length === 0 ? <p className="px-5 pb-4 text-sm text-ink-2">Nothing logged yet.</p> : (
            <ul className="divide-y divide-line border-t border-line text-sm">
              {data.audit.map((a: any) => <li key={a.id} className="px-4 sm:px-5 py-2 flex justify-between gap-3"><span className="min-w-0 break-words"><span className="font-medium">{a.action}</span>{a.detail ? <span className="text-ink-2">: {a.detail}</span> : null}</span><time className="text-[13px] text-ink-3 whitespace-nowrap">{formatDate(a.createdAt)}</time></li>)}
            </ul>
          )}
        </Panel>
      )}
    </>
  );
}
