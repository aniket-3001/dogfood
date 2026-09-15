"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "../lib/auth-context";
import { Avatar } from "./ui";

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
        <nav className="flex items-center gap-4 text-sm">
          {loading ? null : user ? (
            <>
              <Link href="/teams/mine" className="text-muted hover:text-ink">
                My teams
              </Link>
              <Link
                href={`/users/${user.id}`}
                data-testid="nav-profile-link"
                className="flex items-center gap-2 text-muted hover:text-ink"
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
              <Link href="/login" className="text-ink hover:text-accent">
                Sign in
              </Link>
              <Link
                href="/register"
                className="rounded-md bg-accent px-3 py-1.5 text-white hover:bg-accent-dark"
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
