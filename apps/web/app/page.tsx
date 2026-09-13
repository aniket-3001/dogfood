"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { Event } from "@hackpulse/shared";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth-context";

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
          <h1 className="text-2xl font-bold text-gray-900">Events</h1>
          <p className="mt-1 text-sm text-gray-500">
            Browse hackathons running on this instance. Submissions, judging, and results are all
            driven through the same API this page calls.
          </p>
        </div>
        {user && (
          <Link
            href="/events/new"
            className="shrink-0 rounded-md bg-accent px-3 py-1.5 text-sm text-white hover:bg-accent-dark"
          >
            Create event
          </Link>
        )}
      </div>

      {error && <p className="mt-6 text-sm text-red-600">{error}</p>}

      {events === null && !error && <p className="mt-6 text-sm text-gray-500">Loading…</p>}

      {events?.length === 0 && (
        <p className="mt-6 text-sm text-gray-500">No public events yet.</p>
      )}

      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        {events?.map((event) => (
          <Link
            key={event.id}
            href={`/events/${event.id}`}
            className="rounded-lg border border-gray-200 bg-white p-4 hover:border-accent hover:shadow-sm"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-gray-900">{event.name}</h2>
              <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-600">
                {event.status.replace("_", " ")}
              </span>
            </div>
            <p className="mt-1 text-sm text-gray-500">{event.description}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}
