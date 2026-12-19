"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { BarChart3, Bot, CalendarDays, Clapperboard, FolderOpen, Image as ImageIcon, LayoutDashboard, ListChecks, LogOut, Megaphone, Menu, Network, PenLine, Plug, Search, Settings, Target, X, Crown } from "lucide-react";
import { api, useApi } from "@/lib/client";

const GROUPS = [
  { label: "Command", items: [
    { href: "/cmo", label: "AI CMO and Ads", icon: Crown },
    { href: "/", label: "Dashboard", icon: LayoutDashboard },
    { href: "/commander", label: "Marketing Commander", icon: Megaphone },
    { href: "/agents", label: "AI Agents", icon: Bot },
    { href: "/collaboration", label: "Agent Collaboration", icon: Network },
    { href: "/tasks", label: "Task Manager", icon: ListChecks },
  ]},
  { label: "Create", items: [
    { href: "/content", label: "Content Studio", icon: PenLine },
    { href: "/seo", label: "SEO and Blog Studio", icon: Search },
    { href: "/images", label: "Image and Creative Studio", icon: ImageIcon },
    { href: "/video", label: "Video and Reels Studio", icon: Clapperboard },
  ]},
  { label: "Plan", items: [
    { href: "/campaigns", label: "Campaign Manager", icon: Target },
    { href: "/calendar", label: "Content Calendar", icon: CalendarDays },
  ]},
  { label: "Know", items: [
    { href: "/resources", label: "Shared Resource Library", icon: FolderOpen },
    { href: "/analytics", label: "Marketing Analytics", icon: BarChart3 },
  ]},
  { label: "System", items: [
    { href: "/integrations", label: "Integrations", icon: Plug },
    { href: "/settings", label: "Settings", icon: Settings },
  ]},
];

function Brand() {
  return (
    <Link href="/" className="flex items-center gap-2.5 px-3 py-1">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/logo-white.svg" alt="" className="h-8 w-auto shrink-0" />
      <span className="font-display font-bold text-white leading-tight text-[15px]">Plinkmind<br />AI Marketing</span>
    </Link>
  );
}

function Nav({ onNavigate }: { onNavigate?: () => void }) {
  const path = usePathname();
  return (
    <nav aria-label="Main" className="space-y-4 mt-5">
      {GROUPS.map((group) => (
        <div key={group.label}>
          <p className="px-3 text-xs font-semibold text-ink-3 uppercase tracking-[0.12em] text-[11px] mb-1">{group.label}</p>
          <ul>
            {group.items.map((item) => {
              const active = item.href === "/" ? path === "/" : path.startsWith(item.href) || (item.href === "/cmo" && path.startsWith("/ads"));
              const Icon = item.icon;
              return (
                <li key={item.href}>
                  <Link href={item.href} onClick={onNavigate} aria-current={active ? "page" : undefined} className={`flex items-center gap-2.5 rounded-lg px-3 py-[7px] text-[14px] leading-tight transition-colors ${active ? "bg-ultra-soft text-white font-semibold shadow-[inset_3px_0_0_var(--ultra)]" : "text-rail-text hover:bg-white/5 hover:text-white"}`}>
                    <Icon size={16} className="shrink-0" aria-hidden />
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

type Me = { name: string; email: string; isAdmin: boolean; workspace: { name: string; owner: boolean } };

/** Who is logged in and in which workspace, with the Log out button. */
function AccountMenu() {
  const me = useApi<Me>("/api/auth/me");
  return (
    <div className="space-y-1">
      {me.data && (
        <div className="px-3 py-1 leading-tight" data-testid="account">
          <p className="text-[14px] font-semibold text-white truncate" title={me.data.email}>{me.data.name}</p>
          <p className="text-[13px] text-rail-text truncate">{me.data.workspace.name}</p>
        </div>
      )}
      <LogoutButton />
    </div>
  );
}

function LogoutButton() {
  return (
    <button
      className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-[14px] text-rail-text hover:bg-white/10 hover:text-white w-full"
      onClick={async () => {
        await api("/api/auth/logout", { method: "POST" }).catch(() => {});
        window.location.href = "/login";
      }}
    >
      <LogOut size={16} aria-hidden /> Log out
    </button>
  );
}

export function Shell({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="min-h-dvh lg:pl-[248px]">
      <aside className="rail hidden lg:flex fixed inset-y-0 left-0 w-[248px] bg-rail border-r border-line flex-col p-3 overflow-y-auto">
        <Brand />
        <Nav />
        <div className="mt-auto pt-4"><AccountMenu /></div>
      </aside>
      <div className="rail lg:hidden sticky top-0 z-30 bg-rail flex items-center justify-between px-2 py-2">
        <Brand />
        <button aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} onClick={() => setOpen(!open)} className="text-white p-2">{open ? <X size={22} /> : <Menu size={22} />}</button>
      </div>
      {open && (
        <div className="rail lg:hidden fixed inset-x-0 top-[56px] bottom-0 z-30 bg-rail p-3 overflow-y-auto">
          <Nav onNavigate={() => setOpen(false)} />
          <div className="mt-4"><AccountMenu /></div>
        </div>
      )}
      <main className="px-4 sm:px-7 py-5 sm:py-7 max-w-[1320px]">{children}</main>
    </div>
  );
}

