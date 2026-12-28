"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { api, formatDate, useApi } from "@/lib/client";
import { Button, ErrorBanner, Field, FormErrors, Input, Loading, Notice, PageHeader, Panel, Select, Tabs, Textarea, useToast } from "@/components/ui";

// Each of these loads with the tab that shows it.
const loading = () => <Loading />;
const BufferSettings = dynamic(() => import("@/components/buffer-settings").then((m) => m.BufferSettings), { loading });
const CanvaSettings = dynamic(() => import("@/components/canva-settings").then((m) => m.CanvaSettings), { loading });
const VoiceSettings = dynamic(() => import("@/components/voice-settings").then((m) => m.VoiceSettings), { loading });
const TrashList = dynamic(() => import("@/components/trash-list").then((m) => m.TrashList), { loading });

/** A second AI provider that takes over when the main one is busy, down or out of its free allowance. */
function BackupLlm({ data, busy, save }: { data: any; busy: string | null; save: (key: string, body: object, done?: string) => Promise<void> }) {
  const b = data.llmBackup;
  const [f, setF] = useState({ provider: b.provider ?? "", model: b.model ?? "", baseUrl: b.baseUrl ?? "", apiKey: "" });
  const preset = f.provider ? data.presets[f.provider] : null;
  return (
    <Panel title="Backup AI provider">
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save("llmBackup", { llmBackup: { ...f, apiKey: f.apiKey || undefined } }, f.provider ? "Backup AI provider saved" : "Backup removed"); setF({ ...f, apiKey: "" }); }}>
        <Notice>Free AI providers are often busy. With a backup, the agents switch to it by themselves when the main one is busy, down or out of its free allowance, and go back to the main one ten minutes later. Pick a different company from the main one: for example Gemini as main, with Groq or Mistral as backup.</Notice>
        <Field label="Provider">
          <Select value={f.provider} onChange={(e) => { const p = data.presets[e.target.value]; setF({ ...f, provider: e.target.value, model: p?.model ?? "", baseUrl: p?.baseUrl ?? "" }); }}>
            <option value="">None</option>
            {Object.entries<any>(data.presets).filter(([k]) => k !== "custom").map(([k, p]) => <option key={k} value={k}>{p.label}</option>)}
          </Select>
        </Field>
        {preset && (
          <>
            <Notice><strong>Cost:</strong> {preset.cost}{preset.keyUrl && <> <a className="underline font-semibold" href={preset.keyUrl} target="_blank" rel="noreferrer">Get a key</a></>}</Notice>
            {preset.needsKey && <Field label="API key" hint={<KeyState has={b.hasKey} env={b.hasKey && !b.keySavedHere} />}><Input type="password" autoComplete="off" value={f.apiKey} onChange={(e) => setF({ ...f, apiKey: e.target.value })} /></Field>}
            <Field label="Model"><Input value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })} /></Field>
            <Field label="Service address (base URL)"><Input value={f.baseUrl} onChange={(e) => setF({ ...f, baseUrl: e.target.value })} /></Field>
          </>
        )}
        {b.problem && <Notice tone="warn">{b.problem}</Notice>}
        <Button type="submit" variant="secondary" busy={busy === "llmBackup"}>Save backup</Button>
      </form>
    </Panel>
  );
}

function KeyState({ has, env }: { has: boolean; env?: boolean }) {
  return <>{has ? (env ? "A key is set in the server's environment." : "A key is saved and encrypted. Leave blank to keep it.") : "No key saved yet."}</>;
}

/** Fields that show their own error. Any other error is explained at the top of the page. */
const NAMED = ["meta.accessToken", "meta.adAccountId", "meta.pageId", "meta.instagramUserId", "meta.apiVersion", "meta.adLibraryCountries", "whatsapp.token", "whatsapp.phoneNumberId", "whatsapp.ownerPhone", "whatsapp.appSecret", "whatsapp.verifyToken", "whatsapp.templateName", "whatsapp.templateLang", ...["maxTasksPerWorkflow", "tokenBudgetPerWorkflow", "dailyTokenLimit", "taskTimeoutSec", "maxToolIterations", "maxRevisions", "maxConcurrentTasks", "maxInfoRequests", "maxOutputTokens", "maxAiClipsPerDay", "maxDailyAdBudget"].map((k) => `limits.${k}`)];

export default function SettingsPage() {
  const { data, error, loading, reload } = useApi<any>("/api/settings");
  const [tab, setTab] = useState("ai");
  const [llm, setLlm] = useState({ provider: "gemini", model: "", baseUrl: "", useTools: true, apiKey: "" });
  const [image, setImage] = useState({ provider: "", model: "", baseUrl: "", apiKey: "" });
  const [meta, setMeta] = useState({ apiVersion: "", adAccountId: "", pageId: "", instagramUserId: "", adLibraryCountries: "", accessToken: "" });
  const [tavily, setTavily] = useState("");
  const [firecrawl, setFirecrawl] = useState("");
  const [pexels, setPexels] = useState("");
  const [pixabay, setPixabay] = useState("");
  const [webhook, setWebhook] = useState("");
  const [limits, setLimits] = useState<any>(null);
  const [brand, setBrand] = useState({ primary: "", ink: "" });
  const [busy, setBusy] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<unknown>(null);
  const { toast } = useToast();

  // Links open a tab with ?tab=, such as the setup checklist. Canva sends the owner back with ?tab=cmo&canva=connected.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const wanted = q.get("tab") ?? "";
    // Login security moved to the Profile page. Old links still work.
    if (wanted === "security") return window.location.replace("/profile");
    if (!["ai", "cmo", "media", "limits", "brand", "deleted", "audit"].includes(wanted)) return;
    setTab(wanted);
    if (wanted === "cmo" && q.get("canva") === "connected") toast("Canva connected");
    window.history.replaceState(null, "", "/settings");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!data) return;
    const e = data.llm.effective;
    setLlm({ provider: e.provider ?? "gemini", model: e.model || data.presets[e.provider ?? "gemini"].model, baseUrl: e.baseUrl || data.presets[e.provider ?? "gemini"].baseUrl, useTools: e.useTools, apiKey: "" });
    setImage({ provider: data.image.effective.provider ?? "", model: data.image.effective.model, baseUrl: data.image.effective.baseUrl, apiKey: "" });
    setMeta({ apiVersion: data.meta.apiVersion, adAccountId: data.meta.adAccountId, pageId: data.meta.pageId, instagramUserId: data.meta.instagramUserId, adLibraryCountries: data.meta.adLibraryCountries.join(", "), accessToken: "" });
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
    <Field label={label} hint={hint} name={`limits.${key}`}><Input type="number" value={limits[key]} onChange={(e) => setLimits({ ...limits, [key]: e.target.value })} /></Field>
  );

  return (
    <FormErrors error={saveError} names={NAMED}>
      <PageHeader title="Settings" description="API keys stay on the server. They are encrypted when saved, and never sent back to your browser." />
      <Tabs value={tab} onChange={setTab} tabs={[{ id: "ai", label: "AI provider" }, { id: "cmo", label: "AI CMO and WhatsApp" }, { id: "media", label: "Images, video, search and publishing" }, { id: "limits", label: "Usage and approval" }, { id: "brand", label: "Brand" }, { id: "deleted", label: "Recently deleted" }, { id: "audit", label: "Audit log" }]} />
      <div className="mb-3"><ErrorBanner error={saveError} /></div>

      {tab === "ai" && (
        <div className="grid lg:grid-cols-2 gap-4 items-start">
        <Panel title="AI text provider">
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
        <BackupLlm data={data} busy={busy} save={save} />
        </div>
      )}

      {tab === "cmo" && <CmoSettings data={data} busy={busy} save={save} toast={toast} />}
      {tab === "media" && (
        <div className="grid lg:grid-cols-2 gap-4 items-start">
          <Panel title="AI image provider">
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save("image", { image: { ...image, apiKey: image.apiKey || undefined } }, "Image provider saved"); setImage({ ...image, apiKey: "" }); }}>
              <Notice>Optional. Branded templates work without this. Most AI image services charge per image, so check the provider&apos;s pricing.</Notice>
              <Field label="Provider">
                <Select value={image.provider} onChange={(e) => {
                  // Another provider's model and address mean nothing to this one. Going back to the saved one brings its own back.
                  const saved = data.image.effective;
                  const back = e.target.value === (saved.provider ?? "");
                  setImage({ provider: e.target.value, model: back ? saved.model : "", baseUrl: back ? saved.baseUrl : "", apiKey: "" });
                }}>
                  <option value="">None</option>
                  <option value="openai-compatible">OpenAI-compatible images API</option>
                  <option value="huggingface">Hugging Face Inference</option>
                  <option value="aihorde">AI Horde (free, no key needed, slower)</option>
                  <option value="freefield">Freefield (open models on your own or a rented GPU)</option>
                </Select>
              </Field>
              {image.provider === "aihorde" && <Notice>Free and run by volunteers. It works without a key, but anonymous pictures can take a few minutes. A free key from <a className="underline font-semibold" href="https://aihorde.net/register" target="_blank" rel="noreferrer">aihorde.net/register</a> gives a shorter queue. Leave the model empty to use whatever is fastest.</Notice>}
              {image.provider === "freefield" && <Notice>Uses the open-source <a className="underline font-semibold" href="https://github.com/neuregex/freefield" target="_blank" rel="noreferrer">Freefield</a> studio. If Freefield is also your video provider, leave the address and passcode empty here. The default app, z-image, may be used in ads.</Notice>}
              {image.provider && (
                <>
                  <Field label={image.provider === "aihorde" ? "API key (optional)" : image.provider === "freefield" ? "Passcode" : "API key"} hint={image.provider === "freefield" && !data.image.keySavedHere ? "Empty: the video provider's passcode is used." : <KeyState has={data.image.hasKey} env={data.image.hasKey && !data.image.keySavedHere} />}><Input type="password" autoComplete="off" value={image.apiKey} onChange={(e) => setImage({ ...image, apiKey: e.target.value })} /></Field>
                  <Field label="Model"><Input value={image.model} onChange={(e) => setImage({ ...image, model: e.target.value })} placeholder={image.provider === "huggingface" ? "black-forest-labs/FLUX.1-schnell" : image.provider === "aihorde" ? "Optional, for example Juggernaut XL" : image.provider === "freefield" ? "z-image" : "Model name from your provider"} /></Field>
                  {(image.provider === "openai-compatible" || image.provider === "freefield") && <Field label="Service address (base URL)"><Input value={image.baseUrl} onChange={(e) => setImage({ ...image, baseUrl: e.target.value })} placeholder={image.provider === "freefield" ? "https://your-studio.trycloudflare.com" : "https://api.openai.com/v1"} /></Field>}
                </>
              )}
              <Button type="submit" busy={busy === "image"}>Save image provider</Button>
            </form>
          </Panel>
          <div className="space-y-4">
            <VideoProviderPanel
              title="AI video provider"
              intro="Optional. Makes short AI clips for storyboard scenes and video ads. Clips are only made when you ask for one, and a daily limit applies. Agnes AI (Video 2.5 Flash, free for now) and Zhipu CogVideoX-Flash are free. The others charge per clip."
              info={data.video}
              presets={data.videoPresets}
              busy={busy === "video"}
              onSave={(v, extra) => save("video", { video: { ...v, apiKey: v.apiKey || undefined, ...extra } }, extra ? "Key removed" : "Video provider saved")}
            />
            {/* Every backup that is set up is shown, plus one empty slot to add the next. */}
            {data.videoBackups
              .filter((b: any, i: number) => i === 0 || b.effective.provider || data.videoBackups[i - 1].effective.provider)
              .map((b: any) => (
                <VideoProviderPanel
                  key={b.slot}
                  title={`Backup video provider ${b.slot}`}
                  intro={
                    b.slot === 1
                      ? "Optional. When the main provider fails, blocks a clip or reaches its limit, the clip moves to backup 1, then 2, 3 and 4 in turn. A backup can be another provider, or the same one with another account's key. Google Gemini often blocks videos of realistic people, so the free Agnes or Zhipu, or Replicate (Wan 2.2 fast, about $0.05 a clip), helps."
                      : `Optional. Tried when backup ${b.slot - 1} also fails or reaches its limit.`
                  }
                  info={b}
                  presets={data.videoPresets}
                  busy={busy === `videoBackup${b.slot}`}
                  onSave={(v, extra) => save(`videoBackup${b.slot}`, { videoBackup: { ...v, slot: b.slot, apiKey: v.apiKey || undefined, ...extra } }, extra ? "Key removed" : `Backup provider ${b.slot} saved`)}
                />
              ))}
            <Panel title="Meta Ads">
              <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save("meta", { meta: { ...meta, accessToken: meta.accessToken || undefined } }, "Meta Ads saved"); setMeta({ ...meta, accessToken: "" }); }}>
                <Notice>Lets Ember launch ads, read results and search competitor ads. Ads are always created paused. Nothing spends money until you select Go live and confirm the budget.</Notice>
                <details className="text-sm">
                  <summary className="cursor-pointer font-semibold text-ultra">How to get these values</summary>
                  <ol className="list-decimal pl-5 mt-2 space-y-1">
                    <li>In Meta Business Settings, open Users, then System users, and add a system user with the Admin role.</li>
                    <li>Assign it your ad account (Manage campaigns) and your Facebook Page.</li>
                    <li>At developers.facebook.com, create an app of the Business type, and connect it to the same business.</li>
                    <li>Back in System users, select Generate new token, choose that app, and tick ads_management, ads_read, pages_read_engagement, pages_manage_ads and business_management. Paste the token below.</li>
                    <li>The ad account ID is in Ads Manager, next to the account name. The Page ID is under the Page's About, then Page transparency.</li>
                    <li>For competitor ads, your Facebook account must also confirm its identity at facebook.com/ID.</li>
                  </ol>
                </details>
                <Field name="meta.accessToken" label="Access token" hint={<KeyState has={data.meta.hasToken} env={data.meta.hasToken && !data.meta.tokenSavedHere} />}><Input type="password" autoComplete="off" value={meta.accessToken} onChange={(e) => setMeta({ ...meta, accessToken: e.target.value })} /></Field>
                <div className="grid sm:grid-cols-2 gap-3">
                  <Field name="meta.adAccountId" label="Ad account ID"><Input value={meta.adAccountId} onChange={(e) => setMeta({ ...meta, adAccountId: e.target.value })} placeholder="act_1234567890" /></Field>
                  <Field name="meta.pageId" label="Facebook Page ID"><Input value={meta.pageId} onChange={(e) => setMeta({ ...meta, pageId: e.target.value })} /></Field>
                  <Field name="meta.instagramUserId" label="Instagram account ID (optional)" hint="Shows ads from your Instagram account, and lets the agents study other accounts. Without it, Meta uses the Page for ads."><Input value={meta.instagramUserId} onChange={(e) => setMeta({ ...meta, instagramUserId: e.target.value })} /></Field>
                  <Field name="meta.apiVersion" label="Graph API version" hint="Change only if Meta says this version is no longer supported."><Input value={meta.apiVersion} onChange={(e) => setMeta({ ...meta, apiVersion: e.target.value })} placeholder="v26.0" /></Field>
                </div>
                <Field name="meta.adLibraryCountries" label="Countries for competitor ad search" hint="Meta's Ad Library API only lists ordinary ads that ran in the EU, so use EU countries."><Input value={meta.adLibraryCountries} onChange={(e) => setMeta({ ...meta, adLibraryCountries: e.target.value })} /></Field>
                {data.meta.problem && <Notice tone="warn">{data.meta.problem}</Notice>}
                <div className="flex gap-2 flex-wrap">
                  <Button type="submit" busy={busy === "meta"}>Save Meta Ads</Button>
                  {data.meta.tokenSavedHere && <Button variant="ghost" onClick={() => save("meta", { meta: { ...meta, accessToken: undefined, clearToken: true } }, "Token removed")}>Remove saved token</Button>}
                </div>
                <p className="text-[13px] text-ink-3">After saving, test the connection on the Integrations page.</p>
              </form>
            </Panel>
            <VoiceSettings toast={toast} />
            <Panel title="Free stock video">
              <div className="space-y-4">
                <Notice>Free, real video footage for storyboard scenes, with no queue and no AI. Add a key from either site. If both are set, Pexels is used, because it can find vertical footage.</Notice>
                <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); save("pixabay", { pixabayKey: pixabay }, pixabay ? "Pixabay key saved" : "Pixabay key removed"); setPixabay(""); }}>
                  <Field label="Pixabay API key" hint={data.hasPixabayKey ? "A key is set. Save an empty value to remove it." : <>Sign up free at pixabay.com, then copy your key from <a className="underline font-semibold" href="https://pixabay.com/api/docs/" target="_blank" rel="noreferrer">pixabay.com/api/docs</a>.</>}><Input type="password" autoComplete="off" value={pixabay} onChange={(e) => setPixabay(e.target.value)} /></Field>
                  <Button type="submit" variant="secondary" busy={busy === "pixabay"}>Save Pixabay key</Button>
                </form>
                <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); save("pexels", { pexelsKey: pexels }, pexels ? "Pexels key saved" : "Pexels key removed"); setPexels(""); }}>
                  <Field label="Pexels API key" hint={data.hasPexelsKey ? "A key is set. Save an empty value to remove it." : "Optional. Pexels has paused new keys for now; add one if you already have it."}><Input type="password" autoComplete="off" value={pexels} onChange={(e) => setPexels(e.target.value)} /></Field>
                  <Button type="submit" variant="secondary" busy={busy === "pexels"}>Save Pexels key</Button>
                </form>
              </div>
            </Panel>
            <Panel title="Web search for research">
              <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save("search", { tavilyKey: tavily }, tavily ? "Search key saved" : "Search key removed"); setTavily(""); }}>
                <Field label="Tavily API key" hint={data.hasTavilyKey ? "A key is set. Save an empty value to remove it." : "Optional. Tavily has a free monthly allowance."}><Input type="password" autoComplete="off" value={tavily} onChange={(e) => setTavily(e.target.value)} /></Field>
                <Button type="submit" variant="secondary" busy={busy === "search"}>Save search key</Button>
              </form>
              <form className="mt-4 space-y-3 border-t border-line pt-4" onSubmit={(e) => { e.preventDefault(); save("search2", { firecrawlKey: firecrawl }, firecrawl ? "Firecrawl key saved" : "Firecrawl key removed"); setFirecrawl(""); }}>
                <Field label="Firecrawl API key" hint={data.hasFirecrawlKey ? "A key is set. Save an empty value to remove it." : "Optional. A free plan without a card. Used when Tavily has no key or runs out."}><Input type="password" autoComplete="off" value={firecrawl} onChange={(e) => setFirecrawl(e.target.value)} /></Field>
                <Button type="submit" variant="secondary" busy={busy === "search2"}>Save Firecrawl key</Button>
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
                {limitField("maxAiClipsPerDay", "AI video clips per 24 hours", "Paid providers charge per clip. 0 turns clips off")}
                {limitField("maxDailyAdBudget", "Highest daily ad budget", "In your Meta ad account's currency. The app refuses a higher budget")}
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
              <Field label="Main color" hint="Example: #C8102E"><Input value={brand.primary} onChange={(e) => setBrand({ ...brand, primary: e.target.value })} /></Field>
              <Field label="Dark background color" hint="Example: #0B0B0C"><Input value={brand.ink} onChange={(e) => setBrand({ ...brand, ink: e.target.value })} /></Field>
            </div>
            <Button type="submit" busy={busy === "brand"}>Save brand colors</Button>
          </form>
        </Panel>
      )}

      {tab === "deleted" && <TrashList />}
      {tab === "audit" && (
        <Panel title="Your recent actions" flush>
          {data.audit.length === 0 ? <p className="px-5 pb-4 text-sm text-ink-2">Nothing logged yet.</p> : (
            <ul className="divide-y divide-line border-t border-line text-sm">
              {data.audit.map((a: any) => <li key={a.id} className="px-4 sm:px-5 py-2 flex justify-between gap-3"><span className="min-w-0 break-words"><span className="font-medium">{a.action}</span>{a.detail ? <span className="text-ink-2">: {a.detail}</span> : null}</span><time className="text-[13px] text-ink-3 whitespace-nowrap">{formatDate(a.createdAt)}</time></li>)}
            </ul>
          )}
        </Panel>
      )}
    </FormErrors>
  );
}

/** One video provider form. Used for the main provider and for the backup. */
function VideoProviderPanel({ title, intro, info, presets, busy, onSave }: { title: string; intro: string; info: any; presets: any; busy: boolean; onSave: (v: any, extra?: object) => Promise<void> | void }) {
  const fromSaved = () => ({ provider: info.effective.provider ?? "", model: info.effective.model, baseUrl: info.effective.baseUrl, extraInput: Object.keys(info.effective.extraInput ?? {}).length ? JSON.stringify(info.effective.extraInput) : "", apiKey: "" });
  const [video, setVideo] = useState(fromSaved);
  const preset = video.provider ? presets[video.provider] : null;
  return (
    <Panel title={title}>
      {info.fromEnv && <div className="mb-3"><Notice tone="warn">This provider is set in the server environment, and environment values override this form.</Notice></div>}
      <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); await onSave(video); setVideo({ ...video, apiKey: "" }); }}>
        <Notice>{intro}</Notice>
        <Field label="Provider">
          <Select value={video.provider} onChange={(e) => { const p = presets[e.target.value]; setVideo({ ...video, provider: e.target.value, model: p?.model ?? "", baseUrl: p?.baseUrl ?? "", extraInput: "" }); }}>
            <option value="">None</option>
            {Object.entries<any>(presets).map(([k, p]) => <option key={k} value={k}>{p.label}</option>)}
          </Select>
        </Field>
        {preset && (
          <>
            <Notice><strong>Cost:</strong> {preset.cost} <a className="underline font-semibold" href={preset.keyUrl} target="_blank" rel="noreferrer">{preset.linkLabel ?? "Get a key"}</a></Notice>
            <Field label={preset.keyLabel ?? "API key"} hint={<KeyState has={info.hasKey} env={info.hasKey && !info.keySavedHere} />}><Input type="password" autoComplete="off" value={video.apiKey} onChange={(e) => setVideo({ ...video, apiKey: e.target.value })} /></Field>
            <Field label="Model" hint={preset.modelHint}><Input value={video.model} onChange={(e) => setVideo({ ...video, model: e.target.value })} /></Field>
            {video.provider !== "gemini" && (
              <Field label="Extra model inputs (optional)" hint={'Each model names its options differently. Copy them from the model\'s page as JSON, for example {"duration": "5"}. The prompt is always sent.'}>
                <Input value={video.extraInput} onChange={(e) => setVideo({ ...video, extraInput: e.target.value })} placeholder="{}" />
              </Field>
            )}
            <Field label="Service address (base URL)" hint={video.provider === "freefield" ? "The address you open Freefield at. A trycloudflare.com address changes each time it restarts, so update it here then." : undefined}><Input value={video.baseUrl} onChange={(e) => setVideo({ ...video, baseUrl: e.target.value })} /></Field>
          </>
        )}
        <div className="flex gap-2 flex-wrap">
          <Button type="submit" busy={busy}>Save</Button>
          {info.keySavedHere && <Button variant="ghost" onClick={() => onSave({ ...video, apiKey: undefined }, { clearKey: true })}>Remove saved key</Button>}
        </div>
      </form>
    </Panel>
  );
}

/** The AI CMO, its public address, WhatsApp and LinkedIn. */
function CmoSettings({ data, busy, save, toast }: { toast: (text: string) => void; data: any; busy: string | null; save: (key: string, body: object, done?: string) => Promise<void> }) {
  const [cmo, setCmo] = useState({ ...data.cmo });
  const [voice, setVoice] = useState({ ...data.voice });
  const [publicUrl, setPublicUrl] = useState(data.publicUrl ?? "");
  const [wa, setWa] = useState({ phoneNumberId: data.whatsapp.phoneNumberId, ownerPhone: data.whatsapp.ownerPhone, templateName: data.whatsapp.templateName, templateLang: data.whatsapp.templateLang, token: "", appSecret: "", verifyToken: "" });
  const [li, setLi] = useState({ author: data.linkedin.author, version: data.linkedin.version, token: "" });
  const [devto, setDevto] = useState({ publish: data.devto.publish, apiKey: "" });
  const [blog, setBlog] = useState({ repo: data.blog.repo, branch: data.blog.branch, folder: data.blog.folder, siteUrl: data.blog.siteUrl, token: "" });
  const toggle = (c: string) => setCmo({ ...cmo, channels: cmo.channels.includes(c) ? cmo.channels.filter((x: string) => x !== c) : [...cmo.channels, c] });
  const CHANNEL_LABEL: Record<string, string> = { instagram: "Instagram", linkedin: "LinkedIn", devto: "dev.to articles", blog: "Blog articles (GitHub Pages)" };
  const webhook = publicUrl ? `${publicUrl.replace(/\/+$/, "")}/api/whatsapp/webhook` : "";
  return (
    <div className="grid lg:grid-cols-2 gap-4 items-start">
      <div className="space-y-4">
        <Panel title="How the AI CMO works">
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save("cmo", { cmo }, "AI CMO settings saved"); }}>
            <Field label="How much it asks you">
              <Select value={cmo.autonomy} onChange={(e) => setCmo({ ...cmo, autonomy: e.target.value })}>
                <option value="full">Never ask: one goal in, finished work out</option>
                <option value="approve_plan">Approve the plan once, then it runs by itself</option>
                <option value="approve_each">Approve every post</option>
              </Select>
            </Field>
            <Field label="How posts go out">
              <Select value={cmo.publishMode} onChange={(e) => setCmo({ ...cmo, publishMode: e.target.value })}>
                <option value="whatsapp">Send each post to me on WhatsApp to upload</option>
                <option value="auto">Post to Instagram and LinkedIn by itself</option>
              </Select>
            </Field>
            <p className="text-[13px] text-ink-3 -mt-1">Articles go to dev.to and the blog by themselves once those are connected below, whichever you choose here.</p>
            <fieldset className="text-sm"><legend className="font-semibold mb-1">Channels</legend>
              <div className="flex gap-x-4 gap-y-2 flex-wrap">{["instagram", "linkedin", "devto", "blog"].map((c) => <label key={c} className="flex items-center gap-2"><input type="checkbox" checked={cmo.channels.includes(c)} onChange={() => toggle(c)} /> {CHANNEL_LABEL[c]}</label>)}</div>
              <p className="text-[13px] text-ink-3 mt-1">With Instagram and LinkedIn the CMO makes pictures, reels, stories and carousels. With dev.to or the blog it also writes SEO articles.</p>
            </fieldset>
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label="Most posts per goal"><Input type="number" min={1} max={14} value={cmo.maxPostsPerMission} onChange={(e) => setCmo({ ...cmo, maxPostsPerMission: Number(e.target.value) })} /></Field>
              <Field label="Most ads per goal" hint="Made by Ember. 0 means posts only."><Input type="number" min={0} max={8} value={cmo.maxAdsPerMission} onChange={(e) => setCmo({ ...cmo, maxAdsPerMission: Number(e.target.value) })} /></Field>
              <Field label="Time zone, minutes from UTC" hint="India is 330."><Input type="number" value={cmo.utcOffsetMinutes} onChange={(e) => setCmo({ ...cmo, utcOffsetMinutes: Number(e.target.value) })} /></Field>
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={cmo.freeImages} onChange={() => setCmo({ ...cmo, freeImages: !cmo.freeImages })} /> Use free AI Horde pictures when no image provider works</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={cmo.autoFootage !== false} onChange={() => setCmo({ ...cmo, autoFootage: cmo.autoFootage === false })} /> Make footage for reels and video ads automatically: an AI clip for every scene, then free stock video for any scene still empty</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={cmo.enabled} onChange={() => setCmo({ ...cmo, enabled: !cmo.enabled })} /> AI CMO is on</label>
            <Notice>The team never spends money. Ember makes the ads, but an ad only goes live on the Launch tab, when you confirm its budget.</Notice>
            <Button type="submit" busy={busy === "cmo"}>Save</Button>
          </form>
        </Panel>
        <Panel title="Your voice and rules">
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save("voice", { voice }, "Voice and rules saved. Every agent uses them from now on."); }}>
            <p className="text-[13px] text-ink-3">Every agent reads this, Ember included. The more real detail you give, the less the work sounds like AI.</p>
            <Field label="What you sell and who you serve"><Textarea rows={3} value={voice.business} onChange={(e) => setVoice({ ...voice, business: e.target.value })} /></Field>
            <Field label="Your main offer"><Textarea rows={2} value={voice.offer} onChange={(e) => setVoice({ ...voice, offer: e.target.value })} /></Field>
            <Field label="Prices" hint="Only these are ever quoted. Leave empty to never mention prices."><Input value={voice.prices} onChange={(e) => setVoice({ ...voice, prices: e.target.value })} /></Field>
            <Field label="How you write" hint="Paste a few posts or messages you are proud of."><Textarea rows={5} value={voice.samples} onChange={(e) => setVoice({ ...voice, samples: e.target.value })} /></Field>
            <Field label="Never say or do"><Input value={voice.neverSay} onChange={(e) => setVoice({ ...voice, neverSay: e.target.value })} /></Field>
            <Field label="Your rules"><Textarea rows={3} value={voice.rules} onChange={(e) => setVoice({ ...voice, rules: e.target.value })} /></Field>
            <Button type="submit" busy={busy === "voice"}>Save voice and rules</Button>
          </form>
        </Panel>
        <BufferSettings toast={toast} />
        <CanvaSettings toast={toast} />
        <Panel title="Public address of this app">
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save("publicUrl", { publicUrl }, "Public address saved"); }}>
            <Notice>WhatsApp sends messages to this address, and Instagram downloads posts from it. Use your domain, or the trycloudflare link while testing. A quick tunnel link changes every time it restarts, so update it here and in the WhatsApp dashboard when it does.</Notice>
            <Field label="Public address"><Input value={publicUrl} onChange={(e) => setPublicUrl(e.target.value)} placeholder="https://example.trycloudflare.com" /></Field>
            <Button type="submit" variant="secondary" busy={busy === "publicUrl"}>Save address</Button>
          </form>
        </Panel>
        <Panel title="SEO articles: dev.to and blog">
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save("devto", { devto: { publish: devto.publish, apiKey: devto.apiKey || undefined }, blog: { ...blog, token: blog.token || undefined } }, "Article publishing saved"); setDevto({ ...devto, apiKey: "" }); setBlog({ ...blog, token: "" }); }}>
            <Notice>Every article gets a cover picture. It is published on your blog first, then on dev.to pointing back to the blog, so Google credits your site.</Notice>
            <Field label="dev.to API key" hint={data.devto.hasKey ? "A key is saved." : "dev.to, Settings, Extensions, DEV Community API Keys."}><Input type="password" autoComplete="off" value={devto.apiKey} onChange={(e) => setDevto({ ...devto, apiKey: e.target.value })} /></Field>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={devto.publish} onChange={() => setDevto({ ...devto, publish: !devto.publish })} /> Publish on dev.to straight away (off: save as a dev.to draft for you to publish)</label>
            <Field label="Blog repository" hint="A GitHub Pages (Jekyll) repository, as owner/name, for example plinkmind/plinkmind.github.io."><Input value={blog.repo} onChange={(e) => setBlog({ ...blog, repo: e.target.value })} /></Field>
            <Field label="GitHub token" hint={data.blog.hasToken ? "A token is saved." : "A fine-grained token for that one repository, with Contents: read and write."}><Input type="password" autoComplete="off" value={blog.token} onChange={(e) => setBlog({ ...blog, token: e.target.value })} /></Field>
            <div className="grid sm:grid-cols-3 gap-3">
              <Field label="Branch"><Input value={blog.branch} placeholder="main" onChange={(e) => setBlog({ ...blog, branch: e.target.value })} /></Field>
              <Field label="Posts folder"><Input value={blog.folder} placeholder="_posts" onChange={(e) => setBlog({ ...blog, folder: e.target.value })} /></Field>
              <Field label="Blog address"><Input value={blog.siteUrl} placeholder={data.blog.effectiveSiteUrl || "https://plinkmind.github.io"} onChange={(e) => setBlog({ ...blog, siteUrl: e.target.value })} /></Field>
            </div>
            {(data.devto.problem || data.blog.problem) && <Notice tone="warn">{[cmo.channels.includes("devto") && data.devto.problem, cmo.channels.includes("blog") && data.blog.problem].filter(Boolean).join(" ") || "Connect dev.to or the blog, then tick them under Channels to get articles."}</Notice>}
            <Button type="submit" variant="secondary" busy={busy === "devto"}>Save article publishing</Button>
          </form>
        </Panel>
        <Panel title="LinkedIn">
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save("linkedin", { linkedin: { ...li, token: li.token || undefined } }, "LinkedIn saved"); setLi({ ...li, token: "" }); }}>
            <Notice>Posting as yourself works with a token that has <code>w_member_social</code> (LinkedIn's "Share on LinkedIn" product). Posting as the Plinkmind page needs <code>w_organization_social</code>, which LinkedIn grants after reviewing your app. Tokens last 60 days.</Notice>
            <Field label="Access token" hint={data.linkedin.hasToken ? "A token is saved." : "Not set."}><Input type="password" autoComplete="off" value={li.token} onChange={(e) => setLi({ ...li, token: e.target.value })} /></Field>
            <Field label="Post as" hint="urn:li:organization:<page id> for the company page, or urn:li:person:<id> for your profile."><Input value={li.author} onChange={(e) => setLi({ ...li, author: e.target.value })} /></Field>
            <Field label="API version" hint="YYYYMM. Change it if LinkedIn says the version is no longer supported."><Input value={li.version} onChange={(e) => setLi({ ...li, version: e.target.value })} /></Field>
            {data.linkedin.problem && <Notice tone="warn">{data.linkedin.problem}</Notice>}
            <Button type="submit" variant="secondary" busy={busy === "linkedin"}>Save LinkedIn</Button>
          </form>
        </Panel>
      </div>
      <Panel title="WhatsApp bot">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save("whatsapp", { whatsapp: { ...wa, token: wa.token || undefined, appSecret: wa.appSecret || undefined, verifyToken: wa.verifyToken || undefined } }, "WhatsApp saved"); setWa({ ...wa, token: "", appSecret: "", verifyToken: "" }); }}>
          <Notice>Uses Meta&apos;s official WhatsApp Cloud API, so your number is safe from bans. The bot only talks to your number.</Notice>
          <details className="text-sm">
            <summary className="cursor-pointer font-semibold text-ultra">How to set it up</summary>
            <ol className="list-decimal pl-5 mt-2 space-y-1">
              <li>At developers.facebook.com, create an app of the Business type and add the WhatsApp product. Meta gives you a free test number.</li>
              <li>In WhatsApp, then API Setup: copy the Phone number ID, add your own number as a recipient, and create a permanent token (a system user token with whatsapp_business_messaging).</li>
              <li>In App settings, then Basic: copy the App secret.</li>
              <li>Make up a verify token (any long random word) and enter it below.</li>
              <li>In WhatsApp, then Configuration: set the callback URL to the webhook address below and the same verify token, then subscribe to <strong>messages</strong>.</li>
              <li>Send any message to the bot&apos;s number, then test it on the Integrations page.</li>
            </ol>
          </details>
          <Field name="whatsapp.token" label="Access token" hint={data.whatsapp.hasToken ? "A token is saved." : "Not set."}><Input type="password" autoComplete="off" value={wa.token} onChange={(e) => setWa({ ...wa, token: e.target.value })} /></Field>
          <Field name="whatsapp.phoneNumberId" label="Phone number ID"><Input value={wa.phoneNumberId} onChange={(e) => setWa({ ...wa, phoneNumberId: e.target.value })} /></Field>
          <Field name="whatsapp.ownerPhone" label="Your WhatsApp number" hint="With the country code, such as 919876543210."><Input value={wa.ownerPhone} onChange={(e) => setWa({ ...wa, ownerPhone: e.target.value })} /></Field>
          <Field name="whatsapp.appSecret" label="App secret" hint={data.whatsapp.hasAppSecret ? "Saved. Used to check that messages really come from Meta." : "Needed to receive messages."}><Input type="password" autoComplete="off" value={wa.appSecret} onChange={(e) => setWa({ ...wa, appSecret: e.target.value })} /></Field>
          <Field name="whatsapp.verifyToken" label="Verify token" hint={data.whatsapp.hasVerifyToken ? "Saved." : "Any long random word. Enter the same one in Meta's webhook settings."}><Input type="password" autoComplete="off" value={wa.verifyToken} onChange={(e) => setWa({ ...wa, verifyToken: e.target.value })} /></Field>
          <Field label="Webhook address for Meta" hint="Copy this into WhatsApp, then Configuration."><Input readOnly value={webhook || "Save the public address first"} /></Field>
          <div className="grid sm:grid-cols-2 gap-3">
            <Field name="whatsapp.templateName" label="Reminder template (optional)" hint="An approved template that asks you to reply, used after 24 hours of silence."><Input value={wa.templateName} onChange={(e) => setWa({ ...wa, templateName: e.target.value })} placeholder="hello_world" /></Field>
            <Field name="whatsapp.templateLang" label="Template language"><Input value={wa.templateLang} onChange={(e) => setWa({ ...wa, templateLang: e.target.value })} /></Field>
          </div>
          {data.whatsapp.problem && <Notice tone="warn">{data.whatsapp.problem}</Notice>}
          <Button type="submit" busy={busy === "whatsapp"}>Save WhatsApp</Button>
        </form>
      </Panel>
    </div>
  );
}
