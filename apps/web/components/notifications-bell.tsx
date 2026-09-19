"use client";

import type { Event, MyEventInvite, Submission } from "@hackpulse/shared";
import Link from "next/link";
import { useEffect, useState } from "react";

import { api } from "../lib/api";
import { useAuth } from "../lib/auth-context";

interface QueueEntry {
  assignment: { id: string; status: string };
}
interface RankingRow {
  submissionId: string;
  rank: number;
}
interface ResultsResponse {
  rubricResults: { rubricName: string; rankings: RankingRow[] }[];
  pairwiseResults: { trackName: string; rankings: RankingRow[] }[];
}

interface PendingItem {
  kind: "judging";
  eventId: string;
  eventName: string;
  count: number;
}
interface WinItem {
  kind: "win";
  eventId: string;
  eventName: string;
  wonIn: string[];
}
interface InviteItem {
  kind: "invite";
  inviteId: string;
  eventId: string;
  eventName: string;
  role: "judge" | "organizer";
  trackNames: string[];
  invitedByName: string;
}
type NotificationItem = PendingItem | WinItem | InviteItem;

// Consolidates two signals that used to live as page-specific banners
// (the homepage's "pending judging" card, the event page's "you won"
// banner) into one place reachable from every page — same data, same
// endpoints, just no longer dependent on being on the right page to see
// it. Nothing here is a new backend capability.
export function NotificationsBell() {
  const { user } = useAuth();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [open, setOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  // Found live: a judge scored their last pending submission, but the bell
  // kept saying "1 submission waiting" — this only ever fetched once, on
  // mount, keyed off the user object's identity. Nothing after that (not
  // scoring, not navigating, not even reopening the dropdown) triggered a
  // re-fetch, so the count could go stale for the rest of the session.
  // Re-fetching on an interval, and whenever the dropdown is opened, keeps
  // it honest without needing every action that could affect it (scoring,
  // results publishing, ...) to know about the bell and push an update.
  useEffect(() => {
    if (!user) {
      return;
    }
    const id = setInterval(() => setRefreshKey((k) => k + 1), 30_000);
    return () => clearInterval(id);
  }, [user]);

  useEffect(() => {
    if (open) {
      setRefreshKey((k) => k + 1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!user) {
      setItems([]);
      return;
    }
    let cancelled = false;

    async function load() {
      const judgeEventIds = user!.eventRoles
        .filter((r) => r.role === "judge")
        .map((r) => r.eventId);
      const pendingPromise = Promise.all(
        judgeEventIds.map(async (eventId) => {
          const [event, queue] = await Promise.all([
            api.get<Event>(`/events/${eventId}`).catch(() => null),
            api.get<QueueEntry[]>(`/events/${eventId}/judging/queue`).catch(() => []),
          ]);
          const count = queue.filter((q) => q.assignment.status !== "completed").length;
          return event && count > 0
            ? ({ kind: "judging", eventId, eventName: event.name, count } as PendingItem)
            : null;
        }),
      );

      const minePromise = api
        .get<{ items: Event[] }>("/events?phase=mine&limit=100")
        .then((r) => r.items.filter((e) => e.status === "results_published"))
        .catch(() => [] as Event[]);

      const invitesPromise = api.get<MyEventInvite[]>("/users/me/event-invites").catch(() => []);

      const [pendingResults, publishedMine, invites] = await Promise.all([
        pendingPromise,
        minePromise,
        invitesPromise,
      ]);

      const winResults = await Promise.all(
        publishedMine.map(async (event) => {
          const mine = await api
            .get<Submission[]>(`/events/${event.id}/submissions/mine`)
            .catch(() => []);
          if (mine.length === 0) {
            return null;
          }
          const results = await api
            .get<ResultsResponse>(`/events/${event.id}/results`)
            .catch(() => null);
          if (!results) {
            return null;
          }
          const mineIds = new Set(mine.map((s) => s.id));
          const wonIn = [
            ...results.rubricResults
              .filter((r) =>
                r.rankings.some((row) => row.rank === 1 && mineIds.has(row.submissionId)),
              )
              .map((r) => r.rubricName),
            ...results.pairwiseResults
              .filter((p) =>
                p.rankings.some((row) => row.rank === 1 && mineIds.has(row.submissionId)),
              )
              .map((p) => p.trackName),
          ];
          return wonIn.length > 0
            ? ({ kind: "win", eventId: event.id, eventName: event.name, wonIn } as WinItem)
            : null;
        }),
      );

      if (!cancelled) {
        setItems([
          ...invites.map((inv): InviteItem => ({
            kind: "invite",
            inviteId: inv.id,
            eventId: inv.eventId,
            eventName: inv.eventName,
            role: inv.role,
            trackNames: inv.trackNames,
            invitedByName: inv.invitedByName,
          })),
          ...pendingResults.filter((r): r is PendingItem => r !== null),
          ...winResults.filter((r): r is WinItem => r !== null),
        ]);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
    // refreshKey is a deliberate re-fetch trigger (interval tick, dropdown
    // opened), not itself part of the query — see the effects above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, refreshKey]);

  // Optimistic removal is what makes an invite "disappear... whenever
  // the judge selects an option" immediately, rather than waiting for the
  // next 30s poll or dropdown reopen. If the request actually failed, the
  // next refresh cycle re-adds it — the bell isn't the system of record.
  async function respondToInvite(
    inviteId: string,
    eventId: string,
    role: "judge" | "organizer",
    action: "accept" | "decline",
  ) {
    setItems((prev) => prev.filter((i) => !(i.kind === "invite" && i.inviteId === inviteId)));
    const segment = role === "judge" ? "judge-invites" : "organizer-invites";
    try {
      await api.post(`/events/${eventId}/${segment}/${inviteId}/${action}`);
    } catch {
      setRefreshKey((k) => k + 1);
    }
  }

  if (!user) {
    return null;
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        data-testid="notifications-bell"
        aria-label="Notifications"
        className="relative rounded-md p-1.5 text-muted hover:bg-surface-alt hover:text-ink"
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          aria-hidden="true"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"
          />
          <path strokeLinecap="round" d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
        {items.length > 0 && (
          <span
            data-testid="notifications-count"
            className="absolute -right-0.5 -top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-pulse font-mono text-[10px] font-semibold text-white"
          >
            {items.length}
          </span>
        )}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div
            data-testid="notifications-dropdown"
            className="absolute right-0 z-50 mt-2 w-80 rounded-lg border border-line bg-surface p-2 shadow-lg motion-safe:animate-[dropdown-in_150ms_ease-out]"
          >
            {items.length === 0 ? (
              <p className="p-3 text-xs leading-normal text-muted">Nothing new.</p>
            ) : (
              items.map((item) => {
                if (item.kind === "invite") {
                  return (
                    <div
                      key={`invite-${item.inviteId}`}
                      className="rounded-md p-2.5 text-sm leading-relaxed"
                    >
                      <p>
                        <strong>{item.invitedByName}</strong>{" "}
                        {item.role === "judge"
                          ? "invited you to judge"
                          : "invited you to co-organize"}{" "}
                        <strong>{item.eventName}</strong>
                        {item.trackNames.length > 0 && <> ({item.trackNames.join(", ")})</>}
                      </p>
                      <div className="mt-2 flex gap-2">
                        <button
                          type="button"
                          data-testid={`invite-accept-${item.inviteId}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            respondToInvite(item.inviteId, item.eventId, item.role, "accept");
                          }}
                          className="rounded-md bg-accent px-3 py-1 text-xs font-medium text-white hover:bg-accent-dark"
                        >
                          Accept
                        </button>
                        <button
                          type="button"
                          data-testid={`invite-decline-${item.inviteId}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            respondToInvite(item.inviteId, item.eventId, item.role, "decline");
                          }}
                          className="rounded-md border border-line bg-paper px-3 py-1 text-xs font-medium hover:bg-surface-alt"
                        >
                          Decline
                        </button>
                      </div>
                    </div>
                  );
                }
                return item.kind === "judging" ? (
                  <Link
                    key={`judging-${item.eventId}`}
                    href={`/events/${item.eventId}/judge`}
                    onClick={() => setOpen(false)}
                    className="block rounded-md p-2.5 text-sm leading-relaxed hover:bg-surface-alt"
                  >
                    <strong>{item.count}</strong> submission{item.count === 1 ? "" : "s"} waiting
                    for your review in <strong>{item.eventName}</strong>
                  </Link>
                ) : (
                  <Link
                    key={`win-${item.eventId}`}
                    href={`/events/${item.eventId}`}
                    onClick={() => setOpen(false)}
                    className="block rounded-md p-2.5 text-sm leading-relaxed hover:bg-surface-alt"
                  >
                    Your team placed <strong>#1</strong> in <strong>{item.wonIn.join(", ")}</strong>{" "}
                    at <strong>{item.eventName}</strong>
                  </Link>
                );
              })
            )}
          </div>
        </>
      )}
    </div>
  );
}
