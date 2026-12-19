"use client";

import { useState } from "react";
import { api, useApi } from "@/lib/client";
import { Button, ErrorBanner, Loading, Notice, PageHeader, Panel } from "@/components/ui";

type AdminWorkspace = {
  id: string;
  name: string;
  userId: string;
  ownerName: string;
  ownerEmail: string;
  isOwner: boolean;
  createdAt: string;
  lastActiveAt: string;
  status: "active" | "disabled";
  storageBytes: number;
};
type AdminData = { signupOpen: boolean; workspaces: AdminWorkspace[] };

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });

export default function AdminPage() {
  const { data, error, loading, reload } = useApi<AdminData>("/api/admin");
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [reset, setReset] = useState<{ email: string; password: string } | null>(null);

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  if (!data) return null;

  async function run(key: string, fn: () => Promise<void>) {
    setBusy(key);
    setActionError(null);
    try {
      await fn();
      await reload();
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(null);
    }
  }

  const toggleSignup = () => run("signup", async () => {
    await api("/api/admin", { method: "PATCH", body: { signupOpen: !data.signupOpen } });
  });

  const resetPassword = (w: AdminWorkspace) => {
    if (!window.confirm(`Reset the password for ${w.ownerEmail}? They will be logged out everywhere.`)) return;
    void run(`reset:${w.userId}`, async () => {
      const res = await api<{ temporaryPassword: string }>(`/api/admin/${w.userId}/reset-password`, { method: "POST" });
      setReset({ email: w.ownerEmail, password: res.temporaryPassword });
    });
  };

  const setStatus = (w: AdminWorkspace, action: "disable" | "enable") => {
    if (action === "disable" && !window.confirm(`Turn off "${w.name}"? ${w.ownerEmail} will be logged out and its scheduled work stops.`)) return;
    void run(`${action}:${w.userId}`, async () => {
      await api(`/api/admin/${w.userId}/${action}`, { method: "POST" });
    });
  };

  return (
    <>
      <PageHeader title="Admin" description="Open or close sign-up, and look after the workspaces on this server." />
      {actionError ? <div className="mb-4"><ErrorBanner error={actionError} /></div> : null}
      {reset && (
        <div className="mb-4">
          <Notice tone="good">
            New temporary password for <strong>{reset.email}</strong>: <code className="font-mono select-all" data-testid="temporary-password">{reset.password}</code>. It is shown only once. Send it to them privately.
            <button className="ml-2 font-semibold underline" onClick={() => setReset(null)}>Hide</button>
          </Notice>
        </div>
      )}
      <div className="space-y-4">
        <Panel title="Sign-up">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-ink-2" data-testid="signup-state">
              {data.signupOpen ? "Sign-up is open: anyone with the link can create an account." : "Sign-up is closed: nobody new can create an account."}
            </p>
            <Button variant={data.signupOpen ? "secondary" : "primary"} busy={busy === "signup"} onClick={toggleSignup}>
              {data.signupOpen ? "Close sign-up" : "Open sign-up"}
            </Button>
          </div>
        </Panel>
        <Panel title={`Workspaces (${data.workspaces.length})`} flush>
          <div className="overflow-x-auto border-t border-line">
            <table className="w-full text-sm">
              <thead className="text-left text-ink-3 text-[12px] uppercase tracking-wide">
                <tr>
                  <th className="px-4 py-2 font-semibold">Workspace</th>
                  <th className="px-4 py-2 font-semibold">Owner</th>
                  <th className="px-4 py-2 font-semibold">Created</th>
                  <th className="px-4 py-2 font-semibold">Last active</th>
                  <th className="px-4 py-2 font-semibold">Storage</th>
                  <th className="px-4 py-2 font-semibold">Status</th>
                  <th className="px-4 py-2 font-semibold"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.workspaces.map((w) => (
                  <tr key={w.id} data-testid={`workspace-${w.id}`}>
                    <td className="px-4 py-2.5 font-medium">{w.name}{w.isOwner && <span className="text-ink-3 font-normal"> (yours)</span>}</td>
                    <td className="px-4 py-2.5"><span className="block">{w.ownerName}</span><span className="text-ink-3">{w.ownerEmail}</span></td>
                    <td className="px-4 py-2.5 whitespace-nowrap">{day(w.createdAt)}</td>
                    <td className="px-4 py-2.5 whitespace-nowrap">{day(w.lastActiveAt)}</td>
                    <td className="px-4 py-2.5 whitespace-nowrap">{size(w.storageBytes)}</td>
                    <td className="px-4 py-2.5">{w.status === "active" ? <span className="text-good">On</span> : <span className="text-bad">Turned off</span>}</td>
                    <td className="px-4 py-2.5">
                      {!w.isOwner && (
                        <div className="flex gap-2 justify-end whitespace-nowrap">
                          <Button small variant="secondary" busy={busy === `reset:${w.userId}`} onClick={() => resetPassword(w)}>Reset password</Button>
                          {w.status === "active" ? (
                            <Button small variant="danger" busy={busy === `disable:${w.userId}`} onClick={() => setStatus(w, "disable")}>Turn off</Button>
                          ) : (
                            <Button small variant="secondary" busy={busy === `enable:${w.userId}`} onClick={() => setStatus(w, "enable")}>Turn on</Button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
    </>
  );
}
