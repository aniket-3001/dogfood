"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { Event } from "@hackpulse/shared";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth-context";
import { useTheme } from "../lib/theme-context";
import { CountdownChip, StatusBadge } from "../components/ui";

interface InstanceStats {
  eventCount: number;
  submissionCount: number;
  judgeCount: number;
}

interface EventListItem extends Event {
  submissionCount: number;
  prizeNames: string[];
  createdAt: string;
}

const FEATURES = [
  {
    title: "Weighted, organizer-configurable rubrics",
    body: "Define per-criterion weights for each track or the whole event — not a single fixed rubric everyone shares. The math is enforced server-side, not just in the form.",
  },
  {
    title: "Cross-judge normalization",
    body: "A z-score correction runs automatically so one harsh or lenient judge doesn't skew the ranking. Raw and normalized scores are both kept, always.",
  },
  {
    title: "A tamper-evident audit log",
    body: "Every sensitive action is hash-chained to the one before it. An organizer can verify the whole chain independently, not just trust that nothing was edited.",
  },
  {
    title: "Signed, verifiable certificates",
    body: "Judge-participation records are Ed25519-signed and publicly verifiable — anyone can confirm one is genuine without an account or asking the organizer.",
  },
];

// This is the marketing landing page — the actual events browser lives
// at /events (linked from the nav and both CTAs below). Kept separate on
// purpose: a first-time visitor and a returning participant want
// different things from "/", and cramming both onto one page was making
// neither work well.
export default function HomePage() {
  const { user } = useAuth();
  const { theme } = useTheme();
  const [stats, setStats] = useState<InstanceStats | null>(null);
  const [activeEvents, setActiveEvents] = useState<EventListItem[] | null>(null);

  useEffect(() => {
    api
      .get<InstanceStats>("/events/stats")
      .then(setStats)
      .catch(() => {});
    api
      .get<{ items: EventListItem[] }>("/events?phase=active&limit=3")
      .then((r) => setActiveEvents(r.items))
      .catch(() => {});
  }, []);

  return (
    <div>
      {/* Hero — a handful of decorative accents built from the app's own
          brand shapes (the nav dot, simple rings/squares in the existing
          palette), not stock illustration or generic clipart. Hidden
          below sm: at hero-text width they'd sit on top of the copy
          instead of around it. */}
      <section className="relative overflow-hidden py-10 text-center sm:py-16">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-[8%] top-6 hidden h-10 w-10 rounded-full border-2 border-accent-soft sm:block"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-[12%] top-14 hidden h-4 w-4 rounded-full bg-pulse-soft sm:block"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-8 left-[15%] hidden h-6 w-6 rotate-12 rounded-md border-2 border-line sm:block"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-4 right-[10%] hidden h-14 w-14 rounded-full border-2 border-accent-soft sm:block"
        />
        <h1 className="relative mx-auto max-w-2xl font-display text-3xl font-extrabold leading-tight text-ink sm:text-4xl">
          Run a hackathon end to end, with judging you can actually trust.
        </h1>
        <p className="relative mx-auto mt-4 max-w-xl text-sm text-muted sm:text-base">
          Registration, teams, submissions, weighted judging, cross-judge normalization, and
          signed certificates — one self-hosted product, not a gallery bolted onto a scoring
          spreadsheet.
        </p>
        <div className="relative mt-7 flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/events"
            className="rounded-md bg-accent px-5 py-2.5 text-sm font-medium text-white hover:bg-accent-dark"
          >
            Browse events
          </Link>
          <Link
            href={user ? "/events/new" : "/register"}
            className="rounded-md border border-line px-5 py-2.5 text-sm font-medium text-ink hover:bg-surface-alt"
          >
            Host an event
          </Link>
        </div>
      </section>

      {/* Real, live stats — not aspirational numbers */}
      {stats && (stats.eventCount > 0 || stats.submissionCount > 0) && (
        <section
          data-testid="instance-stats"
          className="grid grid-cols-3 gap-4 border-y border-line py-8 text-center"
        >
          <div>
            <div className="font-mono text-3xl font-bold text-ink sm:text-4xl">{stats.eventCount}</div>
            <div className="mt-1 text-xs uppercase tracking-wide text-muted">
              Event{stats.eventCount === 1 ? "" : "s"} hosted
            </div>
          </div>
          <div>
            <div className="font-mono text-3xl font-bold text-ink sm:text-4xl">{stats.submissionCount}</div>
            <div className="mt-1 text-xs uppercase tracking-wide text-muted">Submissions</div>
          </div>
          <div>
            <div className="font-mono text-3xl font-bold text-ink sm:text-4xl">{stats.judgeCount}</div>
            <div className="mt-1 text-xs uppercase tracking-wide text-muted">
              Judge{stats.judgeCount === 1 ? "" : "s"}
            </div>
          </div>
        </section>
      )}

      {/* What actually makes this different, stated plainly */}
      <section className="py-12">
        <h2 className="text-center font-display text-xl font-bold text-ink">What you get</h2>
        <div className="mt-8 grid gap-6 sm:grid-cols-2">
          {FEATURES.map((f) => (
            <div key={f.title} className="rounded-xl border border-line bg-surface p-5">
              <h3 className="font-display text-base font-bold text-ink">{f.title}</h3>
              <p className="mt-2 text-sm text-muted">{f.body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Real product screenshots, not stock illustration */}
      <section className="py-12">
        <h2 className="text-center font-display text-xl font-bold text-ink">
          Built for organizers, judges, and participants
        </h2>
        <div className="mt-8 grid gap-6 sm:grid-cols-3">
          {[
            { base: "dashboard", label: "Organizer dashboard" },
            { base: "gallery", label: "Public gallery" },
            { base: "scoring", label: "Judge scoring" },
          ].map((shot) => (
            <div key={shot.base} className="overflow-hidden rounded-xl border border-line bg-surface shadow-sm">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={`/screenshots/${shot.base}-${theme}.png`}
                alt={shot.label}
                className="w-full border-b border-line"
              />
              <p className="p-3 text-center text-sm font-medium text-ink">{shot.label}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Active events preview, feeding into the full browser */}
      {activeEvents && activeEvents.length > 0 && (
        <section className="py-12">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-xl font-bold text-ink">Happening now</h2>
            <Link href="/events" className="text-sm text-accent hover:underline">
              View all →
            </Link>
          </div>
          <div className="mt-6 grid gap-4 sm:grid-cols-3">
            {activeEvents.map((event) => (
              <Link
                key={event.id}
                href={`/events/${event.id}`}
                className="overflow-hidden rounded-xl border border-line bg-surface shadow-sm transition hover:-translate-y-0.5 hover:border-accent hover:shadow-md"
              >
                {event.bannerImageUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={event.bannerImageUrl} alt="" className="h-28 w-full border-b border-line object-cover" />
                )}
                <div className="p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={event.status} />
                  {event.status === "submissions_open" && <CountdownChip deadline={event.submissionCloseAt} />}
                </div>
                <h3 className="mt-3 font-display text-base font-bold text-ink">{event.name}</h3>
                <p className="mt-1 line-clamp-2 text-sm text-muted">{event.description}</p>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
