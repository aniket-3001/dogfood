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
        <Link href="/" className="flex items-center gap-2 font-display text-lg font-bold text-ink">
          <span className="h-2 w-2 rounded-full bg-pulse" aria-hidden="true" />
          HackPulse
        </Link>
        <nav className="flex items-center gap-4 text-sm">
          {loading ? null : user ? (
            <>
              <span className="flex items-center gap-2 text-muted">
                <Avatar name={user.name} size={22} />
                {user.name}
              </span>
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
