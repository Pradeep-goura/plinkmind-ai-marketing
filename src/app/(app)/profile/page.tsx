"use client";

// The logged-in person's own account: name, workspace name, password and two-step login.
import { useState } from "react";
import { api, showToast, useApi } from "@/lib/client";
import { SecuritySettings } from "@/components/security-settings";
import { SETUP_CHANGED } from "@/lib/setup-client";
import { Button, ErrorBanner, Field, FormErrors, Input, Loading, PageHeader, Panel } from "@/components/ui";

type Me = { name: string; email: string; isAdmin: boolean; workspace: { name: string; owner: boolean } };

function Details({ me }: { me: Me }) {
  const [name, setName] = useState(me.name);
  const [workspaceName, setWorkspaceName] = useState(me.workspace.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/account/profile", { method: "PUT", body: { name, ...(me.workspace.owner ? {} : { workspaceName }) } });
      // The menu shows these names.
      window.dispatchEvent(new Event(SETUP_CHANGED));
      showToast("Profile saved");
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title="Your details">
      <FormErrors error={error} names={["name", "workspaceName"]}>
        <form onSubmit={save} className="space-y-3">
          <Field label="Name" name="name"><Input autoComplete="name" required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          {!me.workspace.owner && <Field label="Workspace name" name="workspaceName" hint="Shown at the top of the menu."><Input required maxLength={200} value={workspaceName} onChange={(e) => setWorkspaceName(e.target.value)} /></Field>}
          <Field label="Email" hint={me.workspace.owner ? "You log in with this. It is set by ADMIN_EMAIL in the server's settings file." : "You log in with this. It cannot be changed here."}><Input type="email" readOnly value={me.email} className="opacity-70" /></Field>
          <ErrorBanner error={error} />
          <Button type="submit" busy={busy}>Save details</Button>
        </form>
      </FormErrors>
    </Panel>
  );
}

function Password({ email, owner }: { email: string; owner: boolean }) {
  const empty = { password: "", newPassword: "", again: "" };
  const [f, setF] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [mismatch, setMismatch] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (f.newPassword !== f.again) return setMismatch(true);
    setBusy(true);
    try {
      await api("/api/account/password", { body: { password: f.password, newPassword: f.newPassword } });
      setF(empty);
      showToast("Password changed. Other devices are signed out.");
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  const set = (key: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setMismatch(false);
    setF({ ...f, [key]: e.target.value });
  };

  return (
    <Panel title="Change password">
      <FormErrors error={error} names={["password", "newPassword"]}>
        <form onSubmit={save} className="space-y-3">
          {/* Lets a password manager know whose password this is. */}
          <input type="email" autoComplete="username" value={email} readOnly hidden />
          <Field label="Current password" name="password"><Input type="password" autoComplete="current-password" required maxLength={200} value={f.password} onChange={set("password")} /></Field>
          <Field label="New password" name="newPassword" hint="At least 10 characters."><Input type="password" autoComplete="new-password" required maxLength={200} value={f.newPassword} onChange={set("newPassword")} /></Field>
          <Field label="New password again" error={mismatch ? "The two new passwords are not the same." : undefined}><Input type="password" autoComplete="new-password" required maxLength={200} value={f.again} onChange={set("again")} /></Field>
          <ErrorBanner error={error} />
          <Button type="submit" busy={busy}>Change password</Button>
          <p className="text-[13px] text-ink-3">You stay logged in here. Every other device is signed out.{owner ? " If you ever forget it, put a new ADMIN_PASSWORD in the server's settings file and restart the app." : ""}</p>
        </form>
      </FormErrors>
    </Panel>
  );
}

export default function ProfilePage() {
  const { data: me, error, loading, reload } = useApi<Me>("/api/auth/me");
  if (loading && !me) return <Loading />;
  if (!me) return <ErrorBanner error={error} onRetry={reload} />;
  return (
    <>
      <PageHeader title="Profile" description="Your account, password and login security." />
      <div className="grid lg:grid-cols-2 gap-4 items-start">
        <Details me={me} />
        <Password email={me.email} owner={me.workspace.owner} />
        <SecuritySettings />
      </div>
    </>
  );
}
