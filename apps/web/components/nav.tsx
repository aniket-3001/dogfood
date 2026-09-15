"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useAuth } from "../lib/auth-context";
import { Avatar, ThemeToggle } from "./ui";
import { NotificationsBell } from "./notifications-bell";

function NavSearch() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");

  function submit() {
    const trimmed = value.trim();
    setOpen(false);
    setValue("");
    router.push(trimmed ? `/?search=${encodeURIComponent(trimmed)}` : "/");
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        data-testid="nav-search-toggle"
        aria-label="Search events"
        className="rounded-md p-1.5 text-muted hover:bg-surface-alt hover:text-ink"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path strokeLinecap="round" d="M20 20l-3.5-3.5" />
        </svg>
      </button>
    );
  }

  return (
    <input
      autoFocus
      type="search"
      placeholder="Search events…"
      data-testid="nav-search-input"
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => e.key === "Enter" && submit()}
      onBlur={() => setOpen(false)}
      className="w-40 rounded-md border border-line px-2.5 py-1 text-sm"
    />
  );
}

export function Nav() {
  const { user, loading, logout } = useAuth();
  const router = useRouter();

  return (
    <header className="border-b border-line bg-surface">
      <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
        <div className="flex items-center gap-6">
          <Link href="/" className="flex items-center gap-2 font-display text-lg font-bold text-ink">
            <span className="h-2 w-2 rounded-full bg-pulse" aria-hidden="true" />
            HackPulse
          </Link>
          <Link href="/" className="text-sm text-muted hover:text-ink">
            Events
          </Link>
        </div>
        <nav className="flex items-center gap-1 text-sm">
          <NavSearch />
          {user && <NotificationsBell />}
          <ThemeToggle />
          <span className="mx-2 h-5 w-px bg-line" aria-hidden="true" />
          {loading ? null : user ? (
            <>
              <Link href="/teams/mine" className="rounded-md px-2.5 py-1.5 text-muted hover:bg-surface-alt hover:text-ink">
                My teams
              </Link>
              <Link
                href="/certificates/mine"
                className="rounded-md px-2.5 py-1.5 text-muted hover:bg-surface-alt hover:text-ink"
              >
                Certificates
              </Link>
              <Link
                href={`/users/${user.id}`}
                data-testid="nav-profile-link"
                className="ml-1 flex items-center gap-2 rounded-md px-2 py-1 text-muted hover:bg-surface-alt hover:text-ink"
              >
                <Avatar name={user.name} size={22} />
                {user.name}
              </Link>
              <button
                onClick={async () => {
                  await logout();
                  router.push("/");
                  router.refresh();
                }}
                className="rounded-md px-3 py-1.5 text-ink hover:bg-surface-alt"
              >
                Sign out
              </button>
            </>
          ) : (
            <>
              <Link href="/login" className="rounded-md px-2.5 py-1.5 text-ink hover:bg-surface-alt">
                Sign in
              </Link>
              <Link
                href="/register"
                className="ml-1 rounded-md bg-accent px-3 py-1.5 text-white hover:bg-accent-dark"
              >
                Register
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
