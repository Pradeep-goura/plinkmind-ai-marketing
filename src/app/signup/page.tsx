"use client";

import Link from "next/link";
import { useState } from "react";
import { api, useApi } from "@/lib/client";
import { Button, ErrorBanner, Field, Input } from "@/components/ui";

const MIN_PASSWORD = 10;

export default function SignupPage() {
  const status = useApi<{ open: boolean }>("/api/auth/signup");
  const [form, setForm] = useState({ name: "", email: "", password: "", company: "" });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [key]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/auth/signup", { method: "POST", body: { ...form, company: form.company.trim() || null } });
      window.location.href = "/setup";
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  const closed = status.data && !status.data.open;

  return (
    <main className="min-h-dvh flex items-center justify-center p-6">
      <div className="w-full max-w-sm space-y-4">
        <h1 className="text-3xl">Create an account</h1>
        {closed ? (
          <p role="status" className="text-ink-2">Sign-up is closed right now. Ask the person who runs this site to open it.</p>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <p className="text-ink-2 text-sm">You get your own private workspace. Nobody else sees your data or keys.</p>
            <Field label="Your name">
              <Input autoFocus autoComplete="name" required maxLength={100} value={form.name} onChange={set("name")} />
            </Field>
            <Field label="Email">
              <Input type="email" autoComplete="email" required maxLength={254} value={form.email} onChange={set("email")} />
            </Field>
            <Field label="Password" hint={`At least ${MIN_PASSWORD} characters.`}>
              <Input type="password" autoComplete="new-password" required minLength={MIN_PASSWORD} maxLength={200} value={form.password} onChange={set("password")} />
            </Field>
            <Field label="Company (optional)" hint="Your workspace is named after it. Leave it empty to use your name.">
              <Input autoComplete="organization" maxLength={200} value={form.company} onChange={set("company")} />
            </Field>
            <ErrorBanner error={error} />
            <Button type="submit" busy={busy} className="w-full">Create account</Button>
          </form>
        )}
        <p className="text-sm text-ink-2 text-center">
          Already have an account? <Link href="/login" className="font-semibold underline">Log in</Link>
        </p>
      </div>
    </main>
  );
}
