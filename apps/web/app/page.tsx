"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { Event } from "@hackpulse/shared";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth-context";
import { CountdownChip, StatusBadge } from "../components/ui";

export default function HomePage() {
  const { user } = useAuth();
  const [events, setEvents] = useState<Event[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<{ items: Event[]; nextCursor: string | null }>("/events")
      .then((r) => setEvents(r.items))
      .catch((e) => setError(e.message));
  }, []);

  return (
    <div>
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-ink">Events</h1>
          <p className="mt-1 text-sm text-muted">
            Browse hackathons running on this instance. Submissions, judging, and results are all
            driven through the same API this page calls.
          </p>
        </div>
        {user && (
          <Link
            href="/events/new"
            className="shrink-0 rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-dark"
          >
            Create event
          </Link>
        )}
      </div>

      {error && <p className="mt-6 text-sm text-danger">{error}</p>}

      {events === null && !error && <p className="mt-6 text-sm text-muted">Loading…</p>}

      {events?.length === 0 && <p className="mt-6 text-sm text-muted">No public events yet.</p>}

      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        {events?.map((event) => (
          <Link
            key={event.id}
            href={`/events/${event.id}`}
            className="group relative overflow-hidden rounded-xl border border-line bg-surface p-4 shadow-sm transition hover:-translate-y-0.5 hover:border-accent hover:shadow-md"
          >
            <span className="absolute inset-y-0 left-0 w-1 bg-pulse opacity-0 transition group-hover:opacity-100" />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <StatusBadge status={event.status} />
              {event.status === "submissions_open" && <CountdownChip deadline={event.submissionCloseAt} />}
            </div>
            <h2 className="mt-3 font-display text-lg font-bold text-ink">{event.name}</h2>
            <p className="mt-1 line-clamp-2 text-sm text-muted">{event.description}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}
