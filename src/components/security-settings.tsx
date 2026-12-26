"use client";

// Two-step login for the person's own account: turn it on with an authenticator app, or off again.
import { useState } from "react";
import { api, showToast, useApi } from "@/lib/client";
import { Button, ErrorBanner, Field, FormErrors, Input, Loading, Notice, Panel } from "@/components/ui";

type State = { on: boolean; recoveryCodesLeft: number };

export function SecuritySettings() {
  const { data, error, loading, reload } = useApi<State>("/api/account/two-factor");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [scan, setScan] = useState<{ key: string; qr: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<unknown>(null);

  async function send<T>(body: object): Promise<T | null> {
    setBusy(true);
    setProblem(null);
    try {
      return await api<T>("/api/account/two-factor", { body });
    } catch (err) {
      setProblem(err);
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function start(e: React.FormEvent) {
    e.preventDefault();
    const res = await send<{ key: string; qr: string }>({ action: "start", password });
    if (!res) return;
    setScan(res);
    setPassword("");
  }

  async function confirm(e: React.FormEvent) {
    e.preventDefault();
    const res = await send<{ recoveryCodes: string[] }>({ action: "confirm", code });
    if (!res) return;
    setScan(null);
    setCode("");
    setCodes(res.recoveryCodes);
    await reload();
  }

  async function stop(e: React.FormEvent) {
    e.preventDefault();
    if (!(await send({ action: "stop", password, code }))) return;
    setPassword("");
    setCode("");
    setCodes(null);
    showToast("Two-step login is off");
    await reload();
  }

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  if (!data) return null;
  const passwordField = <Field label="Your password" name="password"><Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>;

  return (
    <Panel title="Two-step login" className="max-w-xl">
      <FormErrors error={problem} names={["password", "code"]}>
        {codes && (
          <div className="mb-4 space-y-3">
            <Notice tone="good">Two-step login is on. Save these recovery codes now, they are shown only once. Each one logs you in one time if you lose your phone.</Notice>
            <ul className="grid grid-cols-2 gap-1 font-mono text-sm select-all" data-testid="recovery-codes">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
            <div className="flex gap-2">
              <Button small variant="secondary" onClick={() => navigator.clipboard.writeText(codes.join("\n")).then(() => showToast("Codes copied"), () => showToast("Select the codes and copy them yourself."))}>Copy the codes</Button>
              <Button small onClick={() => setCodes(null)}>I saved them</Button>
            </div>
          </div>
        )}
        {data.on ? (
          <form onSubmit={stop} className="space-y-3">
            <p className="text-ink-2">It is on. Logging in needs your password and a code from your phone. {data.recoveryCodesLeft} recovery codes are left.</p>
            <details className="rounded-xl border border-line px-3 py-2">
              <summary className="cursor-pointer text-sm font-semibold">Turn it off</summary>
              <div className="mt-3 space-y-3">
                {passwordField}
                <Field label="Code from your app, or a recovery code" name="code"><Input autoComplete="one-time-code" required maxLength={20} value={code} onChange={(e) => setCode(e.target.value)} /></Field>
                <ErrorBanner error={problem} />
                <Button type="submit" variant="danger" busy={busy}>Turn off two-step login</Button>
              </div>
            </details>
          </form>
        ) : scan ? (
          <form onSubmit={confirm} className="space-y-3">
            <p className="text-ink-2">Scan this with an authenticator app such as Google Authenticator, Microsoft Authenticator or Authy.</p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={scan.qr} alt="Picture to scan with your authenticator app" className="w-48 rounded-xl bg-white p-2" />
            <p className="text-[13px] text-ink-3">Cannot scan? Type this key into the app: <code className="font-mono select-all break-all" data-testid="totp-key">{scan.key}</code></p>
            <Field label="6-digit code from the app" name="code"><Input inputMode="numeric" autoComplete="one-time-code" required maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} /></Field>
            <ErrorBanner error={problem} />
            <div className="flex gap-2">
              <Button type="submit" busy={busy}>Turn on</Button>
              <Button variant="ghost" onClick={() => { setScan(null); setCode(""); setProblem(null); }}>Cancel</Button>
            </div>
          </form>
        ) : (
          <form onSubmit={start} className="space-y-3">
            <p className="text-ink-2">It is off. Turn it on so that a stolen password alone is not enough to get in. You need an authenticator app on your phone.</p>
            {passwordField}
            <ErrorBanner error={problem} />
            <Button type="submit" busy={busy}>Set up two-step login</Button>
          </form>
        )}
      </FormErrors>
    </Panel>
  );
}
