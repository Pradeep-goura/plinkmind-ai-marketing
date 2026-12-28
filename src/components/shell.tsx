"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { BarChart3, Bot, CalendarDays, ChevronDown, CircleCheckBig, Clapperboard, FolderOpen, Image as ImageIcon, LayoutDashboard, ListChecks, LogOut, Megaphone, Menu, Moon, Network, PenLine, Plug, Search, Settings, ShieldCheck, Sun, Target, UserRound, X, Crown } from "lucide-react";
import { api, useApi } from "@/lib/client";
import { Toaster } from "@/components/ui";
import { SETUP_CHANGED, type SetupData } from "@/lib/setup-client";

type Item = { href: string; label: string; icon: typeof Crown };

/** What most people need every day. Everything else is one click away, under More tools. */
const MAIN: Item[] = [
  { href: "/cmo", label: "AI CMO and Ads", icon: Crown },
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/calendar", label: "Content Calendar", icon: CalendarDays },
  { href: "/analytics", label: "Marketing Analytics", icon: BarChart3 },
  { href: "/resources", label: "Shared Resource Library", icon: FolderOpen },
  { href: "/setup", label: "Setup", icon: CircleCheckBig },
  { href: "/settings", label: "Settings", icon: Settings },
];

const MORE: { label: string; items: Item[] }[] = [
  { label: "Create", items: [
    { href: "/content", label: "Content Studio", icon: PenLine },
    { href: "/seo", label: "SEO and Blog Studio", icon: Search },
    { href: "/images", label: "Image and Creative Studio", icon: ImageIcon },
    { href: "/video", label: "Video and Reels Studio", icon: Clapperboard },
  ]},
  { label: "Work with agents", items: [
    { href: "/commander", label: "Marketing Commander", icon: Megaphone },
    { href: "/agents", label: "AI Agents", icon: Bot },
    { href: "/collaboration", label: "Agent Collaboration", icon: Network },
    { href: "/tasks", label: "Task Manager", icon: ListChecks },
    { href: "/campaigns", label: "Campaign Manager", icon: Target },
    { href: "/integrations", label: "Integrations", icon: Plug },
  ]},
];
const MORE_KEY = "pm.moreTools";

const isActive = (href: string, path: string) => (href === "/" ? path === "/" : path.startsWith(href) || (href === "/cmo" && path.startsWith("/ads")));

/** Shown only to the admin. The server refuses the admin API to everyone else whatever the menu shows. */
const ADMIN_ITEM = { href: "/admin", label: "Admin", icon: ShieldCheck };

type Me = { name: string; email: string; isAdmin: boolean; workspace: { name: string; owner: boolean } };

/** Plinkmind's logo and name in the owner's workspace; the workspace's own name everywhere else. */
function Brand({ me }: { me: Me | null }) {
  if (me && !me.workspace.owner) {
    return (
      <Link href="/" className="block px-3 py-1">
        <span className="font-display font-bold text-white leading-tight text-[15px] block truncate">{me.workspace.name}</span>
        <span className="text-[13px] text-rail-text">AI Marketing</span>
      </Link>
    );
  }
  return (
    <Link href="/" className="flex items-center gap-2.5 px-3 py-1">
      {me && (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/logo-white.svg" alt="" className="h-8 w-auto shrink-0" />
        </>
      )}
      <span className="font-display font-bold text-white leading-tight text-[15px]">{me ? <>Plinkmind<br />AI Marketing</> : "AI Marketing"}</span>
    </Link>
  );
}

function Nav({ onNavigate, setup, isAdmin }: { onNavigate?: () => void; setup: SetupData | null; isAdmin: boolean }) {
  const path = usePathname();
  const main = isAdmin ? [...MAIN, ADMIN_ITEM] : MAIN;
  const [open, setOpen] = useState(false);
  // Remembered in this browser. A page inside the group opens it, so the current page is always shown in the menu.
  const inside = MORE.some((g) => g.items.some((i) => isActive(i.href, path)));
  useEffect(() => {
    try {
      setOpen(inside || localStorage.getItem(MORE_KEY) === "1");
    } catch {
      setOpen(inside);
    }
  }, [inside]);
  // Only the steps needed to start are counted, and the count goes away once they are done.
  const needed = setup?.items.filter((i) => i.required) ?? [];
  const doneCount = setup && !setup.requiredDone ? `${needed.filter((i) => i.done).length}/${needed.length}` : null;

  const link = (item: Item) => {
    const active = isActive(item.href, path);
    const Icon = item.icon;
    return (
      <li key={item.href}>
        <Link href={item.href} onClick={onNavigate} aria-current={active ? "page" : undefined} className={`flex items-center gap-2.5 rounded-lg px-3 py-[7px] text-[14px] leading-tight transition-colors ${active ? "bg-ultra-soft text-white font-semibold shadow-[inset_3px_0_0_var(--ultra)]" : "text-rail-text hover:bg-white/5 hover:text-white"}`}>
          <Icon size={16} className="shrink-0" aria-hidden />
          {item.label}
          {item.href === "/setup" && doneCount && (
            <span className="ml-auto text-[12px] font-semibold rounded-full px-1.5 bg-warn-soft text-warn" data-testid="setup-count" aria-label={`${doneCount} done`}>{doneCount}</span>
          )}
        </Link>
      </li>
    );
  };

  return (
    <nav aria-label="Main" className="space-y-4 mt-5">
      <ul>{main.map(link)}</ul>
      <div>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => {
            setOpen(!open);
            try {
              localStorage.setItem(MORE_KEY, open ? "0" : "1");
            } catch { /* Only the memory of it is lost. */ }
          }}
          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-[7px] text-[14px] text-rail-text hover:bg-white/5 hover:text-white"
        >
          <ChevronDown size={16} className={`shrink-0 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden /> More tools
        </button>
        {open && MORE.map((group) => (
          <div key={group.label} className="mt-3">
            <p className="px-3 text-xs font-semibold text-ink-3 uppercase tracking-[0.12em] text-[11px] mb-1">{group.label}</p>
            <ul>{group.items.map(link)}</ul>
          </div>
        ))}
      </div>
    </nav>
  );
}

/** Who is logged in and in which workspace, a link to their profile, and the Log out button. */
function AccountMenu({ me, onNavigate }: { me: Me | null; onNavigate?: () => void }) {
  const path = usePathname();
  return (
    <div className="space-y-1">
      {me && (
        <Link href="/profile" onClick={onNavigate} aria-current={path === "/profile" ? "page" : undefined} title={me.email} data-testid="account" className={`flex items-center gap-2.5 rounded-lg px-3 py-2 leading-tight ${path === "/profile" ? "bg-ultra-soft" : "hover:bg-white/10"}`}>
          <UserRound size={16} className="shrink-0 text-rail-text" aria-hidden />
          <span className="min-w-0">
            <span className="block text-[14px] font-semibold text-white truncate">{me.name}</span>
            {me.workspace.name !== me.name && <span className="block text-[13px] text-rail-text truncate">{me.workspace.name}</span>}
            <span className="block text-[13px] text-rail-text">Profile and password</span>
          </span>
        </Link>
      )}
      <ThemeButton />
      <LogoutButton />
    </div>
  );
}

const THEME_KEY = "pm.theme";

/** Switches between the dark and the light look. This browser remembers it; layout.tsx reads it before drawing. */
function ThemeButton() {
  const [light, setLight] = useState(false);
  useEffect(() => setLight(document.documentElement.dataset.theme === "light"), []);
  const Icon = light ? Moon : Sun;
  return (
    <button
      type="button"
      className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-[14px] text-rail-text hover:bg-white/10 hover:text-white w-full"
      onClick={() => {
        const next = !light;
        if (next) document.documentElement.dataset.theme = "light";
        else delete document.documentElement.dataset.theme;
        setLight(next);
        try {
          localStorage.setItem(THEME_KEY, next ? "light" : "dark");
        } catch { /* Only the memory of it is lost. */ }
      }}
    >
      <Icon size={16} aria-hidden /> {light ? "Dark look" : "Light look"}
    </button>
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
  const meApi = useApi<Me>("/api/auth/me");
  const me = meApi.data;
  const reloadMe = meApi.reload;
  const setupApi = useApi<SetupData>("/api/setup");
  const path = usePathname();
  const reloadSetup = setupApi.reload;
  // The done count follows what was just saved: it is read again on every page change.
  useEffect(() => {
    void reloadSetup();
  }, [path, reloadSetup]);
  useEffect(() => {
    const changed = () => {
      void reloadSetup();
      void reloadMe();
    };
    window.addEventListener(SETUP_CHANGED, changed);
    return () => window.removeEventListener(SETUP_CHANGED, changed);
  }, [reloadSetup, reloadMe]);
  const setup = setupApi.data;
  return (
    <div className="min-h-dvh lg:pl-[248px]">
      <aside className="rail hidden lg:flex fixed inset-y-0 left-0 w-[248px] bg-rail border-r border-line flex-col p-3 overflow-y-auto">
        <Brand me={me} />
        <Nav setup={setup} isAdmin={me?.isAdmin === true} />
        <div className="mt-auto pt-4"><AccountMenu me={me} /></div>
      </aside>
      <div className="rail lg:hidden sticky top-0 z-30 bg-rail flex items-center justify-between px-2 py-2">
        <Brand me={me} />
        <button aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} onClick={() => setOpen(!open)} className="text-white p-2">{open ? <X size={22} /> : <Menu size={22} />}</button>
      </div>
      {open && (
        <div className="rail lg:hidden fixed inset-x-0 top-[56px] bottom-0 z-30 bg-rail p-3 overflow-y-auto">
          <Nav onNavigate={() => setOpen(false)} setup={setup} isAdmin={me?.isAdmin === true} />
          <div className="mt-4"><AccountMenu me={me} onNavigate={() => setOpen(false)} /></div>
        </div>
      )}
      <main className="px-4 sm:px-7 py-5 sm:py-7 max-w-[1320px]">{children}</main>
      <Toaster />
    </div>
  );
}

