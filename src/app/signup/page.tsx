"use client";

import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/client";
import { WithProductIntro } from "@/components/product-intro";
import { Button, ErrorBanner, Field, FormErrors, Input } from "@/components/ui";

const MIN_PASSWORD = 10;

export default function SignupPage() {
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [key]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/auth/signup", { method: "POST", body: form });
      window.location.href = "/setup";
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  return (
    <WithProductIntro>
      <div className="w-full max-w-sm space-y-4">
        <h2 className="text-3xl font-light">Create an account</h2>
        <form onSubmit={submit} className="space-y-4">
          <FormErrors error={error} names={["name", "email", "password"]}>
          <p className="text-ink-2 text-sm">You get your own private workspace. Nobody else sees your data or keys.</p>
          <Field label="Your name" name="name">
            <Input autoFocus autoComplete="name" required maxLength={100} value={form.name} onChange={set("name")} />
          </Field>
          <Field label="Email" name="email">
            <Input type="email" autoComplete="email" required maxLength={254} value={form.email} onChange={set("email")} />
          </Field>
          <Field label="Password" name="password" hint={`At least ${MIN_PASSWORD} characters.`}>
            <Input type="password" autoComplete="new-password" required minLength={MIN_PASSWORD} maxLength={200} value={form.password} onChange={set("password")} />
          </Field>
          <ErrorBanner error={error} />
          <Button type="submit" busy={busy} className="w-full">Create account</Button>
          </FormErrors>
        </form>
        <p className="text-sm text-ink-2 text-center">
          Already have an account? <Link href="/login" className="font-semibold underline">Log in</Link>
        </p>
      </div>
    </WithProductIntro>
  );
}
