"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { Event } from "@hackpulse/shared";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth-context";
import { CountdownChip, StatusBadge } from "../components/ui";

interface QueueEntry {
  assignment: { id: string; status: string };
}

interface PendingJudging {
  eventId: string;
  eventName: string;
  pendingCount: number;
}

export default function HomePage() {
  const { user } = useAuth();
  const [phase, setPhase] = useState<"active" | "past">("active");
  const [events, setEvents] = useState<Event[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingJudging, setPendingJudging] = useState<PendingJudging[]>([]);

  useEffect(() => {
    setEvents(null);
    setError(null);
    api
      .get<{ items: Event[]; nextCursor: string | null }>(`/events?phase=${phase}`)
      .then((r) => setEvents(r.items))
      .catch((e) => setError(e.message));
  }, [phase]);

  // Found requested live: a judge with unscored work had no way to find
  // out short of remembering to open each event's queue themselves.
  // Fetched per-event (not from a bulk endpoint — none exists, and a
  // judge is realistically on a small number of events at once) directly
  // by id from user.eventRoles rather than the public /events list, since
  // a judge can be assigned on an event that hasn't reached a publicly
  // listed status yet.
  useEffect(() => {
    const judgeEventIds = (user?.eventRoles ?? [])
      .filter((r) => r.role === "judge")
      .map((r) => r.eventId);
    if (judgeEventIds.length === 0) {
      setPendingJudging([]);
      return;
    }
    let cancelled = false;
    Promise.all(
      judgeEventIds.map(async (eventId) => {
        const [event, queue] = await Promise.all([
          api.get<Event>(`/events/${eventId}`).catch(() => null),
          api.get<QueueEntry[]>(`/events/${eventId}/judging/queue`).catch(() => []),
        ]);
        const pendingCount = queue.filter((q) => q.assignment.status !== "completed").length;
        return event && pendingCount > 0 ? { eventId, eventName: event.name, pendingCount } : null;
      }),
    ).then((results) => {
      if (!cancelled) setPendingJudging(results.filter((r): r is PendingJudging => r !== null));
    });
    return () => {
      cancelled = true;
    };
  }, [user]);

  return (
    <div>
      {pendingJudging.length > 0 && (
        <div data-testid="pending-judging-banner" className="mb-6 space-y-2">
          {pendingJudging.map((p) => (
            <Link
              key={p.eventId}
              href={`/events/${p.eventId}/judge`}
              className="flex items-center justify-between gap-3 rounded-lg border border-pulse/30 bg-pulse-soft px-4 py-3 text-sm hover:border-pulse"
            >
              <span className="text-ink">
                <strong>{p.pendingCount}</strong> submission{p.pendingCount === 1 ? "" : "s"} waiting for your
                review in <strong>{p.eventName}</strong>
              </span>
              <span className="shrink-0 font-medium text-pulse">Score now →</span>
            </Link>
          ))}
        </div>
      )}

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

      <div className="mt-6 flex gap-1 border-b border-line" data-testid="event-phase-tabs">
        {(["active", "past"] as const).map((p) => (
          <button
            key={p}
            type="button"
            data-testid={`event-phase-${p}`}
            onClick={() => setPhase(p)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium capitalize ${
              phase === p ? "border-accent text-accent-dark" : "border-transparent text-muted hover:text-ink"
            }`}
          >
            {p}
          </button>
        ))}
      </div>

      {error && <p className="mt-6 text-sm text-danger">{error}</p>}

      {events === null && !error && <p className="mt-6 text-sm text-muted">Loading…</p>}

      {events?.length === 0 && (
        <p className="mt-6 text-sm text-muted">
          {phase === "active" ? "No active events right now." : "No past events yet."}
        </p>
      )}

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
