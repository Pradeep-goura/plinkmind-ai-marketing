"use client";

import Link from "next/link";
import { useState } from "react";
import { api, ClientError } from "@/lib/client";
import { WithProductIntro } from "@/components/product-intro";
import { Button, ErrorBanner, Field, FormErrors, Input } from "@/components/ui";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  // Asked only when this account has two-step login on.
  const [askCode, setAskCode] = useState(false);
  const [code, setCode] = useState("");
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
    <WithProductIntro>
        <form onSubmit={submit} className="w-full max-w-sm space-y-4">
          <FormErrors error={error} names={["email", "password", "code"]}>
          <h2 className="text-3xl font-light">Log in</h2>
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
          <p className="text-right text-sm"><Link href="/forgot-password" className="text-ink-2 underline">Forgot password?</Link></p>
          <ErrorBanner error={error} />
          <Button type="submit" busy={busy} className="w-full">Log in</Button>
          <p className="text-sm text-ink-2 text-center">
            New here? <Link href="/signup" className="font-semibold underline">Create an account</Link>
          </p>
          </FormErrors>
        </form>
    </WithProductIntro>
  );
}
