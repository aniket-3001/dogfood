"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import type { Event, Prize, Submission } from "@hackpulse/shared";
import { api, ApiError } from "../../../lib/api";
import { useAuth } from "../../../lib/auth-context";

export default function EventPage() {
  const { eventId } = useParams<{ eventId: string }>();
  const { user } = useAuth();
  const [event, setEvent] = useState<Event | null>(null);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [prizes, setPrizes] = useState<Prize[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<Event>(`/events/${eventId}`)
      .then(setEvent)
      .catch((e) => setError(e instanceof ApiError ? e.message : "Failed to load event"));
    api
      .get<{ items: Submission[] }>(`/events/${eventId}/gallery`)
      .then((r) => setSubmissions(r.items))
      .catch(() => {
        /* gallery may be private — the event detail error, if any, already covers it */
      });
    api
      .get<Prize[]>(`/events/${eventId}/prizes`)
      .then(setPrizes)
      .catch(() => {});
  }, [eventId]);

  const role = user?.eventRoles.find((r) => r.eventId === eventId)?.role;
  const isOrganizer = user?.isAdmin || role === "organizer";
  const isJudge = role === "judge";

  if (error) return <p className="text-sm text-red-600">{error}</p>;
  if (!event) return <p className="text-sm text-gray-500">Loading…</p>;

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{event.name}</h1>
          <p className="mt-1 max-w-2xl text-sm text-gray-500">{event.description}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {event.votingMode !== "disabled" && (
            <Link
              href={`/events/${eventId}/vote`}
              className="rounded-md border border-gray-300 px-3 py-1.5 text-sm hover:bg-gray-50"
            >
              Vote
            </Link>
          )}
          <Link
            href={`/events/${eventId}/results`}
            className="rounded-md border border-gray-300 px-3 py-1.5 text-sm hover:bg-gray-50"
          >
            Results
          </Link>
          {user && !isOrganizer && !isJudge && (
            <>
              <Link
                href={`/events/${eventId}/team`}
                className="rounded-md border border-gray-300 px-3 py-1.5 text-sm hover:bg-gray-50"
              >
                My team
              </Link>
              <Link
                href={`/events/${eventId}/submit`}
                className="rounded-md bg-accent px-3 py-1.5 text-sm text-white hover:bg-accent-dark"
              >
                Submit a project
              </Link>
            </>
          )}
          {isJudge && (
            <Link
              href={`/events/${eventId}/judge`}
              className="rounded-md bg-accent px-3 py-1.5 text-sm text-white hover:bg-accent-dark"
            >
              Judging queue
            </Link>
          )}
          {isOrganizer && (
            <Link
              href={`/events/${eventId}/organizer`}
              className="rounded-md bg-accent px-3 py-1.5 text-sm text-white hover:bg-accent-dark"
            >
              Organizer dashboard
            </Link>
          )}
        </div>
      </div>

      {prizes.length > 0 && (
        <div className="mt-8">
          <h2 className="text-lg font-semibold text-gray-900">Prizes</h2>
          <ul className="mt-2 space-y-1 text-sm text-gray-600">
            {prizes.map((p) => (
              <li key={p.id}>
                <span className="font-medium text-gray-800">{p.name}</span>
                {p.description ? ` — ${p.description}` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}

      <h2 className="mt-8 text-lg font-semibold text-gray-900">Gallery</h2>
      {submissions.length === 0 ? (
        <p className="mt-2 text-sm text-gray-500">No public submissions yet.</p>
      ) : (
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {submissions.map((s) => (
            <div key={s.id} className="rounded-lg border border-gray-200 bg-white p-4">
              <Link href={`/submissions/${s.id}`}>
                <h3 className="font-semibold text-gray-900 hover:text-accent">{s.name}</h3>
              </Link>
              <p className="mt-1 text-sm text-gray-500">{s.tagline}</p>
              <div className="mt-2 flex flex-wrap gap-1">
                {s.techTags.map((t) => (
                  <span key={t} className="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-600">
                    {t}
                  </span>
                ))}
              </div>
              <div className="mt-3 flex gap-3">
                <Link href={`/submissions/${s.id}`} className="text-sm text-accent hover:underline">
                  Details & comments →
                </Link>
                {s.liveUrl && (
                  <a
                    href={s.liveUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-sm text-gray-500 hover:underline"
                  >
                    Live demo
                  </a>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
