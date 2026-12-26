"use client";

import Link from "next/link";
import { useState } from "react";
import { api, ClientError, useApi } from "@/lib/client";
import { Button, ErrorBanner, Field, FormErrors, Input } from "@/components/ui";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  // Asked only when this account has two-step login on.
  const [askCode, setAskCode] = useState(false);
  const [code, setCode] = useState("");
  const signup = useApi<{ open: boolean }>("/api/auth/signup");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/auth/login", { method: "POST", body: { email, password, ...(askCode ? { code } : {}) } });
      window.location.href = "/";
    } catch (err) {
      const first = err instanceof ClientError && err.code === "TWO_FACTOR_REQUIRED" && !askCode;
      if (first) setAskCode(true);
      else setError(err);
      setBusy(false);
    }
  }

  return (
    <main className="min-h-dvh grid lg:grid-cols-[1.1fr_1fr]">
      <section className="relative overflow-hidden bg-rail text-white p-8 lg:p-14 flex flex-col justify-end min-h-56">
        <svg aria-hidden className="absolute inset-0 w-full h-full" viewBox="0 0 600 700" preserveAspectRatio="xMaxYMin slice">
          <defs><radialGradient id="glow" cx="0.75" cy="0.35" r="0.6"><stop offset="0" stopColor="#C8102E" stopOpacity=".28" /><stop offset="1" stopColor="#C8102E" stopOpacity="0" /></radialGradient></defs>
          <rect width="600" height="700" fill="url(#glow)" />
          <polyline points="250,430 450,170 650,430" fill="none" stroke="#C8102E" strokeWidth="5" />
          <polyline points="300,470 450,275 600,470" fill="none" stroke="#8A8D93" strokeOpacity=".35" strokeWidth="1.5" />
        </svg>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/logo-white.svg" alt="Plinkmind" className="absolute top-8 left-8 lg:top-14 lg:left-14 h-14 w-auto" />
        <div className="relative pt-20">
          <p className="font-display text-5xl lg:text-7xl font-light tracking-tight max-w-[12ch]">Building Realities in AR and VR</p>
          <p className="mt-4 text-rail-text max-w-md">Plinkmind AI Marketing brings your research, content, campaigns and results into one workspace.</p>
        </div>
      </section>
      <section className="flex items-center justify-center p-6">
        <form onSubmit={submit} className="w-full max-w-sm space-y-4">
          <FormErrors error={error} names={["email", "password", "code"]}>
          <h1 className="text-3xl">Log in</h1>
          <Field label="Email" name="email">
            <Input type="email" autoFocus autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Field label="Password" name="password">
            <Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          {askCode && (
            <Field label="Code from your authenticator app" name="code" hint="Lost your phone? Enter one of your recovery codes.">
              <Input autoFocus autoComplete="one-time-code" required maxLength={20} value={code} onChange={(e) => setCode(e.target.value)} />
            </Field>
          )}
          <ErrorBanner error={error} />
          <Button type="submit" busy={busy} className="w-full">Log in</Button>
          {signup.data?.open && (
            <p className="text-sm text-ink-2 text-center">
              New here? <Link href="/signup" className="font-semibold underline">Create an account</Link>
            </p>
          )}
          </FormErrors>
        </form>
      </section>
    </main>
  );
}
