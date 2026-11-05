"use client";

import { useState } from "react";
import { api } from "@/lib/client";
import { Button, ErrorBanner, Field, Input } from "@/components/ui";

export default function LoginPage() {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/auth/login", { method: "POST", body: { password } });
      window.location.href = "/";
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  return (
    <main className="min-h-dvh grid lg:grid-cols-[1.1fr_1fr]">
      <section className="relative overflow-hidden bg-rail text-white p-8 lg:p-14 flex flex-col justify-end min-h-56">
        <svg aria-hidden className="absolute inset-0 w-full h-full" viewBox="0 0 600 700" preserveAspectRatio="xMaxYMin slice">
          <polygon points="210,0 600,0 600,430" fill="#3A2BE0" />
          <polygon points="420,0 600,0 600,200" fill="#fff" fillOpacity=".13" />
        </svg>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/logo-white.svg" alt="Plinkmind" className="absolute top-8 left-8 lg:top-14 lg:left-14 h-14 w-auto" />
        <div className="relative pt-20">
          <p className="font-display text-4xl lg:text-6xl font-bold max-w-[12ch]">Building Realities in AR and VR</p>
          <p className="mt-4 text-rail-text max-w-md">Plinkmind AI Marketing brings your research, content, campaigns and results into one workspace.</p>
        </div>
      </section>
      <section className="flex items-center justify-center p-6">
        <form onSubmit={submit} className="w-full max-w-sm space-y-4">
          <h1 className="text-2xl font-bold">Log in</h1>
          <Field label="Password">
            <Input type="password" autoFocus autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <ErrorBanner error={error} />
          <Button type="submit" busy={busy} className="w-full">Log in</Button>
        </form>
      </section>
    </main>
  );
}
