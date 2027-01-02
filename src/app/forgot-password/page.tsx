"use client";

import Link from "next/link";
import { useState } from "react";
import { api, useApi } from "@/lib/client";
import { WithProductIntro } from "@/components/product-intro";
import { Button, ErrorBanner, Field, FormErrors, Input, Notice } from "@/components/ui";

export default function ForgotPasswordPage() {
  const mail = useApi<{ ready: boolean }>("/api/auth/forgot-password");
  const [step, setStep] = useState<"email" | "code" | "done">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (step === "email") await api("/api/auth/forgot-password", { method: "POST", body: { email } });
      else await api("/api/auth/reset-password", { method: "POST", body: { email, code, password } });
      setStep(step === "email" ? "code" : "done");
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  const back = <p className="text-sm text-ink-2 text-center"><Link href="/login" className="font-semibold underline">Back to log in</Link></p>;

  return (
    <WithProductIntro>
      <div className="w-full max-w-sm space-y-4">
        <h2 className="text-3xl font-light">{step === "done" ? "Password changed" : "Forgot password"}</h2>
        {step === "done" ? (
          <p role="status" className="text-ink-2">Log in with your new password. You were logged out on every device.</p>
        ) : mail.data?.ready === false ? (
          <Notice tone="warn">This site cannot send email yet, so it cannot send you a code. Ask the person who runs it for help.</Notice>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <FormErrors error={error} names={["email", "code", "password"]}>
              {step === "email" ? (
                <>
                  <p className="text-sm text-ink-2">Enter your account’s email. You get a code to set a new password.</p>
                  <Field label="Email" name="email">
                    <Input type="email" autoFocus autoComplete="username" required maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} />
                  </Field>
                </>
              ) : (
                <>
                  <p role="status" className="text-sm text-ink-2">If <strong className="text-ink">{email}</strong> has an account, a code is on its way. It works for 15 minutes. Look in the spam folder too.</p>
                  <Field label="Code from the email" name="code">
                    <Input key="code" autoFocus inputMode="numeric" autoComplete="one-time-code" required maxLength={20} value={code} onChange={(e) => setCode(e.target.value)} />
                  </Field>
                  <Field label="New password" name="password" hint="At least 10 characters.">
                    <Input type="password" autoComplete="new-password" required minLength={10} maxLength={200} value={password} onChange={(e) => setPassword(e.target.value)} />
                  </Field>
                </>
              )}
              <ErrorBanner error={error} />
              <Button type="submit" busy={busy} className="w-full">{step === "email" ? "Send code" : "Set new password"}</Button>
            </FormErrors>
          </form>
        )}
        {step === "code" && (
          <p className="text-sm text-ink-2 text-center">
            No email? <button type="button" className="font-semibold underline" onClick={() => { setStep("email"); setCode(""); setError(null); }}>Send another code</button>
          </p>
        )}
        {back}
      </div>
    </WithProductIntro>
  );
}
